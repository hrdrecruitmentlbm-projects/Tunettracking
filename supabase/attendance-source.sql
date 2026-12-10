-- =====================================================
-- TuTrack: Attendance Source (Aplikasi Android vs Web)
-- Run this in the Supabase SQL Editor (aman dijalankan ulang)
-- =====================================================

alter table public.attendance
  add column if not exists source text
  check (source in ('apk', 'web'));
