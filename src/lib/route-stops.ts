import { Location } from "@/types";
import {
  LocationPing,
  LocationVisit,
  MIN_STAY_DURATION_MINUTES,
  STAY_THRESHOLD_METERS,
} from "@/lib/db";

export const MIN_STOP_MINUTES = MIN_STAY_DURATION_MINUTES; // 15 minutes
export const STOP_RADIUS_METERS = STAY_THRESHOLD_METERS; // 100 meters

export interface DerivedStop {
  id: string;
  stopNumber: number;
  lat: number;
  lng: number;
  arrivedAt: string;
  departedAt: string | null;
  durationMinutes: number;
  isOngoing: boolean;
  source: string | null;
  kind: "visit" | "live" | "cluster";
}

export interface RouteFlowStep {
  id: string;
  kind: "start" | "move" | "stop" | "current";
  time: string;
  lat: number;
  lng: number;
  stop?: DerivedStop;
  distanceMeters?: number;
  durationMinutes?: number;
  pingCount?: number;
}

export interface UserRouteSummary {
  userId: string;
  pathPoints: [number, number][];
  waypointsForRouting: [number, number][];
  stops: DerivedStop[];
  pings: LocationPing[];
  steps: RouteFlowStep[];
  totalDistanceMeters: number;
  startPoint: { lat: number; lng: number; time: string } | null;
  endPoint: { lat: number; lng: number; time: string; isLive: boolean } | null;
}

export function computeDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function toTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function isSameStopRegionAndTime(
  a: { lat: number; lng: number; arrivedAt: string; departedAt: string | null },
  b: { lat: number; lng: number; arrivedAt: string; departedAt: string | null },
  nowMs: number
): boolean {
  const dist = computeDistanceMeters(a.lat, a.lng, b.lat, b.lng);
  if (dist > 140) return false;

  const aStart = toTimestampMs(a.arrivedAt);
  const aEnd = a.departedAt ? toTimestampMs(a.departedAt) : nowMs;
  const bStart = toTimestampMs(b.arrivedAt);
  const bEnd = b.departedAt ? toTimestampMs(b.departedAt) : nowMs;

  if (Math.abs(aStart - bStart) <= 10 * 60 * 1000) return true;
  return aStart <= bEnd + 5 * 60 * 1000 && bStart <= aEnd + 5 * 60 * 1000;
}

export function downsampleWaypoints(
  points: [number, number][],
  maxWaypoints: number = 22
): [number, number][] {
  if (points.length <= maxWaypoints) return points;
  const result: [number, number][] = [];
  const lastIndex = points.length - 1;
  const step = lastIndex / (maxWaypoints - 1);

  for (let i = 0; i < maxWaypoints - 1; i++) {
    const idx = Math.min(lastIndex - 1, Math.round(i * step));
    result.push(points[idx]);
  }
  result.push(points[lastIndex]);
  return result;
}

function buildRoutingWaypoints(
  timedPath: Array<{ lat: number; lng: number; timeMs: number }>,
  stops: DerivedStop[],
  maxWaypoints: number = 22
): [number, number][] {
  if (timedPath.length <= maxWaypoints) {
    return timedPath.map((p) => [p.lat, p.lng]);
  }

  // Always preserve start, end, and exact points nearest to stops
  const pinnedIndices = new Set<number>([0, timedPath.length - 1]);
  for (const stop of stops) {
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < timedPath.length; i++) {
      const d = computeDistanceMeters(stop.lat, stop.lng, timedPath[i].lat, timedPath[i].lng);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) pinnedIndices.add(bestIdx);
  }

  const remainingSlots = Math.max(0, maxWaypoints - pinnedIndices.size);
  if (remainingSlots > 0) {
    const step = timedPath.length / (remainingSlots + 1);
    for (let i = 1; i <= remainingSlots; i++) {
      const idx = Math.min(timedPath.length - 1, Math.floor(i * step));
      pinnedIndices.add(idx);
    }
  }

  return Array.from(pinnedIndices)
    .sort((a, b) => a - b)
    .slice(0, maxWaypoints)
    .map((idx) => [timedPath[idx].lat, timedPath[idx].lng]);
}

export function buildUserRouteSummary({
  userId,
  visits,
  pings,
  liveLocation,
  sessionDate,
  isHistorical,
  nowMs = Date.now(),
}: {
  userId: string;
  visits: LocationVisit[];
  pings: LocationPing[];
  liveLocation?: Location | null;
  sessionDate: string;
  isHistorical: boolean;
  nowMs?: number;
}): UserRouteSummary {
  const sortedPings = [...pings]
    .filter((p) => p.user_id === userId)
    .sort((a, b) => {
      const diff = toTimestampMs(a.created_at) - toTimestampMs(b.created_at);
      return diff !== 0 ? diff : a.ping_number - b.ping_number;
    });

  const rawStops: Omit<DerivedStop, "stopNumber">[] = [];

  // 1. Persisted completed (or ongoing) visits >= MIN_STOP_MINUTES
  for (const v of visits) {
    if (v.user_id !== userId) continue;
    const arrivedMs = toTimestampMs(v.arrived_at);
    const computedDuration =
      v.duration_minutes != null
        ? v.duration_minutes
        : v.departed_at
        ? Math.round((toTimestampMs(v.departed_at) - arrivedMs) / 60000)
        : Math.max(0, Math.floor((nowMs - arrivedMs) / 60000));

    if (computedDuration < MIN_STOP_MINUTES) continue;

    rawStops.push({
      id: v.id,
      lat: Number(v.lat),
      lng: Number(v.lng),
      arrivedAt: v.arrived_at,
      departedAt: v.departed_at,
      durationMinutes: computedDuration,
      isOngoing: !v.departed_at,
      source: v.source,
      kind: "visit",
    });
  }

  const mergeStopDetails = (
    target: Omit<DerivedStop, "stopNumber">,
    incoming: Omit<DerivedStop, "stopNumber">
  ) => {
    const targetStartMs = toTimestampMs(target.arrivedAt);
    const incomingStartMs = toTimestampMs(incoming.arrivedAt);
    const earliestArrivedAt =
      incomingStartMs > 0 && (targetStartMs === 0 || incomingStartMs < targetStartMs)
        ? incoming.arrivedAt
        : target.arrivedAt;

    const combinedOngoing = target.isOngoing || incoming.isOngoing;
    const combinedDepartedAt = combinedOngoing
      ? null
      : incoming.departedAt &&
        toTimestampMs(incoming.departedAt) > toTimestampMs(target.departedAt)
      ? incoming.departedAt
      : target.departedAt;

    const startMs = toTimestampMs(earliestArrivedAt);
    const endMs = combinedOngoing ? nowMs : toTimestampMs(combinedDepartedAt);
    target.arrivedAt = earliestArrivedAt;
    target.isOngoing = combinedOngoing;
    target.departedAt = combinedDepartedAt;
    target.durationMinutes = Math.max(
      target.durationMinutes,
      incoming.durationMinutes,
      Math.floor((endMs - startMs) / 60000)
    );
  };

  // 2. Ongoing live stay from `locations.arrived_at` (>= 15 min) when viewing today
  const hasLiveLocation = Boolean(
    !isHistorical &&
      liveLocation &&
      liveLocation.user_id === userId &&
      (!liveLocation.session_date || liveLocation.session_date === sessionDate)
  );

  if (hasLiveLocation && liveLocation?.arrived_at) {
    const arrivedMs = toTimestampMs(liveLocation.arrived_at);
    const stayMinutes = Math.floor((nowMs - arrivedMs) / 60000);
    if (stayMinutes >= MIN_STOP_MINUTES) {
      const liveStopCandidate: Omit<DerivedStop, "stopNumber"> = {
        id: `live-stop-${userId}`,
        lat: Number(liveLocation.lat),
        lng: Number(liveLocation.lng),
        arrivedAt: liveLocation.arrived_at,
        departedAt: null,
        durationMinutes: stayMinutes,
        isOngoing: true,
        source: "web_app",
        kind: "live",
      };
      const existingMatch = rawStops.find((existing) =>
        isSameStopRegionAndTime(existing, liveStopCandidate, nowMs)
      );
      if (existingMatch) {
        mergeStopDetails(existingMatch, liveStopCandidate);
      } else {
        rawStops.push(liveStopCandidate);
      }
    }
  }

  // 3. Stationary ping clusters (>= 15 min within 100m) not already represented
  if (sortedPings.length >= 2) {
    let clusterStartIdx = 0;
    while (clusterStartIdx < sortedPings.length) {
      const anchor = sortedPings[clusterStartIdx];
      let clusterEndIdx = clusterStartIdx;

      while (clusterEndIdx + 1 < sortedPings.length) {
        const candidate = sortedPings[clusterEndIdx + 1];
        const dist = computeDistanceMeters(
          Number(anchor.lat),
          Number(anchor.lng),
          Number(candidate.lat),
          Number(candidate.lng)
        );
        if (dist <= STOP_RADIUS_METERS) {
          clusterEndIdx++;
        } else {
          break;
        }
      }

      const endPing = sortedPings[clusterEndIdx];
      const startMs = toTimestampMs(anchor.created_at);
      const endMs = toTimestampMs(endPing.created_at);
      const isTrailingCluster = clusterEndIdx === sortedPings.length - 1;

      const stillAtLiveSpot =
        hasLiveLocation &&
        liveLocation &&
        isTrailingCluster &&
        computeDistanceMeters(
          Number(anchor.lat),
          Number(anchor.lng),
          Number(liveLocation.lat),
          Number(liveLocation.lng)
        ) <= STOP_RADIUS_METERS;

      const effectiveEndMs = stillAtLiveSpot
        ? Math.max(endMs, toTimestampMs(liveLocation?.updated_at), nowMs)
        : endMs;
      const durationMin = Math.floor((effectiveEndMs - startMs) / 60000);

      if (durationMin >= MIN_STOP_MINUTES) {
        const clusterCandidate: Omit<DerivedStop, "stopNumber"> = {
          id: `cluster-stop-${anchor.id}`,
          lat: Number(anchor.lat),
          lng: Number(anchor.lng),
          arrivedAt: anchor.created_at,
          departedAt: stillAtLiveSpot ? null : endPing.created_at,
          durationMinutes: durationMin,
          isOngoing: Boolean(stillAtLiveSpot),
          source: anchor.source,
          kind: "cluster",
        };
        const existingMatch = rawStops.find((existing) =>
          isSameStopRegionAndTime(existing, clusterCandidate, nowMs)
        );
        if (existingMatch) {
          mergeStopDetails(existingMatch, clusterCandidate);
        } else {
          rawStops.push(clusterCandidate);
        }
      }

      clusterStartIdx = clusterEndIdx + 1;
    }
  }

  // Sort all candidate stops chronologically, then coalesce consecutive stops
  // that stay at the same place (<= 150m without travelling > 250m away).
  // This ensures only the first 15 minutes creates a Pin; staying 30/45/60+ min
  // or minor GPS jitter at the same spot updates duration on that single Pin.
  const SAME_PLACE_RADIUS_METERS = 150;
  const LEFT_PLACE_ESCAPE_METERS = 250;

  const sortedRaw = [...rawStops].sort(
    (a, b) => toTimestampMs(a.arrivedAt) - toTimestampMs(b.arrivedAt)
  );

  const mergedStops: Omit<DerivedStop, "stopNumber">[] = [];
  for (const curr of sortedRaw) {
    const prev = mergedStops[mergedStops.length - 1];
    if (!prev) {
      mergedStops.push({ ...curr });
      continue;
    }

    const dist = computeDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng);
    if (dist <= SAME_PLACE_RADIUS_METERS) {
      const prevStartMs = toTimestampMs(prev.arrivedAt);
      const currEndMs = curr.departedAt ? toTimestampMs(curr.departedAt) : nowMs;
      const escapedBetween = sortedPings.some((p) => {
        const ptMs = toTimestampMs(p.created_at);
        if (ptMs < prevStartMs || ptMs > currEndMs) return false;
        return computeDistanceMeters(prev.lat, prev.lng, Number(p.lat), Number(p.lng)) > LEFT_PLACE_ESCAPE_METERS;
      });

      if (!escapedBetween) {
        const combinedOngoing = prev.isOngoing || curr.isOngoing;
        const combinedDepartedAt = combinedOngoing
          ? null
          : curr.departedAt && toTimestampMs(curr.departedAt) > toTimestampMs(prev.departedAt)
          ? curr.departedAt
          : prev.departedAt;
        const combinedEndMs = combinedOngoing ? nowMs : toTimestampMs(combinedDepartedAt);
        const totalDuration = Math.max(
          prev.durationMinutes,
          curr.durationMinutes,
          Math.floor((combinedEndMs - prevStartMs) / 60000)
        );

        prev.isOngoing = combinedOngoing;
        prev.departedAt = combinedDepartedAt;
        prev.durationMinutes = totalDuration;
        continue;
      }
    }

    mergedStops.push({ ...curr });
  }

  const stops: DerivedStop[] = mergedStops.map((s, idx) => ({
    ...s,
    stopNumber: idx + 1,
  }));

  // Combine chronological path points from pings, stops, and live location
  const rawTimedPoints: Array<{ lat: number; lng: number; time: string; timeMs: number }> = [];

  for (const p of sortedPings) {
    rawTimedPoints.push({
      lat: Number(p.lat),
      lng: Number(p.lng),
      time: p.created_at,
      timeMs: toTimestampMs(p.created_at),
    });
  }
  for (const s of stops) {
    rawTimedPoints.push({
      lat: s.lat,
      lng: s.lng,
      time: s.arrivedAt,
      timeMs: toTimestampMs(s.arrivedAt),
    });
  }
  if (hasLiveLocation && liveLocation) {
    rawTimedPoints.push({
      lat: Number(liveLocation.lat),
      lng: Number(liveLocation.lng),
      time: liveLocation.updated_at,
      timeMs: toTimestampMs(liveLocation.updated_at),
    });
  }

  rawTimedPoints.sort((a, b) => a.timeMs - b.timeMs);

  // Deduplicate closely spaced points (< 15m) except always retain start and end
  const timedPath: typeof rawTimedPoints = [];
  for (let i = 0; i < rawTimedPoints.length; i++) {
    const curr = rawTimedPoints[i];
    if (i === 0 || i === rawTimedPoints.length - 1) {
      if (
        timedPath.length === 0 ||
        computeDistanceMeters(
          timedPath[timedPath.length - 1].lat,
          timedPath[timedPath.length - 1].lng,
          curr.lat,
          curr.lng
        ) >= 5
      ) {
        timedPath.push(curr);
      } else if (i === rawTimedPoints.length - 1) {
        // Replace with latest timestamp at same position
        timedPath[timedPath.length - 1] = curr;
      }
      continue;
    }
    const prev = timedPath[timedPath.length - 1];
    if (computeDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng) >= 15) {
      timedPath.push(curr);
    }
  }

  const pathPoints: [number, number][] = timedPath.map((p) => [p.lat, p.lng]);
  const waypointsForRouting = buildRoutingWaypoints(timedPath, stops, 22);

  let totalDistanceMeters = 0;
  for (let i = 1; i < timedPath.length; i++) {
    totalDistanceMeters += computeDistanceMeters(
      timedPath[i - 1].lat,
      timedPath[i - 1].lng,
      timedPath[i].lat,
      timedPath[i].lng
    );
  }

  const startPoint =
    timedPath.length > 0
      ? { lat: timedPath[0].lat, lng: timedPath[0].lng, time: timedPath[0].time }
      : null;

  const endPoint =
    timedPath.length > 0
      ? {
          lat: timedPath[timedPath.length - 1].lat,
          lng: timedPath[timedPath.length - 1].lng,
          time: timedPath[timedPath.length - 1].time,
          isLive: hasLiveLocation,
        }
      : null;

  // Build ordered flow steps: Mulai -> Bergerak -> Pin 1 -> Bergerak -> ... -> Posisi Sekarang
  const steps: RouteFlowStep[] = [];
  if (startPoint) {
    const firstStopAtStart =
      stops.length > 0 &&
      computeDistanceMeters(startPoint.lat, startPoint.lng, stops[0].lat, stops[0].lng) < 40 &&
      Math.abs(toTimestampMs(stops[0].arrivedAt) - toTimestampMs(startPoint.time)) < 5 * 60 * 1000;

    if (!firstStopAtStart) {
      steps.push({
        id: `start-${userId}`,
        kind: "start",
        time: startPoint.time,
        lat: startPoint.lat,
        lng: startPoint.lng,
      });
    }

    let cursorLat = startPoint.lat;
    let cursorLng = startPoint.lng;
    let cursorTimeMs = toTimestampMs(startPoint.time);

    const distanceBetweenTimes = (fromMs: number, toMs: number, fallbackLat1: number, fallbackLng1: number, fallbackLat2: number, fallbackLng2: number) => {
      const segPts = timedPath.filter((pt) => pt.timeMs >= fromMs && pt.timeMs <= toMs);
      if (segPts.length >= 2) {
        let sum = 0;
        for (let i = 1; i < segPts.length; i++) {
          sum += computeDistanceMeters(segPts[i - 1].lat, segPts[i - 1].lng, segPts[i].lat, segPts[i].lng);
        }
        return {
          meters: Math.round(sum),
          pings: sortedPings.filter((p) => {
            const t = toTimestampMs(p.created_at);
            return t > fromMs && t <= toMs;
          }).length,
        };
      }
      return {
        meters: Math.round(computeDistanceMeters(fallbackLat1, fallbackLng1, fallbackLat2, fallbackLng2)),
        pings: sortedPings.filter((p) => {
          const t = toTimestampMs(p.created_at);
          return t > fromMs && t <= toMs;
        }).length,
      };
    };

    for (const stop of stops) {
      const stopArriveMs = toTimestampMs(stop.arrivedAt);
      const directDist = computeDistanceMeters(cursorLat, cursorLng, stop.lat, stop.lng);
      const seg = distanceBetweenTimes(cursorTimeMs, stopArriveMs, cursorLat, cursorLng, stop.lat, stop.lng);
      const travelMeters = Math.max(seg.meters, Math.round(directDist));

      if (steps.length > 0 && travelMeters >= 25) {
        const travelMinutes = Math.max(1, Math.round((stopArriveMs - cursorTimeMs) / 60000));
        steps.push({
          id: `move-to-${stop.id}`,
          kind: "move",
          time: stop.arrivedAt,
          lat: stop.lat,
          lng: stop.lng,
          distanceMeters: travelMeters,
          durationMinutes: travelMinutes,
          pingCount: seg.pings,
        });
      }

      steps.push({
        id: `stop-step-${stop.id}`,
        kind: "stop",
        time: stop.arrivedAt,
        lat: stop.lat,
        lng: stop.lng,
        stop,
      });

      cursorLat = stop.lat;
      cursorLng = stop.lng;
      cursorTimeMs = stop.departedAt ? toTimestampMs(stop.departedAt) : stopArriveMs;
    }

    if (endPoint) {
      const endMs = toTimestampMs(endPoint.time);
      const directToEnd = computeDistanceMeters(cursorLat, cursorLng, endPoint.lat, endPoint.lng);
      const lastStopIsOngoingSameSpot =
        stops.length > 0 &&
        stops[stops.length - 1].isOngoing &&
        computeDistanceMeters(
          stops[stops.length - 1].lat,
          stops[stops.length - 1].lng,
          endPoint.lat,
          endPoint.lng
        ) <= STOP_RADIUS_METERS;

      if (!lastStopIsOngoingSameSpot) {
        const seg = distanceBetweenTimes(cursorTimeMs, endMs, cursorLat, cursorLng, endPoint.lat, endPoint.lng);
        const travelMeters = Math.max(seg.meters, Math.round(directToEnd));

        if (travelMeters >= 25) {
          const travelMinutes = Math.max(1, Math.round((endMs - cursorTimeMs) / 60000));
          steps.push({
            id: `move-end-${userId}`,
            kind: "move",
            time: endPoint.time,
            lat: endPoint.lat,
            lng: endPoint.lng,
            distanceMeters: travelMeters,
            durationMinutes: travelMinutes,
            pingCount: seg.pings,
          });
        }

        const alreadyAtSingleStart =
          steps.length === 1 && steps[0].kind === "start" && directToEnd < 25;
        if (!alreadyAtSingleStart) {
          steps.push({
            id: `current-${userId}`,
            kind: "current",
            time: endPoint.time,
            lat: endPoint.lat,
            lng: endPoint.lng,
          });
        }
      }
    }
  }

  return {
    userId,
    pathPoints,
    waypointsForRouting,
    stops,
    pings: sortedPings,
    steps,
    totalDistanceMeters: Math.round(totalDistanceMeters),
    startPoint,
    endPoint,
  };
}
