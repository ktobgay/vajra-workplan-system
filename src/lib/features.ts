/**
 * Everything Access Control can switch per user. Safe to import in the
 * browser (no database here).
 *
 * Each user gets one of three settings per feature:
 *   no setting -> the normal rule below (role and unit-head rules)
 *   Allow      -> has it, whatever the normal rule says
 *   Block      -> doesn't have it, whatever the normal rule says
 *
 * Unit-head rules inside a page (e.g. a head filling their own unit's rows)
 * are not switched here; Block on the page removes the whole page.
 */

export type FeatureKind = 'page' | 'action';

export type Feature = {
  key: string;
  kind: FeatureKind;
  group: string;
  label: string;
  /** Who has it when there is no Allow/Block. */
  normally: string;
  /** What Allow gives, when that needs saying. */
  allowGives?: string;
  /** Pages and APIs a Block shuts (prefix match). */
  paths?: string[];
  apiPaths?: string[];
  /** Only on this site; left out of Access Control on the others. */
  site?: string;
};

export const FEATURES: Feature[] = [
  // ---- Daily work ----
  { key: 'workPlan', kind: 'page', group: 'Daily work', label: 'Work Plan', normally: 'Everyone can open it. New plans: Admin, Director, Project Engineer and Project Coordinator heads.', allowGives: 'Can also start and copy work plans.', paths: ['/work-plans'], apiPaths: ['/api/work-plans', '/api/org/can-open-work-plan'] },
  { key: 'weeklyPlan', kind: 'page', group: 'Daily work', label: 'Weekly Plan', normally: 'Everyone (heads see the items given to their sections).', paths: ['/weekly-plans'], apiPaths: ['/api/weekly-plans'] },
  { key: 'workDistribution', kind: 'page', group: 'Daily work', label: 'Work Distribution', normally: 'Everyone (each head sees their own units).', paths: ['/work-distributions'], apiPaths: ['/api/work-distributions'] },
  { key: 'workReport', kind: 'page', group: 'Daily work', label: 'Work Report', normally: 'Everyone.', paths: ['/work-report'] },
  { key: 'dailyAttendance', kind: 'page', group: 'Daily work', label: 'Daily Attendance and Leave', normally: 'Everyone.', paths: ['/daily-attendance'], apiPaths: ['/api/daily-attendance'] },
  { key: 'manpowerRequisitions', kind: 'page', group: 'Daily work', label: 'Manpower Requisitions', normally: 'Everyone (heads act on their own units).', paths: ['/manpower-requisitions'], apiPaths: ['/api/manpower-requisitions'] },
  { key: 'reservations', kind: 'page', group: 'Daily work', label: 'Worker Reservations', normally: 'Everyone (heads reserve for their own units).', paths: ['/reservations'], apiPaths: ['/api/reservations'] },
  { key: 'materialRequests', kind: 'page', group: 'Daily work', label: 'Material Requests', normally: 'Everyone (heads ask for their own units).', paths: ['/material-requests'], apiPaths: ['/api/material-requests'] },

  { key: 'workDone', kind: 'page', group: 'Daily work', label: 'Work Done (BOQ and measurements)', normally: 'Admin, Director, the project heads and every unit or section head.', allowGives: 'Can see every project’s BOQ, abstract, rate analysis and measurements.', paths: ['/work-done'], apiPaths: ['/api/work-done'], site: 'vcsc2' },

  // ---- Operations ----
  { key: 'store', kind: 'page', group: 'Operations', label: 'Store & Procurement', normally: 'Director and the Store & Procurement head.', paths: ['/tool-checkouts'], apiPaths: ['/api/tool-checkouts', '/api/store', '/api/org/can-access-tool-checkouts'] },
  { key: 'safetyStore', kind: 'page', group: 'Operations', label: 'Safety Store (PPE)', normally: 'Admin, Director and the Construction & Safety Supervision head.', allowGives: 'Can add items, receive and issue PPE, and see what each person was issued.', paths: ['/safety-store'], apiPaths: ['/api/safety-store'], site: 'vcsc2' },
  { key: 'vehicleEngagement', kind: 'page', group: 'Operations', label: 'Vehicle Engagement', normally: 'Director and the Mechanical head.', paths: ['/vehicle-engagement'], apiPaths: ['/api/vehicle-engagement', '/api/maintenance', '/api/org/can-access-vehicle-engagement'] },
  { key: 'dashboard', kind: 'page', group: 'Operations', label: 'Dashboard and Expense & Income', normally: 'Admin and Director (whole company); unit heads (their own units).', allowGives: 'Sees the whole company.', paths: ['/dashboard', '/expense-statement'], apiPaths: ['/api/reports/weekly-expense', '/api/reports/expense-statement'] },
  { key: 'musterRoll', kind: 'page', group: 'Operations', label: 'Muster Roll', normally: 'Admin, Director, HR & Admin head and Project Engineer head.', allowGives: 'Can view muster rolls (signing still follows the heads).', paths: ['/muster-roll'], apiPaths: ['/api/muster-rolls'] },
  { key: 'pms', kind: 'page', group: 'Operations', label: 'PMS (performance assessments)', normally: 'Admin, Director, the HR follow-up users and the assessors named in PMS settings.', allowGives: 'Can open PMS. Assessors mark only the people of the units (or the people) assigned to them.', paths: ['/pms'], apiPaths: ['/api/pms'] },

  // ---- Admin pages ----
  { key: 'masterData', kind: 'page', group: 'Admin pages', label: 'Master Data', normally: 'Admin and Director; Store & Procurement and Mechanical heads (their own lists), and on VCSC-2 the Construction & Safety Supervision head (Safety Store).', allowGives: 'Can open it and see the lists.', paths: ['/master-data'] },
  { key: 'orgChart', kind: 'page', group: 'Admin pages', label: 'Org Chart & Heads', normally: 'Admin (in the menu).', allowGives: 'Can open it. Changing heads is a separate switch below.', paths: ['/org'] },
  { key: 'users', kind: 'page', group: 'Admin pages', label: 'Users', normally: 'Admin.', allowGives: 'Can add, edit and deactivate logins, but not Admin accounts and not give anyone the Admin role.', paths: ['/users'], apiPaths: ['/api/piu-roles'] },
  { key: 'attendanceLog', kind: 'page', group: 'Admin pages', label: 'Attendance (sign-in log)', normally: 'Admin.', paths: ['/attendance'], apiPaths: ['/api/attendance'] },
  { key: 'branding', kind: 'page', group: 'Admin pages', label: 'Branding', normally: 'Admin.', paths: ['/settings/branding'] },
  { key: 'accountsImprest', kind: 'page', group: 'Admin pages', label: 'Accounts & Imprest', normally: 'Admin.', allowGives: 'Can see and change the imprest statement, its bills and the requisition forms.', paths: ['/accounts-imprest'], apiPaths: ['/api/accounts'] },

  // ---- Actions ----
  { key: 'workPlanManage', kind: 'action', group: 'Work Plan and Distribution', label: 'Run work plans for the whole company', normally: 'Admin and Director.', allowGives: 'Meeting info, attendees, SODs, Drivers & Operators, all units\' entries, publish, reopen and delete.' },
  { key: 'weeklyPlanManage', kind: 'action', group: 'Work Plan and Distribution', label: 'Make weekly plans (Project Coordinator)', normally: 'Admin, Director, Project Engineer and Project Coordinator heads.', allowGives: 'Start weekly plans, edit every item, send them to the sections and delete them.' },
  { key: 'workDistributionManage', kind: 'action', group: 'Work Plan and Distribution', label: 'Run work distributions for the whole company', normally: 'Admin and Director.', allowGives: 'Start new ones, edit details, see all units, publish, reopen and delete.' },
  { key: 'inventoryExpense', kind: 'action', group: 'Work Plan and Distribution', label: 'Enter Inventory Expense (Work Report Section D)', normally: 'Admin.' },
  { key: 'attendanceCards', kind: 'action', group: 'Attendance and leave', label: 'QR codes and ID cards', normally: 'Admin and Director.', allowGives: 'Download QR codes, print ID cards and edit card details (blood group, emergency contact).' },
  { key: 'leaveFinal', kind: 'action', group: 'Attendance and leave', label: 'Final leave approval (GM/HRAD)', normally: 'Admin and Director.', allowGives: 'Sees every leave application and gives final approval.' },
  { key: 'leaveViewAll', kind: 'action', group: 'Attendance and leave', label: 'See all leave applications and balances', normally: 'Admin and Director (anyone with final leave approval).', allowGives: 'Sees every leave application and everyone\'s leave balance, without approving.' },
  { key: 'joiningDates', kind: 'action', group: 'Attendance and leave', label: 'Edit joining dates', normally: 'Admin, Director and unit heads.', allowGives: 'Sets joining dates, which decide observation, probation and paid leave.' },
  { key: 'masterWorkers', kind: 'action', group: 'Master Data', label: 'Add and edit workers, management staff and manpower types', normally: 'Admin and Director.' },
  { key: 'masterDrivers', kind: 'action', group: 'Master Data', label: 'Add and edit drivers and vehicles', normally: 'Admin, Director and the Mechanical head.' },
  { key: 'masterTools', kind: 'action', group: 'Master Data', label: 'Add and edit store tools and equipment', normally: 'The Store & Procurement head only.' },
  { key: 'masterProjects', kind: 'action', group: 'Master Data', label: 'Add and edit projects and topics', normally: 'Admin and the Project Coordinator, Project Engineer and HR & Admin heads.' },
  { key: 'boqManage', kind: 'action', group: 'Master Data', label: 'Add and edit the BOQ and Rate Analysis', normally: 'Admin, Director and the Project Coordinator, Project Engineer and HR & Admin heads.', allowGives: 'Can also check anyone’s measurements.', site: 'vcsc2' },
  { key: 'employeeSync', kind: 'action', group: 'Master Data', label: 'Employee Sheet sync (VCSC-2)', normally: 'Admin and Director.' },
  { key: 'personalDetails', kind: 'action', group: 'Master Data', label: 'See phone numbers and blood groups', normally: 'Admin and Director.' },
  { key: 'orgEdit', kind: 'action', group: 'Org chart', label: 'Change unit heads and SOD groups', normally: 'Admin and Director.' },
  { key: 'pmsManage', kind: 'action', group: 'PMS', label: 'Run PMS for the whole company', normally: 'Admin and Director.', allowGives: 'PMS Config & Matrix: criteria, assessors and HR follow-up users; mark anyone, see and delete every mark, send people to HR, remind assessors and export.' },
  { key: 'pmsHr', kind: 'action', group: 'PMS', label: 'HR follow-up of PMS results', normally: 'Admin, Director and the HR follow-up users named in PMS settings.', allowGives: 'Sees the people sent to HR and records decisions, training, counselling and weekly progress.' },
];

export const FEATURE_KEYS = FEATURES.map((f) => f.key);
export type FeatureKey = (typeof FEATURES)[number]['key'];
export const featureByKey = new Map(FEATURES.map((f) => [f.key, f]));

/** Allow/Block settings for one user: feature key -> true (Allow) / false (Block). */
export type AccessMap = Record<string, boolean>;

const startsWithPath = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + '/') || path.startsWith(prefix + '?');

/** The Blocked feature that shuts this page or API path, if any. */
export function blockedBy(path: string, access: AccessMap | undefined): Feature | null {
  if (!access) return null;
  for (const f of FEATURES) {
    if (access[f.key] !== false) continue;
    const list = path.startsWith('/api/') ? f.apiPaths : f.paths;
    if (list?.some((p) => startsWithPath(path, p))) return f;
  }
  return null;
}

/** The user's setting if Admin set one, otherwise the normal rule. */
export function decide(access: AccessMap | undefined, key: FeatureKey, normally: boolean): boolean {
  const v = access?.[key];
  return typeof v === 'boolean' ? v : normally;
}
