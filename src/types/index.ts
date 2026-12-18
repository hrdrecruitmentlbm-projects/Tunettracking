export type UserRole = "admin" | "noc" | "foc" | "marketing" | "finance";

/** Canonical role list — validate against this instead of re-declaring unions. */
export const USER_ROLES: readonly UserRole[] = ["admin", "noc", "foc", "marketing", "finance"];

/** Human-readable role names for badges, dropdowns, and filters. */
export const ROLE_LABELS: Record<UserRole, string> = {
  admin: "Admin",
  noc: "NOC",
  foc: "FOC",
  marketing: "Marketing",
  finance: "Admin Keuangan",
};

export type TaskStatus = "assigned" | "in_progress" | "review" | "done";

export type TaskPriority = "critical" | "high" | "medium" | "low";

export interface User {
  id: string;
  name: string;
  pin: string;
  role: UserRole;
  phone?: string;
  telegram_id?: string;
  telegram_chat_id?: number;
  is_active: boolean;
  created_at: string;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  created_by: string;
  assigned_to?: string;
  location_name: string;
  location_lat: number;
  location_lng: number;
  deadline?: string;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
  deleted_at?: string | null;
  tags?: Tag[];
  assignee?: User;
  creator?: User;
  attachments?: Attachment[];
}

export interface Attachment {
  id: string;
  task_id: string;
  uploaded_by: string;
  file_path: string;
  file_name: string;
  file_size: number;
  mime_type: string;
  upload_phase: "in_progress" | "completed";
  caption?: string;
  created_at: string;
  signed_url?: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
}

export interface Location {
  id: string;
  user_id: string;
  lat: number;
  lng: number;
  accuracy?: number;
  updated_at: string;
  arrived_at?: string;
  session_date?: string;
  user?: User;
}

export interface Notification {
  id: string;
  user_id: string;
  title: string;
  message: string;
  type: "task_assigned" | "status_update" | "overdue" | "completed";
  read: boolean;
  created_at: string;
  task_id?: string;
  metadata?: Record<string, unknown>;
}

export const STATUS_CONFIG: Record<TaskStatus, { label: string; color: string }> = {
  assigned: { label: "Baru Ditugaskan", color: "#3B82F6" },
  in_progress: { label: "Sedang Dikerjakan", color: "#F59E0B" },
  review: { label: "Sedang di Review", color: "#8B5CF6" },
  done: { label: "Selesai", color: "#10B981" },
};

export const PRIORITY_CONFIG: Record<TaskPriority, { label: string; color: string; dot: string }> = {
  low: { label: "Rendah", color: "bg-priority-low", dot: "bg-priority-low" },
  medium: { label: "Sedang", color: "bg-priority-medium", dot: "bg-priority-medium" },
  high: { label: "Tinggi", color: "bg-priority-high", dot: "bg-priority-high" },
  critical: { label: "Urgent", color: "bg-priority-critical", dot: "bg-priority-critical" },
};

/**
 * Soft per-column WIP limits for the Kanban board. Warning-only — drops are
 * never blocked. Statuses absent from this map have no limit.
 */
export const WIP_LIMITS: Partial<Record<TaskStatus, number>> = {
  in_progress: 8,
};

export type AttendanceType = "berangkat" | "pulang" | "izin";
export type AttendanceSource = "apk" | "web";

export interface Attendance {
  id: string;
  user_id: string;
  type: AttendanceType;
  timestamp: string;
  attendance_date: string;
  location_lat?: number | null;
  location_lng?: number | null;
  notes?: string | null;
  photo_file_id?: string | null;
  source?: AttendanceSource | null;
  recorded_by?: string | null;
  created_at: string;
}

export interface AttendanceWithUser extends Attendance {
  user?: User;
  recorded_by_user?: Pick<User, "id" | "name" | "role"> | null;
  todos?: AttendanceTodo[];
}

export interface AttendanceStats {
  thisMonthDays: number;
  totalDays: number;
  averageDurationMinutes: number;
  hadirPercentage: number;
}

export const ATTENDANCE_TYPE_CONFIG: Record<AttendanceType, { label: string; color: string; bg: string }> = {
  berangkat: {
    label: "Berangkat",
    color: "text-tunet-green",
    bg: "bg-tunet-green/20 border-tunet-green/40",
  },
  pulang: {
    label: "Pulang",
    color: "text-tunet-ember",
    bg: "bg-tunet-ember/20 border-tunet-ember/40",
  },
  izin: {
    label: "Izin",
    color: "text-status-assigned",
    bg: "bg-status-assigned/20 border-status-assigned/40",
  },
};

export interface GroupedDay {
  date: string;
  berangkat: Attendance | null;
  pulang: Attendance | null;
  izin: Attendance | null;
  durationMinutes: number | null;
  todos: AttendanceTodo[];
}

export interface AttendanceTodo {
  id: string;
  attendance_id: string;
  user_id: string;
  title: string;
  created_at: string;
}

export interface AttendanceReminderSettings {
  id: string;
  enabled: boolean;
  berangkat_time: string; // "HH:mm" WIB
  pulang_time: string; // "HH:mm" WIB
  grace_minutes: number;
  active_days: number[]; // 0 = Minggu .. 6 = Sabtu
  sound_enabled: boolean;
  telegram_enabled: boolean;
  updated_at: string;
}

export const DEFAULT_ATTENDANCE_REMINDER_SETTINGS: AttendanceReminderSettings = {
  id: "default",
  enabled: true,
  berangkat_time: "08:00",
  pulang_time: "17:00",
  grace_minutes: 0,
  active_days: [1, 2, 3, 4, 5, 6],
  sound_enabled: true,
  telegram_enabled: true,
  updated_at: new Date(0).toISOString(),
};

// ===== MARKETING TYPES =====

export type ProspectStatus = "belum_diproses" | "sudah_followup" | "acc" | "tidak";

/**
 * Prospect statuses are admin-managed via Settings > Label Status Prospek
 * (backed by the `prospect_statuses` table). Prospect rows store the stable
 * `key`, so labels can be renamed without breaking history. Anything not in
 * the table falls back to rendering the raw key with UNKNOWN_STATUS_COLOR.
 */
export interface ProspectStatusConfig {
  id?: string;
  key: string;
  label: string;
  color: string;
  sort_order?: number;
  is_deletable?: boolean;
}

export const UNKNOWN_STATUS_COLOR = "#6B7280";

export type TowerSiteStatus = "baru_ditugaskan" | "pending" | "diproses" | "acc" | "rejected";

export type CardType = "task" | "prospect" | "tower";

export interface Prospect {
  id: string;
  name: string;
  phone: string;
  address: string;
  location_lat: number;
  location_lng: number;
  status: string;
  notes: string;
  assigned_to: string;
  area: string;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
  assignee?: User;
  deleter?: User;
}

export interface ProspectHistory {
  id: string;
  prospect_id: string;
  old_status: string;
  new_status: string;
  changed_by: string;
  changed_at: string;
  changer?: User;
}

export interface TowerSite {
  id: string;
  name: string;
  site_type: "village" | "school" | "corporate" | "government" | "other";
  contact_person: string;
  contact_phone: string;
  location_lat: number;
  location_lng: number;
  status: TowerSiteStatus;
  notes: string;
  assigned_to: string;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
  assignee?: User;
  deleter?: User;
}

export interface VisitLog {
  id: string;
  type: "prospek" | "tower";
  prospect_id?: string | null;
  tower_id?: string | null;
  visited_by: string;
  status_snapshot: string;
  notes: string;
  location_lat: number;
  location_lng: number;
  created_at: string;
  visitor?: User;
  prospect?: Prospect;
  tower?: TowerSite;
}

export const PROSPECT_STATUS_CONFIG: Record<ProspectStatus, { label: string; color: string }> = {
  belum_diproses: { label: "Belum Diproses", color: "#6B7280" },
  sudah_followup: { label: "Sudah di Followup", color: "#3B82F6" },
  acc: { label: "Acc", color: "#10B981" },
  tidak: { label: "Tidak", color: "#EF4444" },
};

/** Fallback list used before the prospect_statuses migration runs / in demo mode */
export const DEFAULT_PROSPECT_STATUSES: ProspectStatusConfig[] = Object.entries(
  PROSPECT_STATUS_CONFIG
).map(([key, cfg], i) => ({
  key,
  label: cfg.label,
  color: cfg.color,
  sort_order: (i + 1) * 10,
  is_deletable: false,
}));

export const TOWER_SITE_STATUS_CONFIG: Record<TowerSiteStatus, { label: string; color: string }> = {
  baru_ditugaskan: { label: "Baru Ditugaskan", color: "#6B7280" },
  pending: { label: "Pending", color: "#F59E0B" },
  diproses: { label: "Diproses", color: "#3B82F6" },
  acc: { label: "Acc", color: "#10B981" },
  rejected: { label: "Rejected", color: "#EF4444" },
};

export const SITE_TYPE_CONFIG: Record<string, { label: string; icon: string }> = {
  village: { label: "Kampung", icon: "🏘️" },
  school: { label: "Sekolah", icon: "🏫" },
  corporate: { label: "Perusahaan", icon: "🏢" },
  government: { label: "Pemerintah", icon: "🏛️" },
  other: { label: "Lainnya", icon: "📍" },
};
