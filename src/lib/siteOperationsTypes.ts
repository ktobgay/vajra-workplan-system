// Site Operations — what the server sends to the page (safe in the browser).

/** Site Operations is a VCSC-2 page; VCSC-1 keeps its own menus. */
export const SITE_OPERATIONS_SITE = 'vcsc2';

export type TaskWhen = 'LATE' | 'TODAY' | 'WEEK';

export type SubTask = {
  id: string;
  title: string;
  meta: string;
  /** status: send a weekly status here; remind: ask the head to act; link: open the page; none: nothing to press. */
  act: 'status' | 'remind' | 'link' | 'none';
  itemPath?: string; // status: the weekly item's API address
  status?: string; // status: what was last sent, '' if nothing
  key?: string; // remind
  remindedAt?: string | null;
  who?: string; // remind: the head(s) it goes to
  href?: string;
  button?: string;
};

export type TaskAction = {
  label: string;
  done: string;
  negative?: boolean;
  run: { kind: 'leave'; id: string; step: 'supervisor' | 'final'; ok: boolean } | { kind: 'reservation'; ids: string[]; ok: boolean };
};

export type Task = {
  id: string;
  kind: 'Weekly' | 'Work Plan' | 'Distribution' | 'Leave' | 'Workers' | 'Materials' | 'Store' | 'Muster Roll' | 'PMS';
  when: TaskWhen;
  title: string;
  late?: string; // red words before the meta line
  meta: string;
  reminder?: { by: string; at: string };
  href?: string;
  button: string;
  subs?: SubTask[];
  details?: [string, string][];
  actions?: TaskAction[];
};

export type DayStep = { label: string; note: string; state: 'ok' | 'warn' | 'late' | 'wait'; href: string };

export type SiteOperations = {
  canView: true;
  /** Heads (PE, PC, sections, units) start their day here after signing in. */
  isHead: boolean;
  planner: boolean;
  heads: string[];
  day: DayStep[];
  tasks: Task[];
  week: { label: string; counts: Record<string, number> };
  waiting: { title: string; meta: string; href: string }[];
  quick: { label: string; href: string }[];
};
