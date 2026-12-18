-- =====================================================
-- TuTrack: Attendance Izin (Excused Absence with Reason)
-- Run this in Supabase SQL Editor. Idempotent & safe to re-run.
-- =====================================================

-- A) Drop existing CHECK constraint(s) on public.attendance.type
do $$
declare
  v_constraint text;
begin
  for v_constraint in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'attendance'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%type%'
      and pg_get_constraintdef(c.oid) ilike '%berangkat%'
  loop
    execute format('alter table public.attendance drop constraint %I', v_constraint);
  end loop;
end $$;

-- B) Allow 'berangkat', 'pulang', and 'izin'
alter table public.attendance
  add constraint attendance_type_check
  check (type in ('berangkat', 'pulang', 'izin'));

-- C) Track leader/admin ID when Izin is recorded on behalf of an employee
--    (Stored without FK so existing user:users(...) embeds stay unambiguous)
alter table public.attendance
  add column if not exists recorded_by uuid;

-- D) Ensure service_role privileges include update/delete for cancelling mistaken izin
grant select, insert, update, delete on public.attendance to service_role;
