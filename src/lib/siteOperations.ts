// Site Operations (VCSC-2): everything one head has to act on, from every page, in one list.
// It only reads. Each action goes through that page's own API, which checks it again.
import { prisma } from '@/lib/prisma';
import { accessMapFor, can, isAdminOrDirectorRole } from '@/lib/access';
import { blockedBy } from '@/lib/features';
import { canManageWeeklyPlans, hasOwnWeeklyPlan } from '@/lib/weeklyPlan';
import { canOpenWorkPlan, isStoreProcurementHeadStrict } from '@/lib/org';
import { ownerNodesByDesignation } from '@/lib/workerOwnership';
import { allocateRequisitionFulfilment } from '@/lib/requisitionFulfilment';
import { DRIVER_OWNER_UNIT_NAME } from '@/lib/driverVehicle';
import { isOnLongLeave } from '@/lib/longLeave';
import { leaveBalanceFor } from '@/lib/leave';
import { leaveTypeLabel, workerLeaveUsed } from '@/lib/leavePolicy';
import { mrCategoryTitle, musterRollAccess } from '@/lib/musterRoll';
import { getPmsActor, loadAssessmentList, loadSubjects } from '@/lib/pmsServer';
import { getDefaultAssessmentPeriod, getDefaultDueDateForPeriod, isPeriodOpenForAssessor } from '@/lib/pms';
import { canUseSafetyStore, notSafetyItems, safetyAlerts } from '@/lib/safetyStore';
import { getClaimedQuantities } from '@/lib/toolStock';
import { stockLevel } from '@/lib/storeStock';
import { weeklyStatusLabel } from '@/lib/weeklyPlanShared';
import type { DayStep, SiteOperations, SubTask, Task } from '@/lib/siteOperationsTypes';

const DAY = 86_400_000;
const add = (d: Date, days: number) => new Date(d.getTime() + days * DAY);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const fmt = (d: Date) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
const short = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
const monthName = (ym: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`));
const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const uniq = <T,>(xs: T[]) => [...new Set(xs)];
const DONE = ['COMPLETED', 'CANCELLED'];
const AT_WORK = ['PRESENT', 'LATE_PRESENT', 'HALF_DAY'];

type Me = { id: string; role: string };
/** Who a reminder with this key goes to. Stays on the server. */
export type Recipients = Map<string, { userIds: string[]; names: string }>;

export async function siteOperations(me: Me, today: Date): Promise<{ data: SiteOperations; recipients: Recipients } | null> {
  const nodes = await prisma.orgNode.findMany({
    orderBy: { order: 'asc' },
    select: { id: true, name: true, type: true, parentId: true, heads: { select: { userId: true, user: { select: { name: true, active: true } } } } },
  });
  const byId = new Map(nodes.map((x) => [x.id, x]));
  const headed = nodes.filter((x) => x.heads.some((h) => h.userId === me.id));
  const boss = isAdminOrDirectorRole(me.role);
  if (headed.length === 0 && !boss) return null;

  /** The unit's heads, or those of the nearest unit above that has any (same rule as src/lib/org.ts). */
  const headsOf = (id: string | null | undefined) => {
    for (let x = id ? byId.get(id) : undefined; x; x = x.parentId ? byId.get(x.parentId) : undefined) if (x.heads.length > 0) return x.heads;
    return [];
  };
  const mine = new Set(nodes.filter((x) => headsOf(x.id).some((h) => h.userId === me.id)).map((x) => x.id));
  const isMine = (...ids: (string | null | undefined)[]) => ids.some((id) => !!id && mine.has(id));
  const nameOf = (id: string | null | undefined) => (id && byId.get(id)?.name) || 'Unit';
  const recipients: Recipients = new Map();
  /** A row that asks other units' heads to act. */
  const remind = (key: string, nodeIds: (string | null)[]): Pick<SubTask, 'act' | 'key' | 'who'> => {
    const heads = nodeIds.flatMap(headsOf).filter((h) => h.user.active && h.userId !== me.id);
    if (heads.length === 0) return { act: 'none', who: '' };
    const names = uniq(heads.map((h) => h.user.name)).join(', ');
    recipients.set(key, { userIds: uniq(heads.map((h) => h.userId)), names });
    return { act: 'remind', key, who: names };
  };

  const access = await accessMapFor(me.id);
  const shut = (path: string) => !!blockedBy(path, access);
  const user = { id: me.id, systemRole: me.role };
  const tomorrow = add(today, 1);
  const dayWord = (d: Date) => (iso(d) === iso(today) ? 'today' : iso(d) === iso(tomorrow) ? 'tomorrow' : fmt(d));
  const [opensPlans, plansWeeks, trades] = await Promise.all([canOpenWorkPlan(user), canManageWeeklyPlans(user), ownerNodesByDesignation()]);
  const planner = opensPlans || plansWeeks;
  const tasks: Task[] = [];
  const waiting: SiteOperations['waiting'] = [];
  // Reminder keys each of my tasks answers, so a reminder shows on the right one.
  const answers = new Map<string, string[]>();

  // --- Weekly Plan -----------------------------------------------------------
  const week: SiteOperations['week'] = { label: planner ? 'Weekly plan, all sections' : 'Weekly plan, your work', counts: {} };
  async function weekly() {
    if (shut('/weekly-plans')) return;
    const mySections = headed.filter((x) => hasOwnWeeklyPlan(x.type)).map((x) => x.id);
    const [all, drafts, nextPlan] = await Promise.all([
      prisma.weeklyPlanItem.findMany({
        where: { weeklyPlan: { status: 'PUBLISHED' } },
        orderBy: [{ weeklyPlan: { weekStart: 'desc' } }, { order: 'asc' }],
        select: {
          id: true, code: true, description: true, sectionId: true, cellId: true, startDate: true, endDate: true, status: true, statusSetAt: true,
          weeklyPlan: { select: { id: true, weekStart: true, weekEnd: true, ownerNodeId: true } },
        },
      }),
      prisma.weeklyPlan.findMany({
        where: { status: 'DRAFT', weekEnd: { gte: today }, items: { some: {} }, OR: [{ ownerNodeId: { in: mySections } }, ...(plansWeeks ? [{ ownerNodeId: null }] : [])] },
        orderBy: { weekStart: 'asc' },
        select: { id: true, weekStart: true, ownerNodeId: true, _count: { select: { items: true } } },
      }),
      plansWeeks ? prisma.weeklyPlan.count({ where: { ownerNodeId: null, weekEnd: { gte: add(today, 7) } } }) : 1,
    ]);

    // Unfinished work copied into a later week counts once, as its latest copy.
    const seen = new Set<string>();
    const items = all.filter((i) => {
      if (!plansWeeks && !isMine(i.sectionId, i.cellId) && !mySections.includes(i.weeklyPlan.ownerNodeId ?? '')) return false;
      const key = JSON.stringify([i.weeklyPlan.ownerNodeId, i.code, i.description]);
      return seen.has(key) ? false : !!seen.add(key);
    });
    const isNow = (p: { weekStart: Date; weekEnd: Date }) => p.weekStart <= today && p.weekEnd >= today;
    for (const i of items) if (isNow(i.weeklyPlan)) week.counts[i.status] = (week.counts[i.status] ?? 0) + 1;

    type Item = (typeof items)[number];
    const due = (i: Item) => i.endDate ?? i.weeklyPlan.weekEnd;
    const where = (i: Item) => (i.cellId ? nameOf(i.cellId) : i.sectionId ? nameOf(i.sectionId) : 'No section yet');
    const page = (i: Item) => `/weekly-plans?date=${iso(i.weeklyPlan.weekStart)}`;
    // The PC / PE side leaves an item to its unit's own head (and can remind them). A section head may answer for the section's units.
    // A unit's own plan is only that unit's to answer for.
    const mustAnswer = (i: Item) => (plansWeeks || (i.cellId && i.cellId === i.weeklyPlan.ownerNodeId) ? isMine(i.cellId ?? i.sectionId) : isMine(i.sectionId, i.cellId));
    const statusRow = (i: Item, meta: string): SubTask => ({
      id: i.id, title: i.description, meta, act: 'status', itemPath: `/api/weekly-plans/${i.weeklyPlan.id}/items/${i.id}`, status: i.statusSetAt ? i.status : '',
    });
    const noStatusKey = (i: Item) => `nostatus:${i.weeklyPlan.id}:${i.sectionId ?? i.cellId}`;
    const open = items.filter((i) => !DONE.includes(i.status));

    // Past the end date. A status sent since then holds for 3 days before it is asked for again.
    const overdue = open.filter((i) => due(i) < today).sort((a, b) => due(a).getTime() - due(b).getTime());
    const told = (i: Item) => !!i.statusSetAt && i.statusSetAt >= add(due(i), 1) && i.statusSetAt >= add(today, -3);
    const lateRows = overdue.flatMap<SubTask>((i) => {
      const ended = `${where(i)}, ended ${short(due(i))}`;
      if (mustAnswer(i)) return told(i) && !plansWeeks ? [] : told(i) ? [{ id: i.id, title: i.description, meta: `${ended}. ${weeklyStatusLabel(i.status)}`, act: 'link', href: page(i), button: 'Open plan' }] : [statusRow(i, ended)];
      if (!plansWeeks) return [];
      if (told(i) || !i.sectionId) return [{ id: i.id, title: i.description, meta: told(i) ? `${ended}. ${weeklyStatusLabel(i.status)}, sent ${short(i.statusSetAt!)}` : ended, act: 'link', href: page(i), button: 'Open plan' }];
      return [{ id: i.id, title: i.description, meta: ended, ...remind(`item:${i.id}`, [i.cellId ?? i.sectionId]) }];
    });
    if (lateRows.length > 0) {
      const oldest = Math.round((today.getTime() - due(overdue.find((i) => i.id === lateRows[0].id)!).getTime()) / DAY);
      const asking = lateRows.some((r) => r.act === 'status');
      tasks.push({
        id: 'weekly-late', kind: 'Weekly', when: 'LATE', title: `${n(lateRows.length, 'weekly item is', 'weekly items are')} past the end date`,
        late: `Up to ${n(oldest, 'day')} late.`, meta: asking ? 'Send where each one stands' : 'Remind the section or change the date', button: asking ? 'Send status' : 'See items', subs: lateRows,
      });
      answers.set('weekly-late', overdue.filter(mustAnswer).map((i) => `item:${i.id}`));
    }

    const live = open.filter((i) => due(i) >= today);
    // A section's items that still need one of its units.
    const toPlace = live.filter((i) => i.sectionId && isMine(i.sectionId) && !i.cellId && nodes.some((x) => x.parentId === i.sectionId));
    if (toPlace.length > 0) {
      const from = uniq(toPlace.map((i) => (i.weeklyPlan.ownerNodeId ? nameOf(i.weeklyPlan.ownerNodeId) : 'Project Coordinator')));
      tasks.push({
        id: 'weekly-place', kind: 'Weekly', when: 'WEEK', title: `${n(toPlace.length, 'weekly item needs', 'weekly items need')} a unit`,
        meta: `From ${from.join(', ')}. Choose the unit and number of workers`, href: page(toPlace[toPlace.length - 1]), button: 'Plan items',
      });
      answers.set('weekly-place', toPlace.map(noStatusKey));
    }
    const started = live.filter((i) => !i.statusSetAt && (i.startDate ?? i.weeklyPlan.weekStart) <= today);
    const toTell = started.filter((i) => mustAnswer(i) && !toPlace.includes(i));
    if (toTell.length > 0) {
      tasks.push({
        id: 'weekly-status', kind: 'Weekly', when: 'WEEK', title: `${n(toTell.length, 'weekly item needs', 'weekly items need')} a status`,
        meta: 'Started, but no status sent yet', button: 'Send status', subs: toTell.map((i) => statusRow(i, `${where(i)}, ends ${short(due(i))}`)),
      });
      answers.set('weekly-status', toTell.map(noStatusKey));
    }
    if (plansWeeks) {
      const silent = new Map<string, Item[]>();
      for (const i of started) if ((i.sectionId ?? i.cellId) && !mustAnswer(i)) silent.set(noStatusKey(i), [...(silent.get(noStatusKey(i)) ?? []), i]);
      if (silent.size > 0) {
        const count = [...silent.values()].reduce((t, l) => t + l.length, 0);
        tasks.push({
          id: 'weekly-silent', kind: 'Weekly', when: 'WEEK', title: `${n(count, 'item has', 'items have')} no status from the section`,
          meta: uniq([...silent.values()].map((l) => nameOf(l[0].sectionId ?? l[0].cellId))).join(', '), button: 'See sections',
          subs: [...silent].map(([key, l]) => ({ id: key, title: nameOf(l[0].sectionId ?? l[0].cellId), meta: `${n(l.length, 'item')} from ${l[0].weeklyPlan.ownerNodeId ? (l[0].weeklyPlan.ownerNodeId === (l[0].sectionId ?? l[0].cellId) ? 'their own plan' : nameOf(l[0].weeklyPlan.ownerNodeId)) : 'the main plan'}, week of ${short(l[0].weeklyPlan.weekStart)}`, ...remind(key, l.map((i) => i.cellId ?? i.sectionId)) })),
        });
      }
    }

    for (const p of drafts) {
      const now = p.weekStart <= today;
      tasks.push({
        id: `weekly-draft-${p.id}`, kind: 'Weekly', when: now ? 'TODAY' : 'WEEK', title: `${now ? 'This week’s' : 'The coming week’s'} plan has not been sent`,
        meta: `${p.ownerNodeId ? `${nameOf(p.ownerNodeId)}, week` : 'Week'} of ${short(p.weekStart)}, ${n(p._count.items, 'item')} in draft`, href: `/weekly-plans?date=${iso(p.weekStart)}`, button: 'Open plan',
      });
    }
    const dow = today.getUTCDay(); // 0 = Sunday
    if (plansWeeks && nextPlan === 0 && (dow === 0 || dow >= 4)) {
      const monday = add(today, dow === 0 ? 1 : 8 - dow);
      tasks.push({ id: 'weekly-next', kind: 'Weekly', when: 'WEEK', title: 'Next week has no plan yet', meta: `Week of ${short(monday)}`, href: `/weekly-plans?date=${iso(monday)}`, button: 'Make plan' });
    }
  }

  // --- Today: Work Plan, Work Distribution, Attendance ------------------------
  const day: DayStep[] = [];
  async function daily() {
    const [plans, dists, rows, workers, drivers, managers] = await Promise.all([
      prisma.workPlan.findMany({
        where: { meetingDate: { gte: today, lt: add(today, 2) } },
        orderBy: { createdAt: 'asc' },
        select: { id: true, meetingDate: true, status: true, sods: { select: { userId: true } }, entries: { where: { section: 'WORK_DISTRIBUTION' }, select: { orgNodeId: true } } },
      }),
      prisma.workDistribution.findMany({
        where: { distributionDate: { gte: today, lt: tomorrow } },
        select: {
          id: true, status: true,
          workers: { select: { workerId: true } },
          workPlan: {
            select: {
              entries: {
                where: { section: 'WORK_DISTRIBUTION', orgNodeId: { not: null } },
                select: { orgNodeId: true, manpowerLines: true, workDistributionGroup: { select: { workers: { where: { onLeave: false }, select: { id: true } }, drivers: { select: { id: true } } } } },
              },
            },
          },
        },
      }),
      prisma.dailyAttendance.findMany({ where: { date: today }, select: { status: true, workerId: true, driverVehicleId: true, userId: true } }),
      prisma.worker.findMany({ where: { active: true }, select: { id: true, name: true, designation: true, orgNodeId: true, onLongLeave: true, longLeaveFrom: true, longLeaveTo: true }, orderBy: [{ order: 'asc' }, { name: 'asc' }] }),
      prisma.driverVehicle.findMany({ where: { active: true }, select: { id: true } }),
      prisma.user.findMany({ where: { active: true, isManagement: true }, select: { id: true } }),
    ]);

    // Work Plan
    const todays = plans.filter((p) => iso(p.meetingDate) === iso(today));
    const next = plans.filter((p) => iso(p.meetingDate) === iso(tomorrow));
    const myTopics = todays.reduce((t, p) => t + p.entries.filter((e) => isMine(e.orgNodeId)).length, 0);
    const draft = todays.some((p) => p.status === 'DRAFT');
    if (!shut('/work-plans')) {
      day.push({
        label: 'Work Plan', href: todays[0] ? `/work-plans/${todays[0].id}` : '/work-plans', state: todays.length === 0 ? 'wait' : draft ? 'warn' : 'ok',
        note: todays.length === 0 ? 'None for today' : `${draft ? 'Draft' : 'Published'}${planner ? '' : `, ${n(myTopics, 'topic')} yours`}`,
      });
      for (const p of plans) {
        if (p.status !== 'DRAFT' || !(opensPlans || p.sods.some((s) => s.userId === me.id))) continue;
        const now = todays.includes(p);
        tasks.push({ id: `plan-${p.id}`, kind: 'Work Plan', when: 'TODAY', title: `${now ? 'Today’s' : 'Tomorrow’s'} work plan is still a draft`, meta: `${fmt(p.meetingDate)}, ${n(p.entries.length, 'topic')} added`, href: `/work-plans/${p.id}`, button: 'Open plan' });
      }
      if (opensPlans && next.length === 0) tasks.push({ id: 'plan-next', kind: 'Work Plan', when: 'TODAY', title: 'Tomorrow has no work plan yet', meta: fmt(tomorrow), href: '/work-plans/new', button: 'New work plan' });
      const nextDraft = next.find((p) => p.status === 'DRAFT');
      if (!opensPlans && nextDraft && mine.size > 0 && !next.some((p) => p.entries.some((e) => isMine(e.orgNodeId)))) {
        const usually = await prisma.sectionEntry.count({ where: { section: 'WORK_DISTRIBUTION', orgNodeId: { in: [...mine] }, workPlan: { meetingDate: { gte: add(today, -14), lt: tomorrow } } } });
        if (usually > 0) tasks.push({ id: 'plan-mine', kind: 'Work Plan', when: 'TODAY', title: 'You have no work in tomorrow’s plan', meta: `${fmt(tomorrow)}, still open for changes`, href: `/work-plans/${nextDraft.id}`, button: 'Add work' });
      }
    }

    // Work Distribution: a unit is filled once every topic of its that needs people has someone on it.
    const units = new Map<string, { distId: string; nodeId: string; open: boolean; topics: number; empty: number }>();
    for (const d of dists)
      for (const e of d.workPlan?.entries ?? []) {
        if (!planner && !isMine(e.orgNodeId)) continue;
        const u = units.get(`${d.id}:${e.orgNodeId}`) ?? { distId: d.id, nodeId: e.orgNodeId!, open: d.status === 'DRAFT', topics: 0, empty: 0 };
        u.topics++;
        if (e.manpowerLines.length > 0 && !e.workDistributionGroup?.workers.length && !e.workDistributionGroup?.drivers.length) u.empty++;
        units.set(`${d.id}:${e.orgNodeId}`, u);
      }
    const marks = new Map(rows.map((r) => [r.workerId ?? r.driverVehicleId ?? r.userId ?? '', r.status as string]));
    const unitsOf = (w: { designation: string; orgNodeId: string | null }) => {
      const t = trades.get(w.designation) ?? [];
      return t.length > 0 ? t : w.orgNodeId ? [w.orgNodeId] : [];
    };
    const here = workers.filter((w) => !isOnLongLeave(w, today));
    const myWorkers = here.filter((w) => isMine(...unitsOf(w)));
    const openDist = dists.find((d) => d.status === 'DRAFT');
    if (!shut('/work-distributions')) {
      const empty = [...units.values()].filter((u) => u.empty > 0);
      day.push({
        label: 'Work Distribution', href: dists[0] ? `/work-distributions/${dists[0].id}` : '/work-distributions',
        state: dists.length === 0 ? 'wait' : empty.length > 0 ? (planner ? 'warn' : 'late') : 'ok',
        note: dists.length === 0 ? 'None for today' : units.size === 0 ? 'No topics yet' : planner ? `${units.size - empty.length} of ${n(units.size, 'unit')} filled` : empty.length > 0 ? `${n(empty.length, 'unit')} not filled` : 'Filled',
      });
      const toFill = empty.filter((u) => u.open).map<SubTask>((u) => {
        const key = `dist:${u.distId}:${u.nodeId}`;
        const row = { id: key, title: nameOf(u.nodeId), meta: `${u.empty} of ${n(u.topics, 'topic')} with no one on it` };
        return isMine(u.nodeId) || !planner ? { ...row, act: 'link', href: `/work-distributions/${u.distId}`, button: 'Fill' } : { ...row, ...remind(key, [u.nodeId]) };
      });
      if (toFill.length > 0) {
        const own = toFill.filter((s) => s.act === 'link');
        tasks.push({
          id: 'dist-empty', kind: 'Distribution', when: 'TODAY', title: toFill.length === 1 ? `${toFill[0].title} is not filled for today` : `${toFill.length} units are not filled for today`,
          meta: toFill.length === 1 ? toFill[0].meta : toFill.map((s) => s.title).join(', '),
          ...(own.length === toFill.length ? { href: own[0].href, button: 'Open distribution' } : { button: 'See units', subs: toFill }),
        });
        answers.set('dist-empty', own.map((s) => s.id));
      }
      // At work today, but on nobody's list.
      const placed = new Set(dists.flatMap((d) => d.workers.map((w) => w.workerId)));
      const idle = openDist ? myWorkers.filter((w) => AT_WORK.includes(marks.get(w.id) ?? '') && !placed.has(w.id)) : [];
      if (idle.length > 0)
        tasks.push({
          id: 'dist-idle', kind: 'Distribution', when: 'TODAY', title: `${n(idle.length, 'worker of yours has', 'of your workers have')} no work today`,
          meta: 'Marked present, but not in today’s distribution', button: 'See workers',
          subs: [
            ...idle.slice(0, 25).map<SubTask>((w) => ({ id: w.id, title: w.name, meta: w.designation, act: 'link', href: `/work-distributions/${openDist!.id}`, button: 'Assign' })),
            ...(idle.length > 25 ? [{ id: 'more', title: `and ${idle.length - 25} more`, meta: 'Open the distribution to see everyone', act: 'none' as const }] : []),
          ],
        });
    }

    // Attendance
    const count = (ids: { id: string }[], ok: (s: string | undefined) => boolean) => ids.filter((x) => ok(marks.get(x.id))).length;
    const roll = planner ? [...here, ...drivers, ...managers] : [...myWorkers, ...(nodes.some((x) => x.name === DRIVER_OWNER_UNIT_NAME && mine.has(x.id)) ? drivers : [])];
    const marked = count(roll, (s) => !!s);
    if (!shut('/daily-attendance'))
      day.push({ label: 'Attendance', href: '/daily-attendance', state: roll.length === 0 || marked === roll.length ? 'ok' : marked === 0 ? 'wait' : 'warn', note: roll.length === 0 ? 'No workers in your units' : marked === roll.length ? `All ${roll.length} marked` : `${marked} of ${roll.length} marked` });
    if (planner) {
      const d = dists[0];
      if (!shut('/work-report')) day.push({ label: 'Work Report', href: d ? `/work-report/${d.id}` : '/work-report', state: d && dists.every((x) => x.status === 'PUBLISHED') ? 'ok' : 'wait', note: !d ? 'None for today' : dists.every((x) => x.status === 'PUBLISHED') ? 'Published' : 'Still open' });
    } else {
      const away = count(myWorkers, (s) => s === 'LEAVE') + workers.filter((w) => isOnLongLeave(w, today) && isMine(...unitsOf(w))).length;
      day.push({ label: 'Your workers', href: '/daily-attendance', state: 'ok', note: `${count(myWorkers, (s) => AT_WORK.includes(s ?? ''))} at work, ${away} on leave` });
    }
  }

  // --- Workers sent to my site from another one -------------------------------
  async function transfers() {
    if (shut('/work-distributions') || mine.size === 0) return;
    const rows = await prisma.workDistributionWorker.findMany({
      where: { transferStatus: 'PENDING', workDistribution: { status: 'DRAFT', distributionDate: { gte: add(today, -7) } } },
      select: { id: true, worker: { select: { name: true, designation: true } }, group: { select: { orgNodeId: true, siteLocation: true, sourceEntry: { select: { orgNodeId: true } } } }, workDistribution: { select: { id: true, distributionDate: true } } },
    });
    const forMe = rows.filter((r) => isMine(r.group.sourceEntry?.orgNodeId ?? r.group.orgNodeId));
    if (forMe.length === 0) return;
    tasks.push({
      id: 'transfers', kind: 'Workers', when: forMe.some((r) => r.workDistribution.distributionDate < today) ? 'LATE' : 'TODAY',
      title: `${n(forMe.length, 'worker was', 'workers were')} sent to your site`, meta: 'Accept each one to count their hours', button: 'See workers',
      subs: forMe.map((r) => ({ id: r.id, title: `${r.worker.name}, ${r.worker.designation}`, meta: `${r.group.siteLocation}, ${fmt(r.workDistribution.distributionDate)}`, act: 'link', href: `/work-distributions/${r.workDistribution.id}`, button: 'Open' })),
    });
  }

  // --- Manpower Requisitions ---------------------------------------------------
  async function requisitions() {
    if (shut('/manpower-requisitions')) return;
    const rows = await prisma.manpowerRequisition.findMany({
      where: { sectionEntry: { workPlan: { meetingDate: { gte: today } } } },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true, quantity: true, manpowerLabel: true, purpose: true, driverVehicleId: true, targetOrgNodeId: true, createdByUserId: true, createdAt: true, sectionEntryId: true,
        sectionEntry: {
          select: {
            orgNodeId: true, manpowerLines: true, workPlan: { select: { meetingDate: true, workDistribution: { select: { status: true } } } },
            workDistributionGroup: { select: { drivers: { select: { driverVehicleId: true } }, workers: { where: { onLeave: false }, select: { requisitionId: true, worker: { select: { designation: true } } } } } },
          },
        },
      },
    });
    const got = new Map<string, number>();
    for (const id of uniq(rows.map((r) => r.sectionEntryId))) {
      const same = rows.filter((r) => r.sectionEntryId === id && !r.driverVehicleId);
      const e = rows.find((r) => r.sectionEntryId === id)!.sectionEntry;
      const there = (e.workDistributionGroup?.workers ?? []).map((w) => ({ requisitionId: w.requisitionId, designation: w.worker.designation }));
      for (const [k, v] of allocateRequisitionFulfilment(same, there, e.manpowerLines)) got.set(k, v);
    }
    for (const r of rows) {
      const e = r.sectionEntry;
      if (e.workPlan.workDistribution?.status === 'PUBLISHED') continue;
      const left = r.driverVehicleId ? Number(!e.workDistributionGroup?.drivers.some((d) => d.driverVehicleId === r.driverVehicleId)) : r.quantity - (got.get(r.id) ?? 0);
      if (left <= 0) continue;
      const when = e.workPlan.meetingDate;
      if (isMine(r.targetOrgNodeId))
        tasks.push({
          id: `req-${r.id}`, kind: 'Workers', when: when <= tomorrow ? 'TODAY' : 'WEEK', title: `${nameOf(e.orgNodeId)} asks for ${r.driverVehicleId ? r.manpowerLabel : `${left} ${r.manpowerLabel}`}, ${dayWord(when)}`,
          meta: r.purpose || 'No purpose given', href: '/manpower-requisitions', button: r.driverVehicleId ? 'Assign driver' : 'Choose workers',
        });
      else if (r.createdByUserId === me.id || isMine(e.orgNodeId))
        waiting.push({ title: r.driverVehicleId ? r.manpowerLabel : `${left} ${r.manpowerLabel}`, meta: `Asked from ${nameOf(r.targetOrgNodeId)} for ${dayWord(when)}, not given yet`, href: '/manpower-requisitions' });
    }
  }

  // --- Worker Reservations -----------------------------------------------------
  async function reservations() {
    if (shut('/reservations')) return;
    const rows = await prisma.workerReservation.findMany({
      where: { status: 'PENDING', date: { gte: today } },
      orderBy: { date: 'asc' },
      include: { worker: { select: { name: true, designation: true } } },
    });
    // One request covers a worker's days together.
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      const key = `${r.workerId}:${r.forOrgNodeId}:${r.requestedById}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    for (const l of groups.values()) {
      const r = l[0];
      const last = l[l.length - 1].date;
      const days = l.length === 1 ? dayWord(r.date) : `${short(r.date)} to ${short(last)}, ${n(l.length, 'day')}`;
      const ids = l.map((x) => x.id);
      if (isMine(...(trades.get(r.worker.designation) ?? [])))
        tasks.push({
          id: `res-${r.id}`, kind: 'Workers', when: r.date <= tomorrow ? 'TODAY' : 'WEEK', title: `${nameOf(r.forOrgNodeId)} wants to reserve ${r.worker.name}`,
          meta: [r.worker.designation, days, r.note].filter(Boolean).join(', '), button: '',
          actions: [
            { label: 'Accept', done: 'Reservation accepted', run: { kind: 'reservation', ids, ok: true } },
            { label: 'Reject', done: 'Reservation rejected', negative: true, run: { kind: 'reservation', ids, ok: false } },
          ],
        });
      else if (r.requestedById === me.id || isMine(r.forOrgNodeId)) waiting.push({ title: `${r.worker.name}, ${r.worker.designation}`, meta: `Reservation for ${days}, no answer yet`, href: '/reservations' });
    }
  }

  // --- Leave ---------------------------------------------------------------------
  async function leave() {
    if (shut('/daily-attendance')) return;
    const final = await can(user, 'leaveFinal', boss);
    const rows = await prisma.leaveApplication.findMany({
      where: { finalStatus: 'PENDING', OR: [{ supervisorId: me.id, supervisorStatus: 'PENDING' }, { userId: me.id }, ...(final ? [{ supervisorStatus: { not: 'PENDING' } }] : [])] },
      orderBy: { fromDate: 'asc' },
      select: { id: true, subjectKind: true, userId: true, workerId: true, driverVehicleId: true, applicantName: true, applicantDetail: true, leaveType: true, fromDate: true, toDate: true, totalDays: true, reason: true, supervisorId: true, supervisorName: true, supervisorStatus: true, supervisorNote: true, createdAt: true },
    });
    for (const l of rows) {
      const range = l.totalDays === 1 ? fmt(l.fromDate) : `${short(l.fromDate)} to ${short(l.toDate)}`;
      const toReview = l.supervisorStatus === 'PENDING' && l.supervisorId === me.id;
      const toDecide = l.supervisorStatus !== 'PENDING' && final;
      if (!toReview && !toDecide) {
        waiting.push({ title: `Your leave, ${range}`, meta: l.supervisorStatus === 'PENDING' ? `With ${l.supervisorName || 'your supervisor'}` : 'With the GM / HRAD for final approval', href: '/daily-attendance/leave' });
        continue;
      }
      const details: [string, string][] = [['Dates', range], ['Days', String(l.totalDays)], ['Type', leaveTypeLabel(l.leaveType)], ['Reason', l.reason || 'Not given']];
      const id = l.userId ?? l.workerId ?? l.driverVehicleId;
      if (id && tasks.filter((t) => t.kind === 'Leave').length < 15) {
        const kind = l.subjectKind as 'USER' | 'WORKER' | 'DRIVER';
        const select = { joiningDate: true };
        const p = kind === 'USER' ? await prisma.user.findUnique({ where: { id }, select }) : kind === 'WORKER' ? await prisma.worker.findUnique({ where: { id }, select }) : await prisma.driverVehicle.findUnique({ where: { id }, select });
        const b = await leaveBalanceFor(kind, id, p?.joiningDate ? iso(p.joiningDate) : null, null, today);
        if (b.workerLeave) {
          details[2][1] = leaveTypeLabel(l.leaveType, true);
          details.push(['Used this year', workerLeaveUsed(b)]);
        } else details.push(['Balance left', p?.joiningDate ? `Casual ${b.casualRemaining}, Earned ${b.earnedLeaveRemaining}` : 'No joining date on file']);
      }
      if (toDecide) details.push(['Supervisor', `${l.supervisorName || 'Supervisor'}: ${l.supervisorStatus === 'NOT_RECOMMENDED' ? 'not recommended' : l.supervisorStatus === 'PARTIALLY_RECOMMENDED' ? 'recommended in part' : 'recommended'}${l.supervisorNote ? ` (${l.supervisorNote})` : ''}`]);
      tasks.push({
        id: `leave-${l.id}`, kind: 'Leave', when: l.fromDate < today ? 'LATE' : 'TODAY', title: `Leave for ${l.applicantName}, ${n(l.totalDays, 'day')}`,
        late: l.fromDate < today ? 'Already started.' : undefined, meta: [l.applicantDetail, range].filter(Boolean).join(', '), button: 'Review', details, href: '/daily-attendance/leave',
        actions: toReview
          ? [
              { label: 'Recommend', done: 'Leave recommended', run: { kind: 'leave', id: l.id, step: 'supervisor', ok: true } },
              { label: 'Do not recommend', done: 'Leave not recommended', negative: true, run: { kind: 'leave', id: l.id, step: 'supervisor', ok: false } },
            ]
          : [
              { label: 'Approve', done: 'Leave approved', run: { kind: 'leave', id: l.id, step: 'final', ok: true } },
              { label: 'Do not approve', done: 'Leave not approved', negative: true, run: { kind: 'leave', id: l.id, step: 'final', ok: false } },
            ],
      });
    }
  }

  // --- Material requests and the store ----------------------------------------------
  async function materials() {
    if (!shut('/material-requests')) {
      const rows = await prisma.materialRequest.findMany({
        where: { requestedById: me.id, OR: [{ status: { in: ['PENDING', 'ORDERED'] } }, { status: { in: ['RECEIVED', 'REJECTED'] }, updatedAt: { gte: new Date(Date.now() - 3 * DAY) } }] },
        orderBy: { createdAt: 'desc' },
        take: 40,
        select: { id: true, itemName: true, quantity: true, unit: true, status: true, storeRemark: true, createdAt: true, updatedAt: true },
      });
      for (const r of rows) {
        const what = `${r.itemName}, ${[r.quantity, r.unit].filter(Boolean).join(' ')}`;
        if (r.status === 'PENDING' || r.status === 'ORDERED') waiting.push({ title: what, meta: r.status === 'ORDERED' ? 'The store has ordered it' : `Asked the store on ${short(r.createdAt)}`, href: '/material-requests' });
        else
          tasks.push({
            id: `mat-${r.id}`, kind: 'Materials', when: 'WEEK', title: r.status === 'RECEIVED' ? `Arrived in the store: ${what}` : `The store turned down: ${what}`,
            meta: r.storeRemark || `Updated ${short(r.updatedAt)}`, href: '/material-requests', button: 'Open request',
          });
      }
    }
    // The Construction & Safety Supervision head's PPE stock.
    const safety = nodes.find((x) => x.name === 'Construction & Safety Supervision');
    if (isMine(safety?.id) && (await canUseSafetyStore(user))) {
      const a = await safetyAlerts();
      if (a.out + a.low > 0) tasks.push({ id: 'safety-low', kind: 'Store', when: 'WEEK', title: `${n(a.out + a.low, 'PPE item is', 'PPE items are')} out of stock or running low`, meta: `${a.out} out of stock, ${a.low} low`, href: '/safety-store?tab=balance', button: 'See stock' });
    }
    // The store head's own work. Others who may open the store page aren't asked to run it.
    const store = nodes.find((x) => x.name === 'Store & Procurement Section');
    if (!isMine(store?.id) || shut('/tool-checkouts') || !(await isStoreProcurementHeadStrict(user))) return;
    const [toIssue, asked, stock, claimed] = await Promise.all([
      prisma.workDistributionGroupTool.count({ where: { issued: false, returned: false } }),
      prisma.materialRequest.count({ where: { status: 'PENDING' } }),
      prisma.toolEquipment.findMany({ where: { active: true, quantity: { not: null }, AND: [await notSafetyItems()] }, select: { id: true, name: true, quantity: true, minStock: true } }),
      getClaimedQuantities(),
    ]);
    if (toIssue > 0) tasks.push({ id: 'store-issue', kind: 'Store', when: 'TODAY', title: `${n(toIssue, 'requisition is', 'requisitions are')} waiting to be issued`, meta: 'Asked for in Work Distribution', href: '/tool-checkouts?tab=requisitions', button: 'Issue items' });
    if (asked > 0) tasks.push({ id: 'store-asked', kind: 'Store', when: 'TODAY', title: `${n(asked, 'material request needs', 'material requests need')} your answer`, meta: 'Order, receive or reject', href: '/tool-checkouts?tab=requests', button: 'See requests' });
    const low = stock.map((i) => stockLevel({ ...i, checkedOutCount: claimed.get(i.id) ?? 0 }));
    const out = low.filter((x) => x === 'OUT').length;
    const few = low.filter((x) => x === 'LOW').length;
    if (out + few > 0) tasks.push({ id: 'store-low', kind: 'Store', when: 'WEEK', title: `${n(out + few, 'item is', 'items are')} out of stock or running low`, meta: `${out} out of stock, ${few} low`, href: '/tool-checkouts?tab=stock', button: 'See stock' });
  }

  // --- Muster Roll and PMS --------------------------------------------------------------
  async function muster() {
    const a = await musterRollAccess(user);
    if (!a.canView) return;
    const states = [...(a.canVerify ? ['PREPARED'] : []), ...(a.canApprove ? ['VERIFIED'] : []), ...(a.canPrepare ? ['DRAFT'] : [])];
    if (states.length === 0) return;
    const rows = await prisma.musterRoll.findMany({ where: { status: { in: states } }, orderBy: [{ month: 'asc' }], select: { id: true, month: true, category: true, status: true, preparedAt: true, verifiedAt: true, returnNote: true, updatedAt: true } });
    const list = (status: string, verb: string, since: (r: (typeof rows)[number]) => Date | null) => {
      const l = rows.filter((r) => r.status === status && (status !== 'DRAFT' || r.returnNote));
      if (l.length === 0) return;
      const oldest = Math.max(...l.map((r) => Math.floor((add(today, 1).getTime() - (since(r) ?? today).getTime()) / DAY)));
      tasks.push({
        id: `muster-${status}`, kind: 'Muster Roll', when: oldest >= 3 ? 'LATE' : 'TODAY', title: `${n(l.length, 'muster roll is', 'muster rolls are')} waiting for you to ${verb}`,
        late: oldest >= 3 ? `Waiting ${oldest} days.` : undefined, meta: uniq(l.map((r) => monthName(r.month))).join(', '), button: 'See rolls',
        subs: l.map((r) => ({ id: r.id, title: `${mrCategoryTitle(r.category)}, ${monthName(r.month)}`, meta: status === 'DRAFT' ? `Sent back: ${r.returnNote}` : `Signed ${short(since(r) ?? r.updatedAt)}`, act: 'link', href: `/muster-roll?month=${r.month}&category=${r.category}`, button: 'Open' })),
      });
    };
    list('PREPARED', 'verify', (r) => r.preparedAt);
    list('VERIFIED', 'approve', (r) => r.verifiedAt);
    list('DRAFT', 'correct', (r) => r.updatedAt);
  }
  async function pms() {
    // Marks are for the month that is ending, so ask from the 25th until the window closes on the 10th.
    const dom = today.getUTCDate();
    if (dom > 10 && dom < 25) return;
    const actor = await getPmsActor();
    const period = getDefaultAssessmentPeriod();
    if (!actor?.canView || !isPeriodOpenForAssessor(period)) return;
    const [{ subjects, assignedDeptIds, directSubjectSet }, row] = await Promise.all([loadSubjects(actor), prisma.systemSetting.findUnique({ where: { key: `pms_assessments:${period}` } })]);
    const done = new Set(loadAssessmentList(row?.value).filter((a) => a.assessorId === actor.id).map((a) => `${a.subjectKind}:${a.subjectId}`));
    // Only people named as this assessor's (Admin may mark anyone, but isn't asked to).
    const left = subjects.filter((s) => s.canAssess && (assignedDeptIds.has(s.departmentId) || directSubjectSet.has(`${s.subjectKind}:${s.subjectId}`)) && !done.has(`${s.subjectKind}:${s.subjectId}`)).length;
    if (left === 0) return;
    const last = new Date(`${getDefaultDueDateForPeriod(period)}T00:00:00Z`);
    tasks.push({ id: 'pms', kind: 'PMS', when: last.getTime() - today.getTime() <= 2 * DAY ? 'TODAY' : 'WEEK', title: `${n(left, 'person', 'people')} still to assess`, meta: `${monthName(period)} assessment, due ${short(last)}`, href: '/pms', button: 'Start marking' });
  }

  await Promise.all([weekly(), daily(), transfers(), requisitions(), reservations(), leave(), materials(), muster(), pms()]);

  // --- Reminders: ones sent to me go on the task that answers them; ones already sent show on the row. ---
  const keys = [...recipients.keys()];
  const [toMe, sent] = await Promise.all([
    prisma.siteReminder.findMany({ where: { toUserId: me.id }, orderBy: { sentAt: 'desc' } }),
    keys.length ? prisma.siteReminder.findMany({ where: { key: { in: keys } }, orderBy: { sentAt: 'desc' } }) : [],
  ]);
  for (const t of tasks) {
    const r = toMe.find((x) => answers.get(t.id)?.includes(x.key));
    if (r) {
      t.reminder = { by: r.fromName, at: r.sentAt.toISOString() };
      if (t.when === 'WEEK') t.when = 'TODAY';
    }
    for (const s of t.subs ?? []) if (s.key) s.remindedAt = sent.find((x) => x.key === s.key)?.sentAt.toISOString() ?? null;
  }
  const rank = { LATE: 0, TODAY: 1, WEEK: 2 };
  const order: Task['kind'][] = ['Weekly', 'Distribution', 'Work Plan', 'Workers', 'Leave', 'Store', 'Materials', 'Muster Roll', 'PMS'];
  tasks.sort((a, b) => rank[a.when] - rank[b.when] || Number(!!b.reminder) - Number(!!a.reminder) || order.indexOf(a.kind) - order.indexOf(b.kind));
  const steps = ['Work Plan', 'Work Distribution', 'Attendance', 'Work Report', 'Your workers'];
  day.sort((a, b) => steps.indexOf(a.label) - steps.indexOf(b.label));

  const quick = [
    ...(opensPlans ? [{ label: 'New work plan', href: '/work-plans/new' }] : []),
    ...(plansWeeks ? [{ label: 'Weekly plan', href: '/weekly-plans' }] : []),
    ...(!planner ? [{ label: 'Reserve workers', href: '/reservations' }, { label: 'Request material', href: '/material-requests' }] : []),
  ].filter((q) => !shut(q.href));

  return { data: { canView: true, isHead: headed.length > 0, planner, heads: headed.map((x) => x.name), day, tasks, week, waiting, quick }, recipients };
}
