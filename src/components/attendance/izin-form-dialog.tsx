"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { COPY } from "@/lib/copy";
import { isNativeApp } from "@/lib/native";
import { RosterEntry } from "@/lib/attendance-matrix";
import { Attendance, ROLE_LABELS } from "@/types";
import { FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";

interface IzinFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "self" | "leader";
  roster?: RosterEntry[];
  defaultUserId?: string;
  defaultDate?: string;
  onSuccess: (record: Attendance) => void;
}

const REASON_CHIPS = [
  "Sakit",
  "Urusan keluarga",
  "Keperluan pribadi",
  "Kendala perjalanan",
];

function getTodayJakartaStr(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" });
}

export function IzinFormDialog({
  open,
  onOpenChange,
  mode,
  roster = [],
  defaultUserId,
  defaultDate,
  onSuccess,
}: IzinFormDialogProps) {
  const formKey = `${open ? "open" : "closed"}-${mode}-${defaultUserId ?? ""}-${defaultDate ?? ""}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-tunet-surface border-tunet-border sm:max-w-md">
        {open && (
          <IzinFormInner
            key={formKey}
            mode={mode}
            roster={roster}
            defaultUserId={defaultUserId}
            defaultDate={defaultDate}
            onOpenChange={onOpenChange}
            onSuccess={onSuccess}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function IzinFormInner({
  mode,
  roster,
  defaultUserId,
  defaultDate,
  onOpenChange,
  onSuccess,
}: Omit<IzinFormDialogProps, "open"> & { roster: RosterEntry[] }) {
  const todayStr = getTodayJakartaStr();
  const [selectedUserId, setSelectedUserId] = useState<string>(
    defaultUserId || roster[0]?.id || ""
  );
  const [selectedDate, setSelectedDate] = useState<string>(defaultDate || todayStr);
  const [reason, setReason] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);

  const handleChipClick = (chip: string) => {
    setReason((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return `${chip}: `;
      if (trimmed.toLowerCase().startsWith(chip.toLowerCase())) return prev;
      return `${chip} — ${trimmed}`;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      toast.error(COPY.attendance.izinReasonRequired);
      return;
    }
    if (mode === "leader" && !selectedUserId) {
      toast.error("Pilih karyawan terlebih dahulu");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "izin",
          notes: cleanReason,
          target_user_id: mode === "leader" ? selectedUserId : undefined,
          attendance_date: mode === "leader" ? selectedDate : undefined,
          source: isNativeApp() ? "apk" : "web",
        }),
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || COPY.attendance.failedRecord);
        return;
      }

      const record = body as Attendance;
      toast.success(COPY.attendance.izinRecorded);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("tutrack-attendance-updated"));
      }
      onOpenChange(false);
      onSuccess(record);
    } catch (err) {
      console.error("Failed to record izin:", err);
      toast.error(COPY.attendance.failedRecord);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-tunet-text">
          <FileText className="h-4 w-4 text-status-assigned" />
          {COPY.attendance.izinDialogTitle}
        </DialogTitle>
        <DialogDescription className="text-tunet-text-muted">
          {mode === "leader"
            ? COPY.attendance.izinDialogLeaderSubtitle
            : COPY.attendance.izinDialogEmployeeSubtitle}
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={handleSubmit} className="space-y-4">
        {mode === "leader" && (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="izin-employee" className="text-xs text-tunet-text-muted">
                {COPY.attendance.izinEmployeeLabel} *
              </Label>
              <Select
                value={selectedUserId}
                onValueChange={(val) => {
                  if (val) setSelectedUserId(val);
                }}
              >
                <SelectTrigger
                  id="izin-employee"
                  className="bg-tunet-bg border-tunet-border text-tunet-text"
                >
                  <SelectValue placeholder="Pilih karyawan..." />
                </SelectTrigger>
                <SelectContent className="bg-tunet-surface border-tunet-border max-h-64">
                  {roster.map((emp) => (
                    <SelectItem
                      key={emp.id}
                      value={emp.id}
                      className="text-tunet-text"
                    >
                      {emp.name} ({ROLE_LABELS[emp.role]})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="izin-date" className="text-xs text-tunet-text-muted">
                {COPY.attendance.izinDateLabel} *
              </Label>
              <Input
                id="izin-date"
                type="date"
                value={selectedDate}
                max={todayStr}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-tunet-bg border-tunet-border text-tunet-text font-mono-data"
                required
              />
            </div>
          </>
        )}

        <div className="space-y-2">
          <Label htmlFor="izin-reason" className="text-xs text-tunet-text-muted">
            {COPY.attendance.izinReasonLabel} *
          </Label>
          <div className="flex flex-wrap gap-1.5">
            {REASON_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => handleChipClick(chip)}
                className="rounded-full border border-tunet-border bg-tunet-bg px-2.5 py-1 text-[11px] text-tunet-text-muted transition-colors hover:border-status-assigned/60 hover:text-status-assigned"
              >
                {chip}
              </button>
            ))}
          </div>
          <Textarea
            id="izin-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={COPY.attendance.izinReasonPlaceholder}
            rows={3}
            maxLength={500}
            className="bg-tunet-bg border-tunet-border text-tunet-text placeholder:text-tunet-text-muted/60"
            required
          />
          <p className="text-right text-[11px] text-tunet-text-muted">
            {reason.trim().length}/500
          </p>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
            className="border-tunet-border text-tunet-text"
          >
            Batal
          </Button>
          <Button
            type="submit"
            disabled={submitting || reason.trim().length < 3}
            className="bg-status-assigned hover:bg-status-assigned/90 text-white"
          >
            {submitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {COPY.attendance.izinSubmitting}
              </>
            ) : (
              COPY.attendance.izinSubmit
            )}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
