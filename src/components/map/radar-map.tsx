"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { MapContainer, TileLayer, Marker, Popup, Polyline, ZoomControl, useMap } from "react-leaflet";
import L from "leaflet";
import { Location, Task } from "@/types";
import { fetchLocations, fetchTasks, fetchVisits, fetchPings, getFocColor, getSessionDate, LocationVisit, LocationPing } from "@/lib/db";
import {
  buildUserRouteSummary,
  computeDistanceMeters,
  DerivedStop,
  downsampleWaypoints,
  UserRouteSummary,
} from "@/lib/route-stops";
import { supabase } from "@/lib/supabase";
import { getRelativeTime, isLocationFresh } from "@/lib/time";
import { googleMapsUrl, useReverseGeocode } from "@/lib/geocode";
import { useIncrementalLocations } from "@/hooks/use-incremental-locations";
import { Compass, ExternalLink, LocateFixed, Map as MapIcon, MapPin, MapPinOff, Moon, Navigation, Route as RouteIcon, Satellite } from "lucide-react";
import { COPY } from "@/lib/copy";
import { CoordsHUD } from "./coords-hud";
import { cn } from "@/lib/utils";
import "leaflet/dist/leaflet.css";

delete (L.Icon.Default.prototype as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png",
  iconUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png",
  shadowUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png",
});

const MAP_STYLE_STORAGE_KEY = "tutrack-map-style";
const OSRM_BASE = "https://router.project-osrm.org/route/v1/driving";

// Module-level route cache: key = sampled lat,lng pairs joined → OSRM route coords
// Prevents redundant API calls when the map re-renders with the same points.
const routeCache = new Map<string, [number, number][]>();

function cacheKey(points: [number, number][]): string {
  return points.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(";");
}

async function fetchOSRMRoute(points: [number, number][]): Promise<[number, number][]> {
  if (points.length < 2) return points;

  const sampled = downsampleWaypoints(points, 22);
  const key = cacheKey(sampled);
  const cached = routeCache.get(key);
  if (cached) return cached;

  // OSRM expects lng,lat pairs
  const coords = sampled.map((p) => `${p[1]},${p[0]}`).join(";");
  const url = `${OSRM_BASE}/${coords}?overview=full&geometries=geojson`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return points;
    const data = await res.json();
    if (data.code !== "Ok" || !data.routes?.length) return points;

    // GeoJSON coords are [lng, lat]; convert to Leaflet [lat, lng]
    const coordsGeoJSON: [number, number][] = data.routes[0].geometry.coordinates;
    const route: [number, number][] = coordsGeoJSON.map((c) => [c[1], c[0]]);
    routeCache.set(key, route);
    return route;
  } catch {
    return points; // fallback to straight line
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatCompactRelative(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.max(0, Math.floor(diffMs / 60000));
  if (mins < 1) return "baru";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}j`;
  const days = Math.floor(hours / 24);
  return `${days}h`;
}

function createCustomIcon(
  color: string,
  initials: string,
  pulsing: boolean = false,
  highlighted: boolean = false,
  label?: string,
  isFresh?: boolean
) {
  const safeInitials = escapeHtml(initials);
  const safeLabel = label ? escapeHtml(label) : "";
  const size = highlighted ? 48 : 40;
  const height = highlighted ? 56 : 48;
  const staleStyle = isFresh === false ? "opacity: 0.78; filter: saturate(0.75);" : "";
  const statusDotHtml =
    typeof isFresh === "boolean"
      ? `<span style="width: 7px; height: 7px; border-radius: 50%; background: ${
          isFresh ? "#18C98B" : "#F59E0B"
        }; display: inline-block; flex-shrink: 0;"></span>`
      : "";

  return L.divIcon({
    className: "custom-marker",
    html: `
      <div style="position: relative; display: flex; flex-direction: column; align-items: center; ${staleStyle}">
        ${pulsing ? '<span class="radar-pulse"></span><span class="radar-pulse radar-pulse-delayed"></span>' : ""}
        <div style="
          width: ${size}px;
          height: ${size}px;
          border-radius: 50%;
          background: ${color};
          border: 2.5px solid ${isFresh === false ? "rgba(248, 250, 252, 0.7)" : "rgba(255, 255, 255, 0.95)"};
          display: flex;
          align-items: center;
          justify-content: center;
          color: white;
          font-weight: bold;
          font-size: 14px;
          box-shadow: 0 4px 12px rgba(0,0,0,0.45)${highlighted ? `, 0 0 0 4px rgba(16, 185, 129, 0.45)` : ""};
          transition: all 0.2s ease;
        ">${safeInitials}</div>
        <div style="
          width: 0;
          height: 0;
          border-left: 6px solid transparent;
          border-right: 6px solid transparent;
          border-top: 8px solid ${color};
          margin-top: -2px;
        "></div>
        ${
          safeLabel
            ? `<div style="
                position: absolute;
                top: ${height + 2}px;
                left: 50%;
                transform: translateX(-50%);
                white-space: nowrap;
                display: inline-flex;
                align-items: center;
                gap: 5px;
                background: rgba(15, 23, 42, 0.92);
                color: ${isFresh === false ? "#cbd5e1" : "#f8fafc"};
                border: 1px solid ${
                  highlighted
                    ? "rgba(16, 185, 129, 0.7)"
                    : isFresh === false
                    ? "rgba(245, 158, 11, 0.45)"
                    : "rgba(255, 255, 255, 0.16)"
                };
                border-radius: 9999px;
                padding: 2px 8px;
                font-size: 11px;
                font-weight: 600;
                line-height: 1.25;
                box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
                pointer-events: none;
              ">${statusDotHtml}<span>${safeLabel}</span></div>`
            : ""
        }
      </div>
    `,
    iconSize: [size, height],
    iconAnchor: [size / 2, height],
    popupAnchor: [0, -height],
  });
}

function createStopPinIcon(color: string, stopNumber: number, isOngoing: boolean) {
  return L.divIcon({
    className: "visit-marker",
    html: `
      <div style="position: relative; display: flex; flex-direction: column; align-items: center;">
        ${
          isOngoing
            ? `<span style="
                position: absolute;
                top: -4px;
                left: 50%;
                width: 38px;
                height: 38px;
                margin-left: -19px;
                border-radius: 50%;
                border: 2px solid ${color};
                opacity: 0.55;
                animation: pulse 1.8s infinite;
              "></span>`
            : ""
        }
        <div style="
          width: 30px;
          height: 30px;
          border-radius: 50%;
          background: ${color};
          border: 2.5px solid #ffffff;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #ffffff;
          font-weight: 800;
          font-size: 13px;
          box-shadow: 0 3px 10px rgba(0,0,0,0.45);
        ">${stopNumber}</div>
        <div style="
          width: 0;
          height: 0;
          border-left: 5px solid transparent;
          border-right: 5px solid transparent;
          border-top: 7px solid ${color};
          margin-top: -2px;
        "></div>
        <div style="
          margin-top: 2px;
          white-space: nowrap;
          background: rgba(15, 23, 42, 0.92);
          color: #f8fafc;
          border: 1px solid ${color};
          border-radius: 9999px;
          padding: 1px 6px;
          font-size: 10px;
          font-weight: 700;
          line-height: 1.2;
          box-shadow: 0 2px 6px rgba(0,0,0,0.45);
        ">Pin ${stopNumber}</div>
      </div>
    `,
    iconSize: [36, 52],
    iconAnchor: [18, 35],
    popupAnchor: [0, -36],
  });
}

function createStartIcon(color: string) {
  return L.divIcon({
    className: "route-start-marker",
    html: `
      <div style="display: flex; flex-direction: column; align-items: center;">
        <div style="
          display: flex;
          align-items: center;
          gap: 4px;
          background: #0f172a;
          color: #f8fafc;
          border: 2px solid ${color};
          border-radius: 9999px;
          padding: 2px 7px;
          font-size: 10px;
          font-weight: 700;
          white-space: nowrap;
          box-shadow: 0 2px 8px rgba(0,0,0,0.5);
        ">
          <span style="width: 7px; height: 7px; border-radius: 50%; background: ${color}; display: inline-block;"></span>
          Mulai
        </div>
      </div>
    `,
    iconSize: [58, 22],
    iconAnchor: [29, 11],
    popupAnchor: [0, -14],
  });
}

function createBreadcrumbIcon(color: string) {
  return L.divIcon({
    className: "ping-marker",
    html: `
      <div style="
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: ${color};
        border: 2px solid #ffffff;
        box-shadow: 0 1px 4px rgba(0,0,0,0.55);
      "></div>
    `,
    iconSize: [10, 10],
    iconAnchor: [5, 5],
    popupAnchor: [0, -8],
  });
}

function createArrowIcon(color: string, bearingDeg: number) {
  return L.divIcon({
    className: "route-arrow-marker",
    html: `
      <div style="
        width: 18px;
        height: 18px;
        display: flex;
        align-items: center;
        justify-content: center;
        transform: rotate(${bearingDeg.toFixed(1)}deg);
        pointer-events: none;
      ">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M8 2L13.5 13L8 10.4L2.5 13L8 2Z" fill="${color}" stroke="#0f172a" stroke-width="1.5" stroke-linejoin="round"/>
        </svg>
      </div>
    `,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

interface RouteArrowPoint {
  lat: number;
  lng: number;
  bearing: number;
}

function computeSegmentBearing(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const cosLat = Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  const dx = (lng2 - lng1) * cosLat;
  const dy = lat2 - lat1;
  const rad = Math.atan2(dx, dy);
  return (rad * 180) / Math.PI;
}

function computeRouteArrows(coords: [number, number][], maxArrows: number = 14): RouteArrowPoint[] {
  if (coords.length < 2) return [];

  let totalMeters = 0;
  for (let i = 1; i < coords.length; i++) {
    totalMeters += computeDistanceMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  if (totalMeters < 80) return [];

  const minSpacing =
    totalMeters < 500 ? 110 : Math.max(240, totalMeters / maxArrows);
  const arrows: RouteArrowPoint[] = [];
  let accumSinceLast = minSpacing * 0.5;

  for (let i = 1; i < coords.length; i++) {
    const [lat1, lng1] = coords[i - 1];
    const [lat2, lng2] = coords[i];
    const segDist = computeDistanceMeters(lat1, lng1, lat2, lng2);
    if (segDist < 5) continue;

    accumSinceLast += segDist;
    if (accumSinceLast >= minSpacing) {
      arrows.push({
        lat: (lat1 + lat2) / 2,
        lng: (lng1 + lng2) / 2,
        bearing: computeSegmentBearing(lat1, lng1, lat2, lng2),
      });
      accumSinceLast = 0;
      if (arrows.length >= maxArrows) break;
    }
  }

  return arrows;
}

function MapFocusController({
  locations,
  visits,
  pings,
  focusUserId,
  focusPoint,
  isHistorical,
}: {
  locations: Location[];
  visits: LocationVisit[];
  pings: LocationPing[];
  focusUserId: string | null;
  focusPoint: { lat: number; lng: number; zoom?: number; key?: number } | null;
  isHistorical: boolean;
}) {
  const map = useMap();

  useEffect(() => {
    if (!focusPoint) return;
    map.setView([focusPoint.lat, focusPoint.lng], focusPoint.zoom ?? 17, {
      animate: true,
    });
  }, [focusPoint, map]);

  useEffect(() => {
    if (!focusUserId || focusPoint) return;
    if (isHistorical) {
      const lastVisit = [...visits]
        .filter((v) => v.user_id === focusUserId)
        .sort((a, b) => a.visit_number - b.visit_number)
        .at(-1);
      if (lastVisit) {
        map.setView([lastVisit.lat, lastVisit.lng], 15, { animate: true });
        return;
      }
      const lastPing = [...pings]
        .filter((p) => p.user_id === focusUserId)
        .sort((a, b) => a.ping_number - b.ping_number)
        .at(-1);
      if (lastPing) {
        map.setView([lastPing.lat, lastPing.lng], 15, { animate: true });
        return;
      }
    }
    const loc = locations.find((l) => l.user_id === focusUserId);
    if (loc) {
      map.setView([loc.lat, loc.lng], 16, { animate: true });
    }
  }, [focusUserId, focusPoint, isHistorical, locations, visits, pings, map]);

  return null;
}

function MapResizeController({ layoutKey }: { layoutKey?: string | number }) {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    let frame = 0;

    const invalidate = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => map.invalidateSize({ animate: false }));
    };

    invalidate();
    const observer = new ResizeObserver(invalidate);
    observer.observe(container);
    const transitionTimer = window.setTimeout(invalidate, 320);

    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(transitionTimer);
      observer.disconnect();
    };
  }, [layoutKey, map]);

  return null;
}

function MapFitTrigger({
  fitSignal,
  points,
}: {
  fitSignal: number;
  points: [number, number][];
}) {
  const map = useMap();

  useEffect(() => {
    if (fitSignal === 0 || points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 16, { animate: true });
      return;
    }
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds, { padding: [64, 64], maxZoom: 16, animate: true });
  }, [fitSignal, points, map]);

  return null;
}

function formatTimeWIB(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDuration(minutes: number | null): string {
  if (minutes == null) return "—";
  if (minutes < 60) return `${minutes} menit`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} jam` : `${h} jam ${m} menit`;
}

function PopupLocationDetails({
  lat,
  lng,
  updatedAt,
  accuracy,
  extraLine,
  geocodeEnabled,
}: {
  lat: number;
  lng: number;
  updatedAt: string;
  accuracy?: number | null;
  extraLine?: string;
  geocodeEnabled: boolean;
}) {
  const { address, loading } = useReverseGeocode(lat, lng, geocodeEnabled);

  return (
    <div className="mt-2 space-y-1.5 border-t border-gray-200 pt-2 text-xs text-gray-600">
      <div className="flex items-start gap-1.5 text-gray-800">
        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
        <span className="leading-snug">
          {address
            ? address
            : loading
            ? "Mencari nama jalan / area..."
            : "Alamat tidak tersedia"}
        </span>
      </div>
      <p className="font-mono text-[11px] text-gray-500">
        {lat.toFixed(5)}, {lng.toFixed(5)}
        {accuracy ? ` · ±${Math.round(accuracy)}m` : ""}
      </p>
      <p className="text-[11px] text-gray-500">
        Update: {formatTimeWIB(updatedAt)} WIB ({getRelativeTime(updatedAt)})
      </p>
      {extraLine && <p className="text-[11px] text-gray-500">{extraLine}</p>}
      <a
        href={googleMapsUrl(lat, lng)}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-1 inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
      >
        <ExternalLink className="h-3 w-3" />
        Buka di Google Maps
      </a>
    </div>
  );
}

function StopPinMarker({
  stop,
  color,
  isFocused,
}: {
  stop: DerivedStop;
  color: string;
  isFocused: boolean;
}) {
  const [opened, setOpened] = useState(false);

  return (
    <Marker
      position={[stop.lat, stop.lng]}
      icon={createStopPinIcon(color, stop.stopNumber, stop.isOngoing)}
      zIndexOffset={isFocused ? 850 : 500}
      eventHandlers={{
        popupopen: () => setOpened(true),
      }}
    >
      <Popup minWidth={230}>
        <div className="p-0.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-gray-900">
              Pin {stop.stopNumber} · Pemberhentian
            </p>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                stop.isOngoing
                  ? "bg-emerald-100 text-emerald-700"
                  : "bg-slate-100 text-slate-700"
              )}
            >
              {stop.isOngoing ? "Sedang berhenti" : "≥ 15 mnt"}
            </span>
          </div>
          <div className="space-y-0.5 text-xs text-gray-600">
            <p>Tiba: {formatTimeWIB(stop.arrivedAt)} WIB</p>
            <p>
              {stop.departedAt
                ? `Berangkat: ${formatTimeWIB(stop.departedAt)} WIB`
                : "Status: Masih berada di lokasi"}
            </p>
            <p className="font-semibold text-gray-800">
              Durasi berhenti: {formatDuration(stop.durationMinutes)}
            </p>
            <p className="text-[11px] text-gray-500">
              Dihitung dari 15 menit pertama; tidak dibuat pin ulang selama masih di tempat yang sama.
            </p>
          </div>
          <PopupLocationDetails
            lat={stop.lat}
            lng={stop.lng}
            updatedAt={stop.departedAt ?? stop.arrivedAt}
            geocodeEnabled={opened || isFocused}
          />
        </div>
      </Popup>
    </Marker>
  );
}

function StartRouteMarker({
  lat,
  lng,
  time,
  color,
  userName,
}: {
  lat: number;
  lng: number;
  time: string;
  color: string;
  userName?: string;
}) {
  const [opened, setOpened] = useState(false);

  return (
    <Marker
      position={[lat, lng]}
      icon={createStartIcon(color)}
      zIndexOffset={250}
      eventHandlers={{
        popupopen: () => setOpened(true),
      }}
    >
      <Popup minWidth={220}>
        <div className="p-0.5">
          <p className="text-sm font-bold text-gray-900">
            Titik Mulai{userName ? ` · ${userName}` : ""}
          </p>
          <p className="text-xs text-gray-500">Awal pergerakan hari ini</p>
          <PopupLocationDetails
            lat={lat}
            lng={lng}
            updatedAt={time}
            geocodeEnabled={opened}
          />
        </div>
      </Popup>
    </Marker>
  );
}

function LiveLocationMarker({
  location,
  color,
  initials,
  hasOverdue,
  isHighlighted,
  onSelectUser,
}: {
  location: Location;
  color: string;
  initials: string;
  hasOverdue: boolean;
  isHighlighted: boolean;
  onSelectUser?: (userId: string) => void;
}) {
  const [opened, setOpened] = useState(false);
  const user = location.user;
  if (!user) return null;

  const firstName = user.name.trim().split(/\s+/)[0] || user.name;
  const isFresh = isLocationFresh(location.updated_at, 20);
  const label = `${firstName} · ${formatCompactRelative(location.updated_at)}`;

  return (
    <Marker
      position={[location.lat, location.lng]}
      icon={createCustomIcon(
        color,
        initials,
        hasOverdue && isFresh,
        isHighlighted,
        label,
        isFresh
      )}
      zIndexOffset={isHighlighted ? 1000 : isFresh ? 50 : 0}
      eventHandlers={{
        popupopen: () => setOpened(true),
      }}
    >
      <Popup minWidth={230}>
        <div className="p-0.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-gray-900">{user.name}</p>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                isFresh
                  ? "bg-emerald-100 text-emerald-700"
                  : "bg-amber-100 text-amber-800"
              )}
            >
              {isFresh ? "GPS Aktif" : "GPS Tidak Update"}
            </span>
          </div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            {user.role}
          </p>
          <PopupLocationDetails
            lat={location.lat}
            lng={location.lng}
            updatedAt={location.updated_at}
            accuracy={location.accuracy}
            extraLine={
              isFresh
                ? undefined
                : "Aplikasi belum mengirim update posisi baru (kemungkinan ditutup / izin lokasi dibatasi HP)."
            }
            geocodeEnabled={opened || isHighlighted}
          />
          {onSelectUser && (
            <button
              type="button"
              onClick={() => onSelectUser(user.id)}
              className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-slate-100 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-200"
            >
              <RouteIcon className="h-3 w-3 text-emerald-700" />
              Lihat Alur Rute &amp; Pin
            </button>
          )}
        </div>
      </Popup>
    </Marker>
  );
}

function HistoricalEndpointMarker({
  endpoint,
  color,
  initials,
  isHighlighted,
  sessionDate,
  onSelectUser,
}: {
  endpoint: {
    key: string;
    userId: string;
    userName: string;
    userRole: string;
    lat: number;
    lng: number;
    when: string;
    via: "visit" | "ping";
  };
  color: string;
  initials: string;
  isHighlighted: boolean;
  sessionDate: string;
  onSelectUser?: (userId: string) => void;
}) {
  const [opened, setOpened] = useState(false);
  const firstName = endpoint.userName.trim().split(/\s+/)[0] || endpoint.userName;

  return (
    <Marker
      position={[endpoint.lat, endpoint.lng]}
      icon={createCustomIcon(color, initials, false, isHighlighted, firstName)}
      zIndexOffset={isHighlighted ? 1000 : 0}
      eventHandlers={{
        popupopen: () => setOpened(true),
      }}
    >
      <Popup minWidth={230}>
        <div className="p-0.5">
          <p className="text-sm font-bold text-gray-900">{endpoint.userName}</p>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            {endpoint.userRole}
          </p>
          <PopupLocationDetails
            lat={endpoint.lat}
            lng={endpoint.lng}
            updatedAt={endpoint.when}
            extraLine={`Sesi ${sessionDate} · ${
              endpoint.via === "visit" ? "Stop terakhir" : "Ping terakhir"
            }`}
            geocodeEnabled={opened || isHighlighted}
          />
          {onSelectUser && (
            <button
              type="button"
              onClick={() => onSelectUser(endpoint.userId)}
              className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-slate-100 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-200"
            >
              <Navigation className="h-3 w-3 text-emerald-700" />
              Lihat Alur Rute &amp; Pin
            </button>
          )}
        </div>
      </Popup>
    </Marker>
  );
}

type MapStyle = "streets" | "hybrid" | "osm" | "dark";

interface BasemapLayerSpec {
  url: string;
  overlayUrl?: string;
  attribution: string;
  maxZoom: number;
  subdomains: string;
  darkFilter?: boolean;
}

const CARTO_API_KEY = process.env.NEXT_PUBLIC_CARTO_API_KEY;

function getBasemapSpec(style: MapStyle, useBackup: boolean): BasemapLayerSpec {
  switch (style) {
    case "hybrid":
      if (useBackup) {
        return {
          url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
          overlayUrl:
            "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
          attribution: "Tiles &copy; Esri, Maxar, Earthstar Geographics",
          maxZoom: 19,
          subdomains: "abc",
        };
      }
      return {
        url: "https://mt{s}.google.com/vt/lyrs=y&hl=id&x={x}&y={y}&z={z}",
        attribution: "&copy; Google Maps Satellite",
        maxZoom: 20,
        subdomains: "0123",
      };
    case "osm":
      return {
        url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
        subdomains: "abc",
      };
    case "dark":
      if (CARTO_API_KEY) {
        return {
          url: `https://{s}.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png?key=${CARTO_API_KEY}`,
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
          maxZoom: 20,
          subdomains: "abcd",
        };
      }
      return {
        url: useBackup
          ? "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          : "https://mt{s}.google.com/vt/lyrs=m&hl=id&x={x}&y={y}&z={z}",
        attribution: useBackup
          ? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          : "&copy; Google Maps",
        maxZoom: useBackup ? 19 : 20,
        subdomains: useBackup ? "abc" : "0123",
        darkFilter: true,
      };
    case "streets":
    default:
      if (useBackup) {
        return {
          url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
          maxZoom: 19,
          subdomains: "abc",
        };
      }
      return {
        url: "https://mt{s}.google.com/vt/lyrs=m&hl=id&x={x}&y={y}&z={z}",
        attribution: "&copy; Google Maps",
        maxZoom: 20,
        subdomains: "0123",
      };
  }
}

const MAP_STYLE_OPTIONS: Array<{
  id: MapStyle;
  label: string;
  title: string;
  icon: typeof MapIcon;
}> = [
  { id: "streets", label: "Jalan", title: "Peta jalan & kota realistis", icon: MapIcon },
  { id: "hybrid", label: "Satelit", title: "Citra satelit + nama jalan & kota", icon: Satellite },
  { id: "osm", label: "OSM", title: "OpenStreetMap standar", icon: Compass },
  { id: "dark", label: "Gelap", title: "Mode radar gelap berlabel jelas", icon: Moon },
];

interface RadarMapProps {
  height?: string;
  showRoles?: ("foc" | "noc" | "marketing")[];
  focusUserId?: string | null;
  focusPoint?: { lat: number; lng: number; zoom?: number; key?: number } | null;
  sessionDate?: string; // YYYY-MM-DD; defaults to today's session date
  incidentFilter?: "all" | "active" | "overdue";
  layoutKey?: string | number;
  refreshKey?: number;
  variant?: "card" | "flush";
  coordsClassName?: string;
  layerSwitcherClassName?: string;
  zoomPosition?: "topleft" | "bottomleft" | "topright" | "bottomright";
  hideOverlayControls?: boolean;
  onSelectUser?: (userId: string) => void;
  fitRouteSignal?: number;
}

export function RadarMap({
  height = "100%",
  showRoles = ["foc"],
  focusUserId = null,
  focusPoint = null,
  sessionDate,
  incidentFilter = "all",
  layoutKey,
  refreshKey = 0,
  variant = "card",
  coordsClassName,
  layerSwitcherClassName,
  zoomPosition = "topleft",
  hideOverlayControls = false,
  onSelectUser,
  fitRouteSignal = 0,
}: RadarMapProps) {
  const [mapStyle, setMapStyle] = useState<MapStyle>(() => {
    if (typeof window === "undefined") return "streets";
    const saved = window.localStorage.getItem(MAP_STYLE_STORAGE_KEY);
    if (saved === "streets" || saved === "hybrid" || saved === "osm" || saved === "dark") {
      return saved;
    }
    return "streets";
  });
  const [useTileBackup, setUseTileBackup] = useState(false);
  const tileErrorCountRef = useRef(0);
  const [fitSignal, setFitSignal] = useState(0);

  const [locations, setLocations] = useState<Location[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [visits, setVisits] = useState<LocationVisit[]>([]);
  const [pings, setPings] = useState<LocationPing[]>([]);
  const [routes, setRoutes] = useState<Map<string, [number, number][]>>(new Map());

  // When viewing a past date, the `locations` table reflects TODAY's position
  // (not the historical one), so we suppress the live markers and use the
  // last ping/visit of the selected session as the endpoint instead.
  const effectiveSessionDate = sessionDate || getSessionDate();
  const isHistorical = effectiveSessionDate !== getSessionDate();

  useIncrementalLocations(setLocations, !isHistorical);

  const reloadVisits = useCallback(async () => {
    const v = await fetchVisits(effectiveSessionDate);
    setVisits(v);
  }, [effectiveSessionDate]);

  const reloadPings = useCallback(async () => {
    const p = await fetchPings(effectiveSessionDate);
    setPings(p);
  }, [effectiveSessionDate]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      // Clear stale data to prevent flash of wrong-date markers
      setVisits([]);
      setPings([]);
      setRoutes(new Map());

      const [locs, tks] = await Promise.all([fetchLocations(), fetchTasks()]);
      if (cancelled) return;
      setLocations(locs);
      setTasks(tks);
      await reloadVisits();
      await reloadPings();
    }
    load();

    const visitChannel = supabase
      .channel(`visits-realtime-${sessionDate || "today"}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "location_visits" }, () => {
        reloadVisits();
      })
      .subscribe();

    const pingChannel = supabase
      .channel(`pings-realtime-${sessionDate || "today"}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "location_pings" }, () => {
        reloadPings();
      })
      .subscribe();

    const taskChannel = supabase
      .channel(`tasks-realtime-${Date.now()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, async () => {
        const tks = await fetchTasks();
        setTasks(tks);
      })
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(visitChannel);
      supabase.removeChannel(pingChannel);
      supabase.removeChannel(taskChannel);
    };
  }, [sessionDate, refreshKey, reloadVisits, reloadPings]);

  // Build unified OSRM road-following routes for each user's chronological flow.
  // Combines pings, >=15m stops, and live position (downsampled <= 22 waypoints).
  useEffect(() => {
    const userIds = new Set<string>([
      ...pings.map((p) => p.user_id),
      ...visits.map((v) => v.user_id),
    ]);
    let cancelled = false;

    async function fetchAllRoutes() {
      const newRoutes = new Map<string, [number, number][]>();

      for (const userId of userIds) {
        const liveLoc = locations.find((l) => l.user_id === userId) ?? null;
        const summary = buildUserRouteSummary({
          userId,
          visits,
          pings,
          liveLocation: liveLoc,
          sessionDate: effectiveSessionDate,
          isHistorical,
        });

        if (summary.waypointsForRouting.length >= 2) {
          const route = await fetchOSRMRoute(summary.waypointsForRouting);
          if (cancelled) return;
          newRoutes.set(`flow-${userId}`, route);
        }
      }

      if (!cancelled) {
        setRoutes(newRoutes);
      }
    }

    fetchAllRoutes();
    return () => {
      cancelled = true;
    };
  }, [pings, visits, locations, effectiveSessionDate, isHistorical]);

  const center: [number, number] = [-7.4833, 109.2333];

  const visibleLocations = locations.filter((loc) => {
    const role = loc.user?.role;
    if (!role || !showRoles.includes(role as "foc" | "noc" | "marketing")) {
      return false;
    }

    if (incidentFilter === "all") return true;

    const assignedTasks = tasks.filter(
      (task) => task.assigned_to === loc.user_id && task.status !== "done"
    );
    if (incidentFilter === "active") {
      return assignedTasks.some((task) => task.status === "in_progress");
    }

    return assignedTasks.some(
      (task) => task.deadline && new Date(task.deadline) < new Date()
    );
  });

  const overdueLocationCount = visibleLocations.filter((location) =>
    tasks.some(
      (task) =>
        task.assigned_to === location.user_id &&
        task.status !== "done" &&
        task.deadline &&
        new Date(task.deadline) < new Date()
    )
  ).length;

  const handleSelectMapStyle = (nextStyle: MapStyle) => {
    setMapStyle(nextStyle);
    setUseTileBackup(false);
    tileErrorCountRef.current = 0;
    if (typeof window !== "undefined") {
      window.localStorage.setItem(MAP_STYLE_STORAGE_KEY, nextStyle);
    }
  };

  const basemap = getBasemapSpec(mapStyle, useTileBackup);

  const visibleUserIds = new Set(visibleLocations.map((loc) => loc.user_id));

  // Build route summaries (path flow + automatic >= 15m Pin 1/2/3 stops) for visible/focused users
  const routeUserIds = new Set<string>();
  for (const loc of visibleLocations) routeUserIds.add(loc.user_id);
  for (const v of visits) {
    if (focusUserId ? v.user_id === focusUserId : visibleUserIds.size === 0 || visibleUserIds.has(v.user_id)) {
      routeUserIds.add(v.user_id);
    }
  }
  for (const p of pings) {
    if (focusUserId ? p.user_id === focusUserId : visibleUserIds.size === 0 || visibleUserIds.has(p.user_id)) {
      routeUserIds.add(p.user_id);
    }
  }

  const routeSummaries: UserRouteSummary[] = [];
  for (const userId of routeUserIds) {
    if (focusUserId && userId !== focusUserId) continue;
    const liveLoc = locations.find((l) => l.user_id === userId) ?? null;
    const summary = buildUserRouteSummary({
      userId,
      visits,
      pings,
      liveLocation: liveLoc,
      sessionDate: effectiveSessionDate,
      isHistorical,
    });
    if (summary.pathPoints.length > 0 || summary.stops.length > 0) {
      routeSummaries.push(summary);
    }
  }

  const focusedSummary = focusUserId
    ? routeSummaries.find((s) => s.userId === focusUserId) ?? null
    : null;

  const fitPoints: [number, number][] =
    focusedSummary && focusedSummary.pathPoints.length > 0
      ? focusedSummary.pathPoints
      : visibleLocations.map((loc) => [Number(loc.lat), Number(loc.lng)]);

  const getUserRouteColor = (userId: string) => {
    const loc = locations.find((l) => l.user_id === userId);
    if (loc?.user?.role === "marketing") return "#A855F7";
    return getFocColor(userId);
  };

  const getMarkerColor = (location: Location) => {
    if (showRoles.includes("foc") && location.user?.role === "foc") {
      return getFocColor(location.user_id);
    }
    if (location.user?.role === "marketing") {
      return "#A855F7";
    }
    const hasActiveTask = tasks.some(
      (t) => t.assigned_to === location.user_id && t.status === "in_progress"
    );
    const hasOverdueTask = tasks.some(
      (t) =>
        t.assigned_to === location.user_id &&
        t.deadline &&
        new Date(t.deadline) < new Date() &&
        t.status !== "done"
    );

    if (hasOverdueTask) return "#EF4444";
    if (hasActiveTask) return "#10B981";
    return "#F59E0B";
  };

  // Group visits & pings for historical endpoints fallback
  const visitsByUser = new Map<string, LocationVisit[]>();
  for (const v of visits) {
    if (focusUserId ? v.user_id !== focusUserId : visibleUserIds.size > 0 && !visibleUserIds.has(v.user_id)) {
      continue;
    }
    const list = visitsByUser.get(v.user_id) ?? [];
    list.push(v);
    visitsByUser.set(v.user_id, list);
  }

  const pingsByUser = new Map<string, LocationPing[]>();
  for (const p of pings) {
    if (focusUserId ? p.user_id !== focusUserId : visibleUserIds.size > 0 && !visibleUserIds.has(p.user_id)) {
      continue;
    }
    const list = pingsByUser.get(p.user_id) ?? [];
    list.push(p);
    pingsByUser.set(p.user_id, list);
  }

  // For historical dates, render a marker at the last known position of
  // each user for that session — derived from visits (preferred) or pings.
  // This avoids showing today's position while still giving the user a
  // visual anchor of where they ended their day.
  function renderHistoricalEndpoints() {
    const endpoints: Array<{
      key: string;
      userId: string;
      userName: string;
      userRole: string;
      lat: number;
      lng: number;
      when: string;
      via: "visit" | "ping";
    }> = [];

    // Prefer visits (they have explicit departure times and represent stops).
    for (const [userId, userVisits] of visitsByUser.entries()) {
      const user = visibleLocations.find((l) => l.user_id === userId)?.user;
      if (!user) continue;
      const last = [...userVisits].sort((a, b) => a.visit_number - b.visit_number).at(-1);
      if (!last) continue;
      endpoints.push({
        key: `endpoint-visit-${last.id}`,
        userId,
        userName: user.name,
        userRole: user.role,
        lat: last.lat,
        lng: last.lng,
        when: last.departed_at ?? last.arrived_at,
        via: "visit",
      });
    }

    // For users with pings but no visits (short sessions), fall back to last ping.
    for (const [userId, userPings] of pingsByUser.entries()) {
      if (endpoints.some((e) => e.userId === userId)) continue;
      const user = visibleLocations.find((l) => l.user_id === userId)?.user;
      if (!user) continue;
      const last = [...userPings].sort((a, b) => a.ping_number - b.ping_number).at(-1);
      if (!last) continue;
      endpoints.push({
        key: `endpoint-ping-${last.id}`,
        userId,
        userName: user.name,
        userRole: user.role,
        lat: last.lat,
        lng: last.lng,
        when: last.created_at,
        via: "ping",
      });
    }

    return endpoints
      .filter((e) => showRoles.includes(e.userRole as "foc" | "noc" | "marketing"))
      .map((e) => {
        const initials = e.userName
          .split(" ")
          .map((n) => n[0])
          .join("")
          .slice(0, 2)
          .toUpperCase();
        const color = e.userRole === "marketing" ? "#A855F7" : getFocColor(e.userId);
        const isHighlighted = focusUserId === e.userId;

        return (
          <HistoricalEndpointMarker
            key={e.key}
            endpoint={e}
            color={color}
            initials={initials}
            isHighlighted={isHighlighted}
            sessionDate={effectiveSessionDate}
            onSelectUser={onSelectUser}
          />
        );
      });
  }

  return (
    <div
      style={{ height }}
      role="region"
      aria-label="Peta operasional langsung"
      className={cn(
        "overflow-hidden relative bg-map-panel",
        basemap.darkFilter && "map-tiles-dark",
        variant === "card" && "rounded-xl border border-tunet-border"
      )}
    >
      <p className="sr-only" aria-live="polite">
        {visibleLocations.length} personel terlihat di peta.
        {overdueLocationCount > 0
          ? ` ${overdueLocationCount} personel memiliki tugas terlambat.`
          : " Tidak ada personel dengan tugas terlambat pada tampilan ini."}
      </p>
      {isHistorical && pings.length === 0 && visits.length === 0 && (
        <div className="absolute inset-0 z-[400] flex items-center justify-center bg-black/50 pointer-events-none">
          <div className="text-center space-y-2 px-6 py-4 rounded-lg bg-tunet-surface/80 border border-tunet-border">
            <MapPinOff className="w-8 h-8 text-tunet-text-muted mx-auto" />
            <p className="text-sm font-medium text-tunet-text">{COPY.pages.map.noDataTitle}</p>
            <p className="text-xs text-tunet-text-muted">
              {COPY.pages.map.noDataForDate(effectiveSessionDate)}
            </p>
          </div>
        </div>
      )}

      {/* Map Style Switcher & Fit Bounds */}
      {!hideOverlayControls && (
        <div
          className={cn(
            "absolute z-[500] flex items-center gap-1 rounded-2xl border border-white/15 bg-[#0A0F1C]/88 p-1 shadow-2xl backdrop-blur-xl",
            layerSwitcherClassName || "bottom-4 right-3"
          )}
          role="group"
          aria-label="Pilih gaya peta"
        >
          {MAP_STYLE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = mapStyle === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                title={opt.title}
                aria-pressed={active}
                onClick={() => handleSelectMapStyle(opt.id)}
                className={cn(
                  "flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tunet-signal",
                  active
                    ? "bg-tunet-signal text-[#061013] shadow-sm"
                    : "text-slate-300 hover:bg-white/10 hover:text-white"
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">{opt.label}</span>
              </button>
            );
          })}
          {fitPoints.length > 0 && (
            <>
              <span className="mx-0.5 h-5 w-px bg-white/15" />
              <button
                type="button"
                title="Pusatkan ke semua personel"
                aria-label="Pusatkan peta ke semua personel"
                onClick={() => setFitSignal((n) => n + 1)}
                className="flex h-8 w-8 items-center justify-center rounded-xl text-slate-300 transition-colors hover:bg-white/10 hover:text-tunet-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tunet-signal"
              >
                <LocateFixed className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      )}

      <MapContainer
        center={center}
        zoom={14}
        zoomControl={false}
        style={{ height: "100%", width: "100%" }}
      >
        <ZoomControl position={zoomPosition} />
        <MapFocusController
          locations={visibleLocations}
          visits={visits}
          pings={pings}
          focusUserId={focusUserId}
          focusPoint={focusPoint}
          isHistorical={isHistorical}
        />
        <MapFitTrigger fitSignal={fitSignal + fitRouteSignal} points={fitPoints} />
        <MapResizeController layoutKey={layoutKey} />
        {!hideOverlayControls && <CoordsHUD className={coordsClassName} />}
        <TileLayer
          key={`${basemap.url}-${useTileBackup ? "backup" : "primary"}`}
          attribution={basemap.attribution}
          url={basemap.url}
          maxZoom={basemap.maxZoom}
          subdomains={basemap.subdomains}
          eventHandlers={{
            tileload: () => {
              tileErrorCountRef.current = 0;
            },
            tileerror: () => {
              tileErrorCountRef.current += 1;
              if (!useTileBackup && tileErrorCountRef.current >= 4) {
                setUseTileBackup(true);
              }
            },
          }}
        />
        {basemap.overlayUrl && (
          <TileLayer
            key={`overlay-${basemap.overlayUrl}`}
            url={basemap.overlayUrl}
            maxZoom={basemap.maxZoom}
            subdomains={basemap.subdomains}
          />
        )}

        {/* Render unified travel flow polylines, directional arrows, start points, breadcrumbs, and >=15m Stop Pins */}
        {routeSummaries.map((summary) => {
          const userId = summary.userId;
          const userColor = getUserRouteColor(userId);
          const userObj = locations.find((l) => l.user_id === userId)?.user;
          const isFocused = focusUserId === userId;
          const routeCoords = routes.get(`flow-${userId}`) ?? summary.pathPoints;
          const arrows = computeRouteArrows(routeCoords, isFocused ? 16 : 8);

          const startTooCloseToFirstStop = Boolean(
            summary.startPoint &&
              summary.stops.length > 0 &&
              computeDistanceMeters(
                summary.startPoint.lat,
                summary.startPoint.lng,
                summary.stops[0].lat,
                summary.stops[0].lng
              ) < 40
          );

          return (
            <div key={`flow-${userId}`}>
              {routeCoords.length >= 2 && (
                <>
                  {/* High-contrast casing under the route line */}
                  <Polyline
                    positions={routeCoords}
                    pathOptions={{
                      color: "#090E1A",
                      weight: isFocused ? 7 : 5.5,
                      opacity: 0.6,
                    }}
                  />
                  {/* Colored travel path */}
                  <Polyline
                    positions={routeCoords}
                    pathOptions={{
                      color: userColor,
                      weight: isFocused ? 4 : 3,
                      opacity: isFocused ? 0.95 : 0.85,
                    }}
                  />
                </>
              )}

              {/* Directional flow arrows along the route */}
              {arrows.map((arrow, idx) => (
                <Marker
                  key={`arrow-${userId}-${idx}`}
                  position={[arrow.lat, arrow.lng]}
                  icon={createArrowIcon(userColor, arrow.bearing)}
                  interactive={false}
                  zIndexOffset={200}
                />
              ))}

              {/* Route start marker when route has movement */}
              {summary.startPoint &&
                (summary.pathPoints.length >= 2 || summary.stops.length > 0) &&
                !startTooCloseToFirstStop && (
                  <StartRouteMarker
                    lat={summary.startPoint.lat}
                    lng={summary.startPoint.lng}
                    time={summary.startPoint.time}
                    color={userColor}
                    userName={userObj?.name}
                  />
                )}

              {/* Breadcrumb ping dots (shown only when a specific employee is focused) */}
              {isFocused &&
                summary.pings.map((p) => {
                  const nearStop = summary.stops.some(
                    (s) => computeDistanceMeters(p.lat, p.lng, s.lat, s.lng) < 35
                  );
                  const nearEnd =
                    summary.endPoint &&
                    computeDistanceMeters(
                      p.lat,
                      p.lng,
                      summary.endPoint.lat,
                      summary.endPoint.lng
                    ) < 25;
                  if (nearStop || nearEnd) return null;

                  return (
                    <Marker
                      key={p.id}
                      position={[p.lat, p.lng]}
                      icon={createBreadcrumbIcon(userColor)}
                      zIndexOffset={150}
                    >
                      <Popup>
                        <div className="p-0.5 space-y-1">
                          <p className="font-bold text-gray-900">
                            Titik Perjalanan #{p.ping_number}
                          </p>
                          <p className="text-xs text-gray-600">
                            Pukul {formatTimeWIB(p.created_at)} WIB
                          </p>
                          <p className="font-mono text-[11px] text-gray-500">
                            {p.lat.toFixed(5)}, {p.lng.toFixed(5)}
                          </p>
                          <a
                            href={googleMapsUrl(p.lat, p.lng)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" />
                            Google Maps
                          </a>
                        </div>
                      </Popup>
                    </Marker>
                  );
                })}

              {/* Automatic numbered Stop Pins (Pin 1, Pin 2, Pin 3...) for stops >= 15 minutes */}
              {summary.stops.map((stop) => (
                <StopPinMarker
                  key={stop.id}
                  stop={stop}
                  color={userColor}
                  isFocused={isFocused}
                />
              ))}
            </div>
          );
        })}

        {/* Render endpoint markers:
             - Today: current live position markers (from `locations` table).
             - Historical: the last visit/ping of that day (so the marker
               reflects where the user actually was, not where they are now). */}
        {isHistorical
          ? renderHistoricalEndpoints()
          : visibleLocations.map((location) => {
              const user = location.user;
              if (!user) return null;

              const initials = user.name
                .split(" ")
                .map((n) => n[0])
                .join("")
                .slice(0, 2)
                .toUpperCase();

              const color = getMarkerColor(location);
              const hasOverdue = tasks.some(
                (t) =>
                  t.assigned_to === location.user_id &&
                  t.deadline &&
                  new Date(t.deadline) < new Date() &&
                  t.status !== "done"
              );
              const isHighlighted = focusUserId === location.user_id;

              return (
                <LiveLocationMarker
                  key={location.id}
                  location={location}
                  color={color}
                  initials={initials}
                  hasOverdue={hasOverdue}
                  isHighlighted={isHighlighted}
                  onSelectUser={onSelectUser}
                />
              );
            })}
      </MapContainer>
    </div>
  );
}
