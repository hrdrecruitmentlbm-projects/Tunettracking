import { COPY } from "./copy";
import { Task } from "@/types";

/**
 * A task is overdue when its deadline has passed and it is not done.
 * Single source of truth — used by the Kanban column headers, the NOC
 * incident list, and the admin summary.
 */
export function isTaskOverdue(task: Pick<Task, "deadline" | "status">): boolean {
  return Boolean(
    task.deadline &&
      new Date(task.deadline) < new Date() &&
      task.status !== "done"
  );
}

export function getRelativeTime(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return COPY.time.justNow;
  if (diffMins < 60) return COPY.time.minutesAgo(diffMins);
  if (diffHours < 24) return COPY.time.hoursAgo(diffHours);
  return COPY.time.daysAgo(diffDays);
}

export interface TimeRemaining {
  label: string;
  isOverdue: boolean;
  isUrgent: boolean;
  short: string;
}

export function getTimeRemaining(deadline: string | null | undefined): TimeRemaining | null {
  if (!deadline) return null;

  const now = new Date();
  const target = new Date(deadline);
  const diffMs = target.getTime() - now.getTime();
  const isOverdue = diffMs < 0;
  const absMs = Math.abs(diffMs);
  const mins = Math.floor(absMs / (1000 * 60));
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);

  const isUrgent = !isOverdue && diffMs < 24 * 60 * 60 * 1000;

  let label: string;
  let short: string;

  if (mins < 60) {
    label = isOverdue
      ? COPY.time.overdueBy(`${mins} menit`)
      : COPY.time.inMinutes(mins);
    short = isOverdue ? `-${mins}m` : `${mins}m`;
  } else if (hours < 24) {
    label = isOverdue
      ? COPY.time.overdueBy(`${hours} jam`)
      : COPY.time.inHours(hours);
    short = isOverdue ? `-${hours}j` : `${hours}j`;
  } else {
    label = isOverdue
      ? COPY.time.overdueBy(`${days} hari`)
      : COPY.time.inDays(days);
    short = isOverdue ? `-${days}h` : `${days}h`;
  }

  if (diffMs > 0 && diffMs < 24 * 60 * 60 * 1000 && hours === 0) {
    label = COPY.time.dueToday;
  }

  return { label, isOverdue, isUrgent, short };
}

export type UrgencyTier = "critical" | "warning" | "caution" | "safe" | "overdue";

export function getUrgencyTier(
  deadline: string | null | undefined,
  status: string
): UrgencyTier {
  if (status === "done" || !deadline) return "safe";
  const diffMs = new Date(deadline).getTime() - Date.now();
  if (diffMs < 0) return "overdue";
  const hours = diffMs / (1000 * 60 * 60);
  if (hours < 1) return "critical";
  if (hours < 4) return "warning";
  if (hours < 24) return "caution";
  return "safe";
}

export function getDeadlineProgress(
  createdAt: string,
  deadline: string | null | undefined
): { pct: number; color: string } | null {
  if (!deadline) return null;
  const created = new Date(createdAt).getTime();
  const end = new Date(deadline).getTime();
  const now = Date.now();
  const total = end - created;
  if (total <= 0) return { pct: 100, color: "#EF4444" };
  const elapsed = now - created;
  const pct = Math.min(Math.max((elapsed / total) * 100, 0), 100);
  const color =
    pct > 90 ? "#EF4444" : pct > 70 ? "#F97316" : pct > 50 ? "#EAB308" : "#10B981";
  return { pct, color };
}

export function formatShortDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
  });
}

export function formatLongDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Format a timestamp string as HH:MM in Asia/Jakarta (WIB) timezone.
 * Returns "—" if the value is falsy.
 */
export function formatTimeWIB(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleTimeString("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/**
 * Format an attendance_date (YYYY-MM-DD) as e.g. "Senin, 22 Jun 2026" in id-ID locale.
 * Uses Asia/Jakarta to ensure the rendered weekday matches the recorded date
 * even if the user views the page in another timezone.
 */
export function formatAttendanceDate(dateStr: string): string {
  // dateStr is a YYYY-MM-DD string interpreted as a calendar date in WIB.
  // Construct an ISO string at noon WIB to avoid any DST/tz edge cases.
  const iso = `${dateStr}T12:00:00+07:00`;
  return new Date(iso).toLocaleDateString("id-ID", {
    timeZone: "Asia/Jakarta",
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * Format a duration in minutes as "Xj Ym" / "Xj" / "Ym".
 */
export function formatDuration(minutes: number | null | undefined): string {
  if (minutes == null) return "—";
  if (minutes < 1) return "0m";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}j`;
  return `${h}j ${m}m`;
}

/**
 * Convert a Date or ISO timestamp into YYYY-MM-DD in Asia/Jakarta (WIB) timezone.
 * Avoids off-by-one day bugs between 00:00 and 06:59 WIB when using UTC toISOString().
 */
export function getWibDateString(date: Date | string = new Date()): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" });
}

/**
 * Convert an ISO timestamp (or Date) into YYYY-MM-DDTHH:mm in Asia/Jakarta (WIB)
 * for `<input type="datetime-local">` values.
 */
export function toWibDateTimeLocal(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const hour = map.hour === "24" ? "00" : map.hour;
  return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}`;
}

/**
 * Parse a `<input type="datetime-local">` string (YYYY-MM-DDTHH:mm) as WIB (+07:00)
 * and return an ISO UTC string.
 */
export function fromWibDateTimeLocal(localValue: string | null | undefined): string | undefined {
  if (!localValue || !localValue.trim()) return undefined;
  const trimmed = localValue.trim();
  const normalized = trimmed.length === 16 ? `${trimmed}:00+07:00` : `${trimmed}+07:00`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

/**
 * Format a timestamp as readable date+time in WIB, e.g. "26 Nov 2026, 17:00 WIB".
 */
export function formatDateTimeWIB(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  const formatted = d.toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${formatted} WIB`;
}

/**
 * Human-readable lateness duration between deadline and completion/current time.
 */
export function formatLateDuration(
  deadline: string,
  reference: Date | string = new Date()
): string {
  const end = typeof reference === "string" ? new Date(reference) : reference;
  const due = new Date(deadline);
  const diffMs = Math.max(0, end.getTime() - due.getTime());
  const totalMins = Math.floor(diffMs / (1000 * 60));
  if (totalMins < 1) return "< 1 menit";
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return hours > 0 ? `${days} hari ${hours} jam` : `${days} hari`;
  if (hours > 0) return mins > 0 ? `${hours} jam ${mins} mnt` : `${hours} jam`;
  return `${mins} menit`;
}

/**
 * True when a GPS location timestamp is recent enough to be considered live.
 * Used on radar map & roster to avoid showing hours-old positions as active.
 */
export function isLocationFresh(
  iso: string | null | undefined,
  maxMinutes: number = 20
): boolean {
  if (!iso) return false;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts <= maxMinutes * 60_000;
}
