-- The old PMS tables, replaced by system_settings (see SystemSetting in
-- schema.prisma). Dropped by name before `prisma db push` so the deploy does
-- not stop on a leftover settings row. Safe to run again: IF EXISTS.
DROP TABLE IF EXISTS "pms_hr_followups";
DROP TABLE IF EXISTS "pms_reminders";
DROP TABLE IF EXISTS "pms_assessments";
DROP TABLE IF EXISTS "pms_settings";
