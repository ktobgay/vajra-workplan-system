// PIU (Project Implementation Unit) role tags for Users — drives Section B
// "PIU Expenditure" on the Daily Work Report. Technicians and
// Drivers/Operators tracked as site labor use Worker.dailyWage instead (see
// buildDailyWorkReportHtml's Technicians row), so they aren't a User tag.
export const PIU_ROLE_OPTIONS: { value: string; label: string }[] = [
  { value: 'DIRECTOR', label: 'Director' },
  { value: 'ENGINEER', label: 'Engineer' },
  { value: 'ADMIN_FINANCE_CSS_STORE', label: 'Admin/Finance CSS & Store' },
  { value: 'DRIVER_OPERATOR', label: 'Driver/Operator' },
];

export function piuRoleLabel(role: string | null | undefined): string {
  return PIU_ROLE_OPTIONS.find((o) => o.value === role)?.label || '—';
}
