"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import {
  ArrowDown,
  ArrowLeft,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  LocateFixed,
  MapPin,
  Minimize2,
  Navigation,
  PanelRightClose,
  PanelRightOpen,
  Radio,
  RefreshCw,
  Route,
  Search,
  SlidersHorizontal,
  UserRound,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import {
  fetchLocations,
  fetchPings,
  fetchTasks,
  fetchUsers,
  fetchVisits,
  getFocColor,
  getSessionDate,
  LocationPing,
  LocationVisit,
} from "@/lib/db";
import { buildUserRouteSummary, RouteFlowStep } from "@/lib/route-stops";
import { supabase } from "@/lib/supabase";
import { User, Location, Task, UserRole } from "@/types";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import {
  formatAttendanceDate,
  formatDuration,
  formatTimeWIB,
  getRelativeTime,
  isLocationFresh,
} from "@/lib/time";
import { googleMapsUrl, useReverseGeocode } from "@/lib/geocode";
import { COPY } from "@/lib/copy";
import { cn } from "@/lib/utils";
import { useHeartbeat } from "@/hooks/use-heartbeat";

const RadarMap = dynamic(() => import("@/components/map/radar-map").then((m) => m.RadarMap), {
  ssr: false,
  loading: () => (
    <div className="h-full w-full bg-map-panel flex items-center justify-center">
      <div className="text-map-panel-text-muted text-sm">{COPY.loading.map}</div>
    </div>
  ),
});

const DASHBOARD_ROUTES: Record<UserRole, string> = {
  admin: "/dashboard/admin",
  noc: "/dashboard/noc",
  foc: "/dashboard/foc",
  marketing: "/dashboard/marketing",
  finance: "/dashboard/attendance",
};

type VisibleRole = "foc" | "noc" | "marketing";

const ROLE_FILTERS: Array<{ value: VisibleRole; label: string }> = [
  { value: "foc", label: "FOC" },
  { value: "noc", label: "NOC" },
  { value: "marketing", label: "Marketing" },
];

export default function MapPage() {
  const router = useRouter();
  const [users, setUsers] = useState<User[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [dashboardPath, setDashboardPath] = useState("/dashboard/noc");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [focusUserId, setFocusUserId] = useState<string | null>(null);
  const [showRoles, setShowRoles] = useState<VisibleRole[]>(["foc"]);
  const [selectedDate, setSelectedDate] = useState<string>(() => getSessionDate());
  const [currentUserId, setCurrentUserId] = useState<string | undefined>(undefined);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [uiMinimized, setUiMinimized] = useState(true);
  const [rosterCollapsed, setRosterCollapsed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [fitRouteSignal, setFitRouteSignal] = useState(0);
  const [focusPoint, setFocusPoint] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    key: number;
  } | null>(null);
  const [routeState, setRouteState] = useState<{
    key: string;
    visits: LocationVisit[];
    pings: LocationPing[];
  } | null>(null);

  useHeartbeat({ userId: currentUserId });

  useEffect(() => {
    const stored = localStorage.getItem("tutrack-user");
    let nextRoles: VisibleRole[] = ["foc"];
    if (stored) {
      try {
        const user: User = JSON.parse(stored);
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setDashboardPath(DASHBOARD_ROUTES[user.role] || DASHBOARD_ROUTES.noc);
        setCurrentUserId(user.id);
        if (user.role === "admin") {
          nextRoles = ["foc", "noc", "marketing"];
          setShowRoles(nextRoles);
        } else if (user.role === "marketing") {
          nextRoles = ["foc", "marketing"];
          setShowRoles(nextRoles);
        }
      } catch {
        // Invalid cached session is handled by the destination dashboard.
      }
    }

    const paramUser = new URLSearchParams(window.location.search).get("user");
    if (paramUser) {
      setFocusUserId(paramUser);
      setUiMinimized(false);
      setRosterCollapsed(false);
      setFitRouteSignal((prev) => prev + 1);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const [nextUsers, nextLocations, nextTasks] = await Promise.all([
        fetchUsers(),
        fetchLocations(),
        fetchTasks(),
      ]);
      if (cancelled) return;
      const savedMinimized = window.localStorage.getItem("tutrack-map-ui-minimized");
      if (savedMinimized === "false") {
        setUiMinimized(false);
      }
      setUsers(nextUsers);
      setLocations(nextLocations);
      setTasks(nextTasks);
      setLoading(false);
    }

    load();

    const channel = supabase
      .channel(`map-context-${Date.now()}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "locations" },
        async () => {
          const nextLocations = await fetchLocations();
          if (!cancelled) setLocations(nextLocations);
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tasks" },
        async () => {
          const nextTasks = await fetchTasks();
          if (!cancelled) setTasks(nextTasks);
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, []);

  const routeKey = focusUserId ? `${focusUserId}:${selectedDate}:${refreshKey}` : "";

  useEffect(() => {
    if (!focusUserId || !routeKey) return;
    let cancelled = false;

    Promise.all([
      fetchVisits(selectedDate, [focusUserId]),
      fetchPings(selectedDate, [focusUserId]),
    ]).then(([nextVisits, nextPings]) => {
      if (cancelled) return;
      setRouteState({
        key: routeKey,
        visits: nextVisits,
        pings: nextPings,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [focusUserId, selectedDate, routeKey]);

  const routeLoading = Boolean(focusUserId && routeState?.key !== routeKey);
  const routeVisits =
    focusUserId && routeState?.key === routeKey ? routeState.visits : [];
  const routePings =
    focusUserId && routeState?.key === routeKey ? routeState.pings : [];

  const filteredUsers = useMemo(() => {
    const query = search.toLowerCase().trim();
    const locationByUserId = new Map(
      locations.map((location) => [location.user_id, location])
    );

    return users
      .filter((user) => {
        const roleVisible = showRoles.includes(user.role as VisibleRole);
        return roleVisible && (!query || user.name.toLowerCase().includes(query));
      })
      .sort((a, b) => {
        const locA = locationByUserId.get(a.id);
        const locB = locationByUserId.get(b.id);
        if (locA && !locB) return -1;
        if (!locA && locB) return 1;
        if (locA && locB) {
          return (
            new Date(locB.updated_at).getTime() -
            new Date(locA.updated_at).getTime()
          );
        }
        return a.name.localeCompare(b.name, "id");
      });
  }, [locations, search, showRoles, users]);

  const focusedUser = users.find((user) => user.id === focusUserId) ?? null;
  const focusedLocation =
    locations.find((location) => location.user_id === focusUserId) ?? null;
  const focusedTasks = tasks.filter(
    (task) => task.assigned_to === focusUserId && task.status !== "done"
  );
  const focusedOverdue = focusedTasks.filter(
    (task) => task.deadline && new Date(task.deadline) < new Date()
  ).length;

  const visibleLocationList = locations.filter((location) =>
    showRoles.includes(location.user?.role as VisibleRole)
  );
  const activeLocationCount = visibleLocationList.length;
  const freshLocationCount = visibleLocationList.filter((location) =>
    isLocationFresh(location.updated_at, 20)
  ).length;

  const toggleRole = (role: VisibleRole) => {
    setShowRoles((previous) =>
      previous.includes(role)
        ? previous.filter((item) => item !== role)
        : [...previous, role]
    );
  };

  const handleUserFocus = (userId: string) => {
    setFocusUserId(userId);
    setFocusPoint(null);
    setMobilePanelOpen(false);
    setFitRouteSignal((prev) => prev + 1);
  };

  const handleSelectUserFromMap = (userId: string) => {
    setFocusUserId(userId);
    setFocusPoint(null);
    setUiMinimized(false);
    setRosterCollapsed(false);
    setFitRouteSignal((prev) => prev + 1);
  };

  const handleClearFocus = () => {
    setFocusUserId(null);
    setFocusPoint(null);
  };

  const handleFocusPoint = (lat: number, lng: number) => {
    setFocusPoint({ lat, lng, zoom: 17, key: Date.now() });
    setMobilePanelOpen(false);
  };

  const handleFitUserRoute = () => {
    setFocusPoint(null);
    setFitRouteSignal((prev) => prev + 1);
    setMobilePanelOpen(false);
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshKey((prev) => prev + 1);
    try {
      const [nextLocations, nextTasks] = await Promise.all([
        fetchLocations(),
        fetchTasks(),
      ]);
      setLocations(nextLocations);
      setTasks(nextTasks);
    } finally {
      setRefreshing(false);
    }
  };

  const toggleUiMinimized = () => {
    setUiMinimized((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        window.localStorage.setItem("tutrack-map-ui-minimized", String(next));
      }
      return next;
    });
  };

  if (loading) {
    return <MapPageSkeleton />;
  }

  return (
    <main className="relative h-[100dvh] min-h-[560px] w-full overflow-hidden bg-map-panel">
      <h1 className="sr-only">{COPY.pages.map.title}</h1>
      <p className="sr-only" aria-live="polite">
        {activeLocationCount} lokasi personel tersedia. {filteredUsers.length} personel
        cocok dengan filter saat ini.
      </p>

      <RadarMap
        height="100%"
        variant="flush"
        showRoles={showRoles}
        focusUserId={focusUserId}
        focusPoint={focusPoint}
        sessionDate={selectedDate}
        layoutKey={`${showRoles.join("-")}-${selectedDate}-${mobilePanelOpen}-${uiMinimized}-${rosterCollapsed}`}
        refreshKey={refreshKey}
        coordsClassName="bottom-20 md:bottom-16"
        layerSwitcherClassName={
          rosterCollapsed
            ? "bottom-20 right-3 md:bottom-4 md:right-3"
            : "bottom-20 right-3 md:bottom-4 md:right-[380px]"
        }
        hideOverlayControls={uiMinimized}
        onSelectUser={handleSelectUserFromMap}
        fitRouteSignal={fitRouteSignal}
      />

      {!uiMinimized && (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-[450] h-28 bg-gradient-to-b from-map-scrim/45 via-map-scrim/15 to-transparent" />
      )}

      {/* Compact Top-Left Navigation & Minimize/Expand Toggle */}
      <div className="absolute left-14 top-3 z-[500] flex items-center gap-2">
        <button
          type="button"
          onClick={() => router.push(dashboardPath)}
          className="flex h-10 w-10 items-center justify-center rounded-2xl border border-map-panel-border bg-map-panel/88 text-map-panel-text shadow-2xl backdrop-blur-xl transition-colors hover:bg-map-panel-text hover:text-tunet-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tunet-signal"
          aria-label={COPY.pages.map.back}
        >
          <ArrowLeft className="h-4 w-4" />
        </button>

        {uiMinimized ? (
          <div className="flex items-center gap-1 rounded-2xl border border-map-panel-border bg-map-panel/88 p-1 shadow-2xl backdrop-blur-xl">
            <span className="flex items-center gap-1.5 px-2.5 text-xs font-medium text-map-panel-text">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-tunet-signal opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-tunet-signal" />
              </span>
              <span className="hidden sm:inline">Radar</span>
              <span className="font-mono text-[11px] text-tunet-signal">
                {freshLocationCount}/{activeLocationCount}
              </span>
            </span>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="flex h-8 w-8 items-center justify-center rounded-xl text-map-panel-text-muted transition-colors hover:bg-map-panel-hover hover:text-tunet-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tunet-signal disabled:opacity-60"
              aria-label="Segarkan posisi terbaru"
              title="Segarkan posisi terbaru"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
            </button>
            <button
              type="button"
              onClick={toggleUiMinimized}
              className="flex h-8 items-center gap-1.5 rounded-xl bg-tunet-signal/15 px-2.5 text-xs font-medium text-tunet-signal transition-colors hover:bg-tunet-signal/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tunet-signal"
              aria-label="Tampilkan menu peta"
              title="Tampilkan menu, filter & daftar personel"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Menu</span>
            </button>
          </div>
        ) : (
          <>
            <div className="rounded-2xl border border-map-panel-border bg-map-panel/88 px-3.5 py-1.5 shadow-2xl backdrop-blur-xl">
              <div className="flex items-center gap-2">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-tunet-signal opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-tunet-signal" />
                </span>
                <p className="font-display text-sm font-semibold text-map-panel-text">
                  Radar operasi
                </p>
              </div>
              <p className="hidden text-[10px] text-map-panel-text-muted sm:block">
                {freshLocationCount} aktif · {activeLocationCount} di peta
              </p>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="flex h-10 items-center gap-1.5 rounded-2xl border border-map-panel-border bg-map-panel/88 px-3 text-xs font-medium text-map-panel-text shadow-2xl backdrop-blur-xl transition-colors hover:bg-map-panel-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tunet-signal disabled:opacity-60"
              aria-label="Segarkan posisi terbaru"
              title="Segarkan posisi terbaru"
            >
              <RefreshCw className={cn("h-4 w-4 text-tunet-signal", refreshing && "animate-spin")} />
              <span className="hidden sm:inline">Segarkan</span>
            </button>
            <button
              type="button"
              onClick={toggleUiMinimized}
              className="flex h-10 items-center gap-1.5 rounded-2xl border border-map-panel-border bg-map-panel/88 px-3 text-xs font-medium text-map-panel-text shadow-2xl backdrop-blur-xl transition-colors hover:bg-map-panel-hover hover:text-tunet-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tunet-signal"
              aria-label="Minimize menu peta"
              title="Sembunyikan menu supaya 1 layar peta penuh"
            >
              <Minimize2 className="h-4 w-4 text-tunet-signal" />
              <span className="hidden sm:inline">Minimize</span>
            </button>
          </>
        )}
      </div>

      {!uiMinimized && (
        <>
          <div
            className={cn(
              "absolute left-3 right-3 top-[78px] z-[500]",
              !rosterCollapsed && "md:right-[380px]"
            )}
          >
            <div className="flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-2xl border-map-panel-border bg-map-panel/88 p-1.5 shadow-2xl backdrop-blur-xl">
              <span className="flex h-9 shrink-0 items-center gap-1.5 px-2 text-[10px] uppercase tracking-wider text-map-panel-text-muted">
                <Radio className="h-3.5 w-3.5 text-tunet-signal" />
                Tim
              </span>
              {ROLE_FILTERS.map((role) => {
                const selected = showRoles.includes(role.value);
                return (
                  <button
                    key={role.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleRole(role.value)}
                    className={cn(
                      "min-h-9 shrink-0 rounded-xl px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tunet-signal",
                      selected
                        ? "bg-map-panel-text text-tunet-bg"
                        : "text-map-panel-text-muted hover:bg-map-panel-hover hover:text-map-panel-text"
                    )}
                  >
                    {role.label}
                  </button>
                );
              })}
              <span className="mx-1 h-5 w-px shrink-0 bg-map-panel-border" />
              <label className="flex h-9 shrink-0 items-center gap-2 rounded-xl px-2 text-xs text-map-panel-text-muted">
                <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="sr-only">Tanggal sesi</span>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(event) => setSelectedDate(event.target.value)}
                  max={getSessionDate()}
                  className="bg-transparent font-mono text-[11px] text-map-panel-text outline-none"
                />
              </label>
              {selectedDate !== getSessionDate() && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(getSessionDate())}
                  className="min-h-9 shrink-0 rounded-xl px-3 text-xs text-tunet-signal transition-colors hover:bg-map-panel-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tunet-signal"
                >
                  Hari ini
                </button>
              )}
            </div>
          </div>

          <div className="absolute bottom-4 left-3 z-[500] hidden items-center gap-3 rounded-2xl border-map-panel-border bg-map-panel/88 px-3 py-2 text-[10px] text-map-panel-text-muted shadow-2xl backdrop-blur-xl md:flex">
            <LegendDot className="bg-tunet-green" label={COPY.pages.map.legendActive} />
            <LegendDot className="bg-status-progress" label={COPY.pages.map.legendIdle} />
            <LegendDot className="bg-status-overdue" label={COPY.pages.map.legendOverdue} />
            <span className="flex items-center gap-1.5">
              <span className="h-0.5 w-4 bg-tunet-signal" />
              Alur Rute (→)
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-tunet-signal text-[9px] font-bold text-tunet-bg">
                1
              </span>
              Pin (≥15 mnt)
            </span>
          </div>

          {rosterCollapsed ? (
            <button
              type="button"
              onClick={() => setRosterCollapsed(false)}
              className="absolute right-3 top-3 z-[500] hidden h-10 items-center gap-2 rounded-2xl border border-map-panel-border bg-map-panel/90 px-3.5 text-xs font-medium text-map-panel-text shadow-2xl backdrop-blur-xl transition-colors hover:bg-map-panel-hover md:flex"
              aria-label="Buka panel konteks lapangan"
            >
              <PanelRightOpen className="h-4 w-4 text-tunet-signal" />
              <span>Personel ({filteredUsers.length})</span>
            </button>
          ) : (
            <aside className="absolute bottom-3 right-3 top-3 z-[500] hidden w-[360px] overflow-hidden rounded-3xl border-map-panel-border bg-tunet-surface/94 shadow-2xl backdrop-blur-2xl md:flex md:flex-col">
              <RosterPanel
                users={filteredUsers}
                locations={locations}
                tasks={tasks}
                search={search}
                onSearchChange={setSearch}
                focusUserId={focusUserId}
                focusedUser={focusedUser}
                focusedLocation={focusedLocation}
                focusedTaskCount={focusedTasks.length}
                focusedOverdue={focusedOverdue}
                selectedDate={selectedDate}
                routeVisits={routeVisits}
                routePings={routePings}
                routeLoading={routeLoading}
                onFocus={handleUserFocus}
                onFocusPoint={handleFocusPoint}
                onFitUserRoute={handleFitUserRoute}
                onClearFocus={handleClearFocus}
                onCollapseDesktop={() => setRosterCollapsed(true)}
              />
            </aside>
          )}

          <section
            aria-label="Daftar personel"
            className={cn(
              "absolute inset-x-2 bottom-2 z-[600] flex flex-col overflow-hidden rounded-3xl border-map-panel-border bg-tunet-surface/96 shadow-2xl backdrop-blur-2xl transition-[height] duration-300 md:hidden",
              mobilePanelOpen ? "h-[60vh]" : "h-16"
            )}
          >
            <button
              type="button"
              onClick={() => setMobilePanelOpen((open) => !open)}
              className="flex h-16 shrink-0 items-center justify-between px-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-tunet-signal"
              aria-expanded={mobilePanelOpen}
            >
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-tunet-signal/15 text-tunet-signal">
                  <UserRound className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-medium text-tunet-text">
                    {focusedUser ? focusedUser.name : "Personel lapangan"}
                  </p>
                  <p className="text-[10px] text-tunet-text-muted">
                    {filteredUsers.length} personel pada filter ini
                  </p>
                </div>
              </div>
              {mobilePanelOpen ? (
                <ChevronDown className="h-5 w-5 text-tunet-text-muted" />
              ) : (
                <ChevronUp className="h-5 w-5 text-tunet-text-muted" />
              )}
            </button>

            {mobilePanelOpen && (
              <div className="min-h-0 flex-1 border-t border-tunet-border">
                <RosterPanel
                  users={filteredUsers}
                  locations={locations}
                  tasks={tasks}
                  search={search}
                  onSearchChange={setSearch}
                  focusUserId={focusUserId}
                  focusedUser={focusedUser}
                  focusedLocation={focusedLocation}
                  focusedTaskCount={focusedTasks.length}
                  focusedOverdue={focusedOverdue}
                  selectedDate={selectedDate}
                  routeVisits={routeVisits}
                  routePings={routePings}
                  routeLoading={routeLoading}
                  onFocus={handleUserFocus}
                  onFocusPoint={handleFocusPoint}
                  onFitUserRoute={handleFitUserRoute}
                  onClearFocus={handleClearFocus}
                  compact
                />
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}

function formatDistanceCompact(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function StopAddressLine({
  lat,
  lng,
  enabled = true,
}: {
  lat: number;
  lng: number;
  enabled?: boolean;
}) {
  const { address, loading } = useReverseGeocode(lat, lng, enabled);
  if (address) return <span className="truncate">{address}</span>;
  if (loading) return <span className="truncate opacity-70">Memuat alamat...</span>;
  return (
    <span className="truncate font-mono">
      {lat.toFixed(5)}, {lng.toFixed(5)}
    </span>
  );
}

function RouteStepRow({
  step,
  accentColor,
  isHistorical,
  onFocusPoint,
}: {
  step: RouteFlowStep;
  accentColor: string;
  isHistorical: boolean;
  onFocusPoint: (lat: number, lng: number) => void;
}) {
  if (step.kind === "move") {
    return (
      <div className="flex items-center gap-2 py-1 pl-3 text-[10px] text-tunet-text-muted">
        <div className="flex flex-col items-center">
          <span className="h-2.5 w-px border-l border-dashed border-tunet-border" />
          <ArrowDown className="h-3 w-3 text-tunet-signal" />
          <span className="h-2.5 w-px border-l border-dashed border-tunet-border" />
        </div>
        <span className="rounded-md bg-tunet-surface/60 px-2 py-0.5 font-mono text-[10px] text-tunet-text-muted">
          Bergerak{" "}
          {step.distanceMeters != null ? `±${formatDistanceCompact(step.distanceMeters)}` : ""}
          {step.durationMinutes != null ? ` · ${formatDuration(step.durationMinutes)}` : ""}
        </span>
      </div>
    );
  }

  if (step.kind === "stop" && step.stop) {
    const stop = step.stop;
    return (
      <div className="flex items-start justify-between gap-2 rounded-xl border border-tunet-border/80 bg-tunet-surface/85 px-2.5 py-2">
        <button
          type="button"
          onClick={() => onFocusPoint(stop.lat, stop.lng)}
          className="flex min-w-0 flex-1 items-start gap-2 text-left transition-colors hover:text-tunet-signal"
        >
          <span
            className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white shadow-sm"
            style={{ backgroundColor: accentColor }}
          >
            {stop.stopNumber}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="text-[11px] font-semibold text-tunet-text">
                Pin {stop.stopNumber}
              </p>
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[9px] font-semibold",
                  stop.isOngoing
                    ? "bg-tunet-green/20 text-tunet-green"
                    : "bg-tunet-signal/15 text-tunet-signal"
                )}
              >
                {stop.isOngoing
                  ? `Berhenti ${formatDuration(stop.durationMinutes)}`
                  : formatDuration(stop.durationMinutes)}
              </span>
            </div>
            <p className="mt-0.5 flex items-center gap-1 text-[10px] text-tunet-text-muted">
              <StopAddressLine lat={stop.lat} lng={stop.lng} />
            </p>
            <p className="mt-0.5 text-[10px] text-tunet-text-muted">
              {formatTimeWIB(stop.arrivedAt)}
              {stop.departedAt
                ? `–${formatTimeWIB(stop.departedAt)} WIB`
                : " WIB · Masih di lokasi"}
            </p>
          </div>
        </button>
        <a
          href={googleMapsUrl(stop.lat, stop.lng)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Buka Pin ${stop.stopNumber} di Google Maps`}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-tunet-text-muted transition-colors hover:bg-tunet-surface-hover hover:text-tunet-signal"
        >
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    );
  }

  const isStart = step.kind === "start";
  return (
    <div className="flex items-start justify-between gap-2 rounded-xl border border-tunet-border/60 bg-tunet-surface/60 px-2.5 py-2">
      <button
        type="button"
        onClick={() => onFocusPoint(step.lat, step.lng)}
        className="flex min-w-0 flex-1 items-start gap-2 text-left transition-colors hover:text-tunet-signal"
      >
        <span
          className={cn(
            "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px]",
            isStart
              ? "border-tunet-border bg-tunet-bg text-tunet-text"
              : "border-tunet-green/50 bg-tunet-green/15 text-tunet-green"
          )}
        >
          {isStart ? (
            <Navigation className="h-2.5 w-2.5" />
          ) : (
            <LocateFixed className="h-2.5 w-2.5" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-medium text-tunet-text">
            {isStart
              ? "Mulai perjalanan"
              : isHistorical
              ? "Titik terakhir"
              : "Posisi sekarang"}
          </p>
          <p className="mt-0.5 flex items-center gap-1 text-[10px] text-tunet-text-muted">
            <StopAddressLine lat={step.lat} lng={step.lng} />
          </p>
          <p className="mt-0.5 text-[10px] text-tunet-text-muted">
            Pukul {formatTimeWIB(step.time)} WIB
          </p>
        </div>
      </button>
      <a
        href={googleMapsUrl(step.lat, step.lng)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Buka lokasi di Google Maps"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-tunet-text-muted transition-colors hover:bg-tunet-surface-hover hover:text-tunet-signal"
      >
        <ExternalLink className="h-3 w-3" />
      </a>
    </div>
  );
}

function RosterPanel({
  users,
  locations,
  tasks,
  search,
  onSearchChange,
  focusUserId,
  focusedUser,
  focusedLocation,
  focusedTaskCount,
  focusedOverdue,
  selectedDate,
  routeVisits,
  routePings,
  routeLoading,
  onFocus,
  onFocusPoint,
  onFitUserRoute,
  onClearFocus,
  onCollapseDesktop,
  compact = false,
}: {
  users: User[];
  locations: Location[];
  tasks: Task[];
  search: string;
  onSearchChange: (value: string) => void;
  focusUserId: string | null;
  focusedUser: User | null;
  focusedLocation: Location | null;
  focusedTaskCount: number;
  focusedOverdue: number;
  selectedDate: string;
  routeVisits: LocationVisit[];
  routePings: LocationPing[];
  routeLoading: boolean;
  onFocus: (userId: string) => void;
  onFocusPoint: (lat: number, lng: number) => void;
  onFitUserRoute: () => void;
  onClearFocus: () => void;
  onCollapseDesktop?: () => void;
  compact?: boolean;
}) {
  const [showAllPings, setShowAllPings] = useState(false);

  const { address: focusedAddress, loading: loadingFocusedAddress } = useReverseGeocode(
    focusedLocation?.lat,
    focusedLocation?.lng,
    Boolean(focusedLocation)
  );

  const isHistorical = selectedDate !== getSessionDate();
  const routeSummary = useMemo(() => {
    if (!focusUserId) return null;
    return buildUserRouteSummary({
      userId: focusUserId,
      visits: routeVisits,
      pings: routePings,
      liveLocation: focusedLocation,
      sessionDate: selectedDate,
      isHistorical,
    });
  }, [focusUserId, routeVisits, routePings, focusedLocation, selectedDate, isHistorical]);

  const userRouteColor = focusedUser
    ? focusedUser.role === "marketing"
      ? "#A855F7"
      : getFocColor(focusedUser.id)
    : "#10B981";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={cn("border-b border-tunet-border", compact ? "p-3" : "p-4")}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-display text-base font-semibold text-tunet-text">
              Konteks lapangan
            </p>
            <p className="mt-0.5 text-xs text-tunet-text-muted">
              Pilih personel untuk lihat alur rute &amp; Pin berhenti
            </p>
          </div>
          <div className="flex items-center gap-1">
            {focusUserId && (
              <button
                type="button"
                onClick={onClearFocus}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-tunet-text-muted transition-colors hover:bg-tunet-surface-hover hover:text-tunet-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tunet-signal"
                aria-label="Hapus fokus personel"
                title="Hapus fokus personel"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            {onCollapseDesktop && (
              <button
                type="button"
                onClick={onCollapseDesktop}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-tunet-text-muted transition-colors hover:bg-tunet-surface-hover hover:text-tunet-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tunet-signal"
                aria-label="Minimize panel personel"
                title="Minimize panel personel"
              >
                <PanelRightClose className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <div className="relative mt-3">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-tunet-text-muted" />
          <Input
            placeholder={COPY.pages.map.searchPlaceholder}
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            className="h-9 bg-tunet-bg pl-9 text-xs text-tunet-text"
          />
        </div>

        {isHistorical && (
          <p className="mt-2 text-[10px] text-tunet-text-muted">
            {COPY.pages.map.currentPositionNote}
          </p>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {focusedUser && (
          <div className="mb-3 rounded-2xl border border-tunet-signal/25 bg-tunet-signal/8 p-3">
            <div className="flex items-start gap-3">
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-display text-sm font-semibold text-white"
                style={{ backgroundColor: userRouteColor }}
              >
                {focusedUser.name.charAt(0)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="truncate text-sm font-medium text-tunet-text">
                      {focusedUser.name}
                    </p>
                    <p className="text-[10px] uppercase tracking-wider text-tunet-text-muted">
                      {focusedUser.role}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onFitUserRoute}
                    title="Pusatkan peta ke seluruh rute"
                    className="inline-flex items-center gap-1 rounded-lg bg-tunet-signal/15 px-2 py-1 text-[10px] font-medium text-tunet-signal transition-colors hover:bg-tunet-signal/25"
                  >
                    <LocateFixed className="h-3 w-3" />
                    Pusatkan Rute
                  </button>
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-2 text-[11px]">
                  <span className="rounded-lg bg-tunet-bg/70 px-2 py-1.5 text-tunet-text-muted">
                    Tugas aktif{" "}
                    <strong className="font-mono text-tunet-text">
                      {focusedTaskCount}
                    </strong>
                  </span>
                  <span className="rounded-lg bg-tunet-bg/70 px-2 py-1.5 text-tunet-text-muted">
                    Terlambat{" "}
                    <strong
                      className={cn(
                        "font-mono",
                        focusedOverdue > 0
                          ? "text-status-overdue"
                          : "text-tunet-text"
                      )}
                    >
                      {focusedOverdue}
                    </strong>
                  </span>
                </div>

                {focusedLocation ? (
                  <div className="mt-2.5 space-y-1.5 rounded-xl bg-tunet-bg/75 p-2.5 text-[11px]">
                    <div className="flex items-start gap-1.5 text-tunet-text">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-tunet-signal" />
                      <span className="leading-snug">
                        {focusedAddress
                          ? focusedAddress
                          : loadingFocusedAddress
                          ? "Mencari nama jalan / area..."
                          : "Alamat tidak tersedia"}
                      </span>
                    </div>
                    <p className="font-mono text-[10px] text-tunet-text-muted">
                      {focusedLocation.lat.toFixed(5)}, {focusedLocation.lng.toFixed(5)}
                      {focusedLocation.accuracy
                        ? ` · ±${Math.round(focusedLocation.accuracy)}m`
                        : ""}
                    </p>
                    <p className="flex items-center gap-1.5 text-[10px] text-tunet-text-muted">
                      <Clock className="h-3 w-3 shrink-0" />
                      <span>
                        {formatTimeWIB(focusedLocation.updated_at)} WIB ·{" "}
                        {getRelativeTime(focusedLocation.updated_at)}
                      </span>
                    </p>
                    <a
                      href={googleMapsUrl(focusedLocation.lat, focusedLocation.lng)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-tunet-signal/15 px-2.5 py-1.5 text-[11px] font-medium text-tunet-signal transition-colors hover:bg-tunet-signal/25"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Buka di Google Maps
                    </a>
                  </div>
                ) : (
                  <p className="mt-2 flex items-center gap-1.5 text-[10px] text-tunet-text-muted">
                    <Clock className="h-3 w-3" />
                    {COPY.pages.map.neverReported}
                  </p>
                )}

                <div className="mt-2.5 rounded-xl bg-tunet-bg/75 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-medium text-tunet-text">
                      <Route className="h-3.5 w-3.5 text-tunet-signal" />
                      Alur Perjalanan
                    </span>
                    {routeSummary && (
                      <span className="text-[10px] text-tunet-text-muted">
                        {routeSummary.stops.length} Pin (≥15m) ·{" "}
                        {formatDistanceCompact(routeSummary.totalDistanceMeters)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[10px] text-tunet-text-muted">
                    {formatAttendanceDate(selectedDate)} · Cukup 1 Pin per lokasi (15 mnt pertama)
                  </p>

                  {routeLoading ? (
                    <div className="mt-2 space-y-1.5">
                      <Skeleton className="h-10 w-full rounded-lg" />
                      <Skeleton className="h-10 w-full rounded-lg" />
                    </div>
                  ) : !routeSummary || routeSummary.steps.length === 0 ? (
                    <p className="mt-2 text-[10px] leading-relaxed text-tunet-text-muted">
                      Belum ada riwayat perjalanan pada tanggal ini. Rute &amp; Pin berhenti otomatis tercatat saat GPS aktif di aplikasi/web atau Live Location Telegram.
                    </p>
                  ) : (
                    <>
                      <div className="mt-2 max-h-60 space-y-0.5 overflow-y-auto pr-1">
                        {routeSummary.steps.map((step) => (
                          <RouteStepRow
                            key={step.id}
                            step={step}
                            accentColor={userRouteColor}
                            isHistorical={isHistorical}
                            onFocusPoint={onFocusPoint}
                          />
                        ))}
                      </div>

                      {routeSummary.pings.length > 0 && (
                        <div className="mt-2 border-t border-tunet-border/60 pt-2">
                          <button
                            type="button"
                            onClick={() => setShowAllPings((v) => !v)}
                            className="flex w-full items-center justify-between text-[10px] font-medium text-tunet-text-muted hover:text-tunet-signal"
                          >
                            <span>
                              Riwayat titik GPS ({routeSummary.pings.length} titik)
                            </span>
                            {showAllPings ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>

                          {showAllPings && (
                            <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto pr-1">
                              {routeSummary.pings.map((p) => (
                                <div
                                  key={p.id}
                                  className="flex items-center justify-between gap-2 rounded-lg border border-tunet-border/50 bg-tunet-surface/60 px-2 py-1 text-[10px]"
                                >
                                  <button
                                    type="button"
                                    onClick={() => onFocusPoint(p.lat, p.lng)}
                                    className="min-w-0 flex-1 truncate text-left text-tunet-text-muted hover:text-tunet-signal"
                                  >
                                    #{p.ping_number} · {formatTimeWIB(p.created_at)} WIB ·{" "}
                                    <span className="font-mono">
                                      {p.lat.toFixed(4)}, {p.lng.toFixed(4)}
                                    </span>
                                  </button>
                                  <a
                                    href={googleMapsUrl(p.lat, p.lng)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`Buka titik ${p.ping_number} di Google Maps`}
                                    className="text-tunet-text-muted hover:text-tunet-signal"
                                  >
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
        {users.length === 0 ? (
          <div className="py-8">
            <EmptyState
              icon={UserRound}
              title={COPY.empty.noMatchingMembers.title}
              description={COPY.empty.noMatchingMembers.description}
              variant="inline"
            />
          </div>
        ) : (
          <div className="space-y-1">
            {users.map((user) => {
              const location = locations.find((item) => item.user_id === user.id);
              const assignedTasks = tasks.filter(
                (task) => task.assigned_to === user.id && task.status !== "done"
              );
              const overdue = assignedTasks.some(
                (task) => task.deadline && new Date(task.deadline) < new Date()
              );
              const active = assignedTasks.some(
                (task) => task.status === "in_progress"
              );
              const selected = focusUserId === user.id;
              const isFresh = location ? isLocationFresh(location.updated_at, 20) : false;

              return (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => onFocus(user.id)}
                  aria-pressed={selected}
                  className={cn(
                    "group flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tunet-signal",
                    selected
                      ? "bg-tunet-signal/12 ring-1 ring-tunet-signal/30"
                      : "hover:bg-tunet-surface-hover"
                  )}
                >
                  <span
                    className={cn(
                      "relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-semibold",
                      user.role === "marketing"
                        ? "bg-purple-500/15 text-purple-400"
                        : overdue
                        ? "bg-status-overdue/15 text-status-overdue"
                        : active
                        ? "bg-tunet-green/15 text-tunet-green"
                        : "bg-status-progress/15 text-status-progress"
                    )}
                  >
                    {user.name.charAt(0)}
                    {location && (
                      <span
                        className={cn(
                          "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-tunet-surface",
                          isFresh ? "bg-tunet-green" : "bg-status-progress"
                        )}
                      />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-tunet-text">
                        {user.name}
                      </span>
                      <span className="text-[9px] uppercase tracking-wider text-tunet-text-muted">
                        {user.role}
                      </span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-tunet-text-muted">
                      {location ? (
                        isFresh ? (
                          <>
                            <Wifi className="h-3 w-3 text-tunet-green" />
                            <span>GPS aktif · {getRelativeTime(location.updated_at)}</span>
                          </>
                        ) : (
                          <>
                            <WifiOff className="h-3 w-3 text-status-progress" />
                            <span className="text-status-progress">
                              Tidak update · {getRelativeTime(location.updated_at)}
                            </span>
                          </>
                        )
                      ) : (
                        <>
                          <MapPin className="h-3 w-3" />
                          {user.role === "noc"
                            ? COPY.pages.map.inOffice
                            : COPY.pages.map.neverReported}
                        </>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function LegendDot({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn("h-2 w-2 rounded-full", className)} />
      {label}
    </span>
  );
}

function MapPageSkeleton() {
  return (
    <div className="relative h-[100dvh] overflow-hidden bg-map-panel">
      <Skeleton className="h-full w-full rounded-none bg-map-panel" />
      <div className="absolute left-14 top-3 flex gap-2">
        <Skeleton className="h-10 w-10 rounded-2xl" />
        <Skeleton className="h-10 w-36 rounded-2xl" />
      </div>
    </div>
  );
}
