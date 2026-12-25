export type PmsRubric = {
  r4: string;
  r3: string;
  r2: string;
  r1: string;
};

export type PmsCriterion = {
  id: string;
  title: string;
  description?: string;
  weightage: number; // Percentage weight (e.g. 15 = 15%)
  rubric?: PmsRubric;
};

export type PmsConfig = {
  maxRating: number; // e.g., 5 or 10
  belowCriteria: PmsCriterion[];
  aboveCriteria: PmsCriterion[];
  deptAssessors: Record<string, string[]>; // orgNodeId -> array of up to 3 userIds
  designatedAssessors?: Array<{ userId: string; departmentId: string }>; // Admin-designated Assessors per department
  assessorSubjects?: Record<string, string[]>; // assessorUserId -> array of "KIND:id" assigned directly
  hrViewerIds?: string[]; // userIds explicitly assigned by Admin to view HR Action & Weekly Follow-Up
};

export function normalizeCriteriaList(raw: unknown, fallback: PmsCriterion[]): PmsCriterion[] {
  if (!Array.isArray(raw) || raw.length === 0) return fallback;
  const equalWeight = Number((100 / raw.length).toFixed(2));
  return raw
    .map((item, idx): PmsCriterion | null => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const title = typeof obj.title === 'string' ? obj.title.trim() : '';
      if (!title) return null;
      const w = Number(obj.weightage);
      const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `c_${idx + 1}`;
      const fb = fallback.find((f) => f.id === id || f.title.toLowerCase() === title.toLowerCase());
      const rawRubric = obj.rubric && typeof obj.rubric === 'object' ? (obj.rubric as Record<string, unknown>) : null;
      const rubric = rawRubric
        ? {
            r4: typeof rawRubric.r4 === 'string' ? rawRubric.r4 : fb?.rubric?.r4 || '',
            r3: typeof rawRubric.r3 === 'string' ? rawRubric.r3 : fb?.rubric?.r3 || '',
            r2: typeof rawRubric.r2 === 'string' ? rawRubric.r2 : fb?.rubric?.r2 || '',
            r1: typeof rawRubric.r1 === 'string' ? rawRubric.r1 : fb?.rubric?.r1 || '',
          }
        : fb?.rubric;
      return {
        id,
        title,
        description: typeof obj.description === 'string' ? obj.description : '',
        weightage: Number.isFinite(w) && w >= 0 ? w : equalWeight,
        ...(rubric ? { rubric } : {}),
      };
    })
    .filter((x): x is PmsCriterion => x !== null);
}

export function normalizeDeptAssessors(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [orgId, val] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(val)) {
      const clean = Array.from(new Set(val.filter((x): x is string => typeof x === 'string' && x.trim().length > 0))).slice(0, 3);
      if (clean.length) out[orgId] = clean;
    } else if (typeof val === 'string' && val.trim()) {
      out[orgId] = [val.trim()];
    }
  }
  return out;
}

export type PmsTier = 'BELOW_SUPERVISOR' | 'ABOVE_SUPERVISOR';

export function formatTierLabel(tier: PmsTier | string): string {
  return tier === 'ABOVE_SUPERVISOR'
    ? 'Supervisor & Management'
    : 'Professional, Technical & Operational';
}

export type PmsAssessmentRecord = {
  id: string; // `${period}:${subjectKind}:${subjectId}:${assessorId}`
  period: string; // 'YYYY-MM'
  subjectKind: 'USER' | 'WORKER' | 'DRIVER';
  subjectId: string;
  subjectName: string;
  designation: string;
  departmentId: string;
  departmentName: string;
  tier: PmsTier;
  maxRating: number;
  scores: Record<string, number>; // criterionId -> rating
  criterionRemarks?: Record<string, string>; // criterionId -> remark (required when rating <= 1)
  totalScore: number; // Weighted score out of maxRating (e.g. 8.45 / 10)
  maxPossible: number; // maxRating
  percentage: number;
  grade: string;
  wordRating?: string;
  recommendation?: string;
  matrixCategory?: string;
  lackingAreas?: string[];
  trainingPlan?: string[];
  remarks: string;
  assessorId: string;
  assessorName: string;
  updatedAt: string;
};

const OWNERSHIP_RUBRIC: PmsRubric = {
  r4: "Display a high sense of belongingness with the company and care company's reputation and name; being wise and sound judgement, reasonable in spending and providing best care of all company's property/machinery/equipment/tools.",
  r3: "Display a sense of ownership all times and take care of company's property/equipment/tools/machinery issued.",
  r2: "Lack restraint in spending and using resources; takes satisfactory care of the company's properties/machinery/equipment/tools etc.",
  r1: "Poor sense of belongingness; takes the least care of the company's property/machinery/equipment/tools etc.",
};

export const DEFAULT_PMS_CONFIG: PmsConfig = {
  maxRating: 4,
  belowCriteria: [
    {
      id: 'b1',
      title: 'Attendance & Punctuality',
      description: 'Regular attendance and timely arrival',
      weightage: 15,
      rubric: {
        r4: 'Rarely absent; for morning drill; on time for work on a daily basis; observes breaks and lunch periods; always before time at meetings, appointments and office events.',
        r3: 'Acceptable number of absences; for morning drill; rarely late to work; observes break times and lunch times; punctual at meetings and appointments and office events.',
        r2: 'Sometime observe late arrival at work and the morning drill and occasionally takes extended breaks or leave; joins office gathering and events.',
        r1: 'Frequently absent or late; for morning drill and at work; does not consistently adhere to breaks or lunch times and hardly join office gatherings.',
      },
    },
    {
      id: 'b2',
      title: 'Discipline',
      description: 'Workplace conduct, professionalism, and orderliness',
      weightage: 15,
      rubric: {
        r4: 'Demonstrate excellent discipline, respect and extremely obey the rules of the office/work sites and showcase good behaviour and be an exemplary.',
        r3: 'Shows good discipline in the group, respect and obey the rules at work sites/office and abide by the company rules.',
        r2: "Tries to show discipline at the worksite and abide by the company's rules and regulations, but sometime indulge in disciplinary issues.",
        r1: 'Shows discipline but without any success; display weakness & attitudes after drinking and involving in quarreling/fight.',
      },
    },
    {
      id: 'b3',
      title: 'Initiative & Responsibility',
      description: 'Proactive effort and accountability for assigned duties',
      weightage: 15,
      rubric: {
        r4: 'Seeks out new or additional tasks, projects or responsibilities; follows through on action items, exerting effort well beyond what is expected; anticipates problems or opportunities and works to advise solutions or improvements.',
        r3: 'Monitors tasks, projects or responsibilities independently, with minimal need for supervision; follows through on action items in a timely manner; accepts additional work as requested.',
        r2: 'Sticks closely to job routine; reluctant to take on additional duties as required; needs assistance for monitoring projects; following through on action items is slow and sometimes holds up results.',
        r1: 'Sometimes does not perform responsibilities within job requirements, when directed; requires monitoring to finish projects, duties or responsibilities; does not follow through on action items in a timely fashion to ensure results on the job.',
      },
    },
    {
      id: 'b4',
      title: 'Job Knowledge / Technical Skills',
      description: 'Practical skill, technical competence, and job understanding',
      weightage: 15,
      rubric: {
        r4: 'Demonstrates extensive knowledge required to perform the job; easily applies principles and procedures to complex assignments, needs little supervision; keeps informed of new developments; readily acquires new skills and technology where applicable.',
        r3: 'Has become an expert in job requirements; can anticipate work needs and always follows appropriate procedures.',
        r2: 'Demonstrates knowledge and skills required to perform the job; understands principles and procedures and can apply to work assignments with minimal supervision.',
        r1: 'Lacks knowledge to perform the job; does not understand principles and procedures; applies knowledge only after repeated explanations or with close supervision.',
      },
    },
    {
      id: 'b5',
      title: 'Productivity & Use of Time',
      description: 'Efficient time management and task completion',
      weightage: 15,
      rubric: {
        r4: 'Produces volume of work above the requirement on or before the established deadline. Demonstrates exceptional ability to manage several responsibilities simultaneously; manages time to produce and often exceeds required results.',
        r3: 'Produces volume of work required or completes ahead of deadline; manages several responsibilities simultaneously, effectively manages time to produce required results.',
        r2: 'Produces the volume of work required by the job and often meets deadlines. Demonstrates ability to manage responsibilities simultaneously; manages time to produce required results.',
        r1: 'Work is below expected output; often fails to meet deadlines; does not work on several responsibilities simultaneously but tends to do one at a time.',
      },
    },
    {
      id: 'b6',
      title: 'Quality of Work',
      description: 'Accuracy, neatness, and adherence to standards',
      weightage: 15,
      rubric: {
        r4: 'Demonstrates innovation and creativity in doing work; work is always accurate and thorough and does not need revisions or involvement of supervisor; often develops new and improved ways of working.',
        r3: 'Work is consistently accurate and thorough; develops improved new and better ways of doing the work.',
        r2: 'Work is accurate and thorough, rarely requiring revisions or further direction from supervisor; accepts and implements new ideas for doing the work. Sometimes needs additional direction or assistance from supervisor.',
        r1: 'Quality of work is below required standards of accuracy and thoroughness; supervisory direction is not followed or sought when needed.',
      },
    },
    {
      id: 'b7',
      title: 'Sense of Ownership',
      description: 'Commitment and care toward company work and assets',
      weightage: 10,
      rubric: OWNERSHIP_RUBRIC,
    },
  ],
  aboveCriteria: [
    {
      id: 'a1',
      title: 'Performance Management',
      description: 'Guides team performance, reviews output, and drives results',
      weightage: 25,
      rubric: {
        r4: 'Does an exceptional job of setting and communicating high standards of performance; identifies employee strengths and develops them through coaching and mentoring; provides developmental coaching; demonstrates urgency and proactively takes lead in assigned work activities and solicits support.',
        r3: 'Sets and clearly communicates realistic performance expectations; evaluates performance objectively; provides timely, candid feedback; demonstrates examples and coaching whenever required; initiates assigned works proactively; identifies and tries to solve bottlenecks in his/her own area of work.',
        r2: 'Needs to more clearly establish performance expectations; should provide more coaching; does not give adequate and timely feedback to employees on regular basis; any assigned work is done but requires minimum supervision by higher management to get things done.',
        r1: 'Fails to adequately supervise new employees or adequately provide needed on the job training; does not assist employees in improving work habits; does not provide counselling for progressive discipline when needed; initiates assigned with reminder only.',
      },
    },
    {
      id: 'a2',
      title: 'Planning & Organizing Skills',
      description: 'Structured planning, resource allocation, and scheduling',
      weightage: 25,
      rubric: {
        r4: 'Exceptionally good at planning and organizing work/projects; forecasts needs and plans accordingly; innovative in managing the workload; schedules work for self and employees to meet and sometimes exceeds organizational goals.',
        r3: 'Fully plans & organizes work/projects; resourceful in managing the workload; schedules work for self and employees to meet organizational goals.',
        r2: 'Sometimes does not plan and organize work/projects adequately; occasionally falls behind in workload; needs assistance with setting priorities and controlling the progress of the work/project.',
        r1: 'Often fails to plan and organize work/projects effectively; work/projects often fall behind. Objectives are not completed on time; does not adequately schedule own time or employees work; works on low priorities instead of more important work.',
      },
    },
    {
      id: 'a3',
      title: 'Sense of Ownership',
      description: 'Full accountability for targets, deliverables, and outcomes',
      weightage: 25,
      rubric: OWNERSHIP_RUBRIC,
    },
    {
      id: 'a4',
      title: 'Supervisory & Leadership',
      description: 'Effective team leadership, mentoring, and coordination',
      weightage: 25,
      rubric: {
        r4: 'Involves and communicates effectively with staff in building goals and objectives and establishing expectations for the work unit; solicits and uses new ideas; delegates work in a way that inspires staff to go beyond what is expected in achieving organizational objectives.',
        r3: 'Articulates goals, objectives and expectations for the work unit; is able to delegate work to inspire staff to willingly follow directives to achieve organizational objectives.',
        r2: 'Needs to effectively communicate goals, objectives and expectations for the work unit; needs to delegate work more effectively with staff.',
        r1: 'Lacks goals, objectives and expectations for the work unit; does not effectively communicate to staff; does not delegate work effectively.',
      },
    },
  ],
  deptAssessors: {},
};

export function computePmsGrade(pct: number): string {
  if (pct >= 90) return 'Outstanding';
  if (pct >= 75) return 'Exceeds Expectations';
  if (pct >= 60) return 'Meets Expectations';
  if (pct >= 40) return 'Needs Improvement';
  return 'Unsatisfactory';
}

export function getWordRating(scoreOutOfMax: number, maxRating = 10): string {
  const scaled10 = maxRating > 0 ? (scoreOutOfMax / maxRating) * 10 : 0;
  if (scaled10 <= 2) return 'Poor';
  if (scaled10 <= 4) return 'Average';
  if (scaled10 <= 6) return 'Good';
  if (scaled10 <= 8) return 'Very Good';
  return 'Excellent';
}

export function getAutoRecommendation(scoreOutOfMax: number, maxRating = 10): string {
  const scaled10 = maxRating > 0 ? (scoreOutOfMax / maxRating) * 10 : 0;
  if (scaled10 < 5) return 'Do Not Recommend';
  if (scaled10 < 6.5) return 'On the Fence';
  if (scaled10 < 8) return 'Recommend';
  return 'Strongly Recommend';
}

export function computeWeightedPmsMetrics(
  scores: Record<string, number>,
  criteria: PmsCriterion[],
  maxRating: number
) {
  const totalDefinedWeight = criteria.reduce((s, c) => s + (Number(c.weightage) || 0), 0);
  const useEqual = totalDefinedWeight <= 0;
  let weightedSum = 0;
  let usedWeight = 0;

  for (const c of criteria) {
    const raw = Number(scores[c.id]);
    if (!Number.isFinite(raw)) continue;
    const clamped = Math.max(0, Math.min(maxRating, raw));
    const w = useEqual ? 100 / Math.max(1, criteria.length) : Number(c.weightage) || 0;
    weightedSum += clamped * w;
    usedWeight += w;
  }

  const weightedScore = usedWeight > 0 ? Number((weightedSum / usedWeight).toFixed(2)) : 0;
  const percentage = maxRating > 0 ? Number(((weightedScore / maxRating) * 100).toFixed(1)) : 0;
  return {
    totalScore: weightedScore,
    maxPossible: maxRating,
    percentage,
    grade: computePmsGrade(percentage),
    wordRating: getWordRating(weightedScore, maxRating),
    recommendation: getAutoRecommendation(weightedScore, maxRating),
  };
}

export type PmsMatrixAnalysis = {
  category: string;
  badgeColor: 'green' | 'blue' | 'amber' | 'orange' | 'red';
  summary: string;
  strongAreas: string[];
  lackingAreas: string[];
  trainingPlan: string[];
  actionNext: string;
};

const CRITERION_TRAINING_MAP: Array<{ match: string; training: string; action: string }> = [
  {
    match: 'attendance',
    training: 'Time Management, Shift Punctuality & Morning Drill Compliance Coaching',
    action: 'Daily attendance & arrival tracking for 30 days with supervisor check-in',
  },
  {
    match: 'discipline',
    training: 'Workplace Conduct, Policy Compliance & Behavioral Counselling',
    action: 'Written conduct expectations review & bi-weekly behavioral check-in',
  },
  {
    match: 'initiative',
    training: 'Proactive Ownership & Task Accountability Workshop',
    action: 'Assign one independent weekly deliverable with clear deadline tracking',
  },
  {
    match: 'knowledge',
    training: 'Hands-On Technical / Job Skill Refresher & Senior Shadowing',
    action: 'Pair with senior technician/mentor for 2 weeks of guided on-the-job practice',
  },
  {
    match: 'productivity',
    training: 'Work Prioritization, Time-Boxing & Bottleneck Elimination Training',
    action: 'Use daily task checklist with mid-day progress review',
  },
  {
    match: 'quality',
    training: 'Quality Standards, Zero-Rework SOP & Inspection Checklist Training',
    action: 'Mandatory self-inspection before handoff for next 4 weeks',
  },
  {
    match: 'ownership',
    training: 'Asset/Tool Stewardship & Cost-Conscious Ownership Coaching',
    action: 'Assign direct tool/equipment responsibility log & weekly audit',
  },
  {
    match: 'performance',
    training: 'Supervisory Coaching: KPI Setting, Feedback & Team Mentoring',
    action: 'Conduct structured weekly 1-on-1 reviews with direct reports',
  },
  {
    match: 'planning',
    training: 'Project Scheduling, Resource Allocation & Priority Matrix Training',
    action: 'Submit weekly advance work-plan & resource forecast every Monday',
  },
  {
    match: 'supervisory',
    training: 'Leadership, Effective Delegation & Team Communication Workshop',
    action: 'Shadow senior manager on delegation & daily crew briefing',
  },
];

function findTrainingForCriterion(title: string) {
  const lower = title.toLowerCase();
  const hit = CRITERION_TRAINING_MAP.find((m) => lower.includes(m.match));
  return (
    hit || {
      training: `Targeted Skill & Competency Coaching for ${title}`,
      action: `30-day focused improvement plan on ${title}`,
    }
  );
}

export function computePmsMatrixAnalysis(
  scores: Record<string, number>,
  criteria: PmsCriterion[],
  maxRating = 4
): PmsMatrixAnalysis {
  const rated = criteria
    .map((c) => {
      const raw = Number(scores[c.id]);
      if (!Number.isFinite(raw) || raw <= 0) return null;
      const scaled4 = maxRating > 0 ? (Math.max(0, Math.min(maxRating, raw)) / maxRating) * 4 : 0;
      return { criterion: c, raw, scaled4 };
    })
    .filter((x): x is { criterion: PmsCriterion; raw: number; scaled4: number } => x !== null);

  if (rated.length === 0) {
    return {
      category: 'Not Evaluated',
      badgeColor: 'amber',
      summary: 'No criterion ratings entered yet.',
      strongAreas: [],
      lackingAreas: [],
      trainingPlan: [],
      actionNext: 'Complete all criteria ratings to generate matrix placement.',
    };
  }

  const weighted = computeWeightedPmsMetrics(scores, criteria, maxRating);
  const avg4 = maxRating > 0 ? (weighted.totalScore / maxRating) * 4 : 0;

  const strongAreas = rated.filter((r) => r.scaled4 >= 3.0).map((r) => `${r.criterion.title} (${r.raw}/${maxRating})`);
  const lacking = rated.filter((r) => r.scaled4 < 2.5);
  const critical = rated.filter((r) => r.scaled4 <= 1.5);
  const lackingAreas = lacking.map((r) => `${r.criterion.title} (${r.raw}/${maxRating}${r.scaled4 <= 1.5 ? ' - Critical' : ''})`);

  const trainingSet = new Set<string>();
  const actionSet = new Set<string>();
  for (const l of lacking) {
    const t = findTrainingForCriterion(l.criterion.title);
    trainingSet.add(t.training);
    actionSet.add(t.action);
  }

  const isPunctuality = (t: string) => /attendance|punctuality/i.test(t);
  const isDiscipline = (t: string) => /discipline/i.test(t);
  const isConduct = (t: string) => isPunctuality(t) || isDiscipline(t) || /ownership/i.test(t);
  const punctualityItems = rated.filter((r) => isPunctuality(r.criterion.title));
  const disciplineItems = rated.filter((r) => isDiscipline(r.criterion.title));
  const conductItems = rated.filter((r) => isConduct(r.criterion.title));
  const skillItems = rated.filter((r) => !isConduct(r.criterion.title));
  const conductAvg = conductItems.length ? conductItems.reduce((s, x) => s + x.scaled4, 0) / conductItems.length : avg4;
  const skillAvg = skillItems.length ? skillItems.reduce((s, x) => s + x.scaled4, 0) / skillItems.length : avg4;
  const hasLowPunctuality = punctualityItems.some((r) => r.scaled4 < 2.5);
  const hasHighPunctuality = punctualityItems.length > 0 && punctualityItems.every((r) => r.scaled4 >= 3.0);
  const hasLowDiscipline = disciplineItems.some((r) => r.scaled4 < 2.5);
  const hasHighDiscipline = disciplineItems.length > 0 && disciplineItems.every((r) => r.scaled4 >= 3.0);
  const hasLowConduct = conductItems.some((r) => r.scaled4 < 2.5);
  const hasLowSkill = skillItems.some((r) => r.scaled4 < 2.5);

  let category = 'Consistent Contributor';
  let badgeColor: PmsMatrixAnalysis['badgeColor'] = 'blue';
  let summary = 'Balanced performance across evaluated competencies.';
  let actionNext = 'Maintain current performance and set stretch goals for next quarter.';

  if (avg4 < 2.25 || critical.length >= 2) {
    category = 'Critical Intervention (PIP)';
    badgeColor = 'red';
    summary = `Low overall score (${weighted.percentage}%) with ${critical.length} critical gap(s). Immediate Performance Improvement Plan required.`;
    actionNext = Array.from(actionSet).slice(0, 2).join('; ') || 'Place on 30-day structured PIP with weekly HR & Supervisor review.';
  } else if (hasLowPunctuality && hasHighDiscipline && !hasLowSkill) {
    category = 'Disciplined · Punctuality Risk';
    badgeColor = 'orange';
    summary = 'Respects workplace discipline and delivers work well, but attendance/punctuality needs immediate correction.';
    actionNext = Array.from(actionSet).slice(0, 2).join('; ') || '30-day arrival tracking & shift punctuality coaching (no conduct warning needed).';
  } else if (hasLowDiscipline && hasHighPunctuality) {
    category = 'Punctual · Conduct Risk';
    badgeColor = 'orange';
    summary = 'Arrives on time consistently, but workplace discipline or rule compliance needs immediate correction.';
    actionNext = Array.from(actionSet).slice(0, 2).join('; ') || 'Behavioral counselling & written workplace conduct expectations review.';
  } else if (hasLowConduct && skillAvg >= 2.75) {
    category = 'Skilled · Conduct / Punctuality Risk';
    badgeColor = 'orange';
    summary = 'Strong technical/job execution, but attendance, punctuality, or discipline needs immediate correction.';
    actionNext = Array.from(actionSet).slice(0, 2).join('; ') || 'Counselling on punctuality & workplace discipline while leveraging technical strengths.';
  } else if (hasLowSkill && conductAvg >= 2.75) {
    category = 'Disciplined · Needs Skill Upskilling';
    badgeColor = 'amber';
    summary = 'Good discipline and reliability, but lacks technical/job execution or planning proficiency.';
    actionNext = Array.from(actionSet).slice(0, 2).join('; ') || 'Enroll in targeted technical/SOP training & pair with senior mentor.';
  } else if (lacking.length > 0) {
    category = 'Mixed Profile · Targeted Coaching';
    badgeColor = 'amber';
    summary = `Uneven scores across criteria (${lacking.length} area(s) below standard).`;
    actionNext = Array.from(actionSet).slice(0, 2).join('; ') || 'Focused coaching on weak criteria with 30-day follow-up.';
  } else if (avg4 >= 3.5 && rated.every((r) => r.scaled4 >= 3.0)) {
    category = 'Star Performer (Role Model)';
    badgeColor = 'green';
    summary = 'Consistently exemplary across all competencies. Eligible for recognition, leadership track, or peer mentoring.';
    actionNext = 'Consider for recognition, increment/bonus tier, or mentoring junior staff.';
  } else if (avg4 >= 3.0) {
    category = 'High Potential Contributor';
    badgeColor = 'green';
    summary = 'Strong, reliable performance across all areas with growth potential.';
    actionNext = 'Assign higher-responsibility tasks to prepare for next role.';
  }

  return {
    category,
    badgeColor,
    summary,
    strongAreas,
    lackingAreas,
    trainingPlan: Array.from(trainingSet),
    actionNext,
  };
}

export type PmsHrStatus = 'PENDING_HR' | 'IN_PROGRESS' | 'TRAINING_SCHEDULED' | 'COUNSELLED' | 'COMPLETED';

export type PmsHrFollowupRecord = {
  id: string; // `${period}:${subjectKind}:${subjectId}`
  period: string;
  subjectKind: 'USER' | 'WORKER' | 'DRIVER';
  subjectId: string;
  subjectName: string;
  designation: string;
  departmentName: string;
  avgPercentage: number;
  matrixCategory: string;
  lackingAreas: string[];
  trainingPlan: string[];
  actionNext: string;
  adminInstruction: string;
  transferredBy: string;
  transferredAt: string;
  hrStatus: PmsHrStatus;
  hrDecision?: string;
  hrOwner?: string;
  targetDate?: string;
  hrActionTaken: string;
  hrUpdatedBy?: string;
  hrUpdatedAt?: string;
  weeklyUpdates?: Array<{
    weekLabel: string;
    progress: string;
    note: string;
    by: string;
    at: string;
  }>;
  followUpLogs: Array<{
    by: string;
    note: string;
    status: PmsHrStatus;
    at: string;
  }>;
};

export type PmsAssessorReminder = {
  id: string; // `${period}:${assessorId}`
  period: string;
  assessorId: string;
  assessorName: string;
  pendingCount: number;
  dueDate: string; // YYYY-MM-DD (typically 10th of next month)
  message: string;
  sentBy: string;
  sentAt: string;
};

export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return localMonth();
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The month (YYYY-MM) of a date in local time — the same clock as getDate(). */
export function localMonth(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function getDefaultDueDateForPeriod(period: string): string {
  const nextMonth = shiftMonth(period, 1);
  return `${nextMonth}-10`;
}

export function getDefaultAssessmentPeriod(now = new Date()): string {
  const currentMonth = localMonth(now);
  // Between 1st and 10th of the month, assessors evaluate the previous month
  if (now.getDate() <= 10) {
    return shiftMonth(currentMonth, -1);
  }
  return currentMonth;
}

export function isPeriodOpenForAssessor(period: string, now = new Date()): boolean {
  const currentMonth = localMonth(now);
  if (period >= currentMonth) return true;
  // Previous month remains open during 1st–10th of current month
  if (now.getDate() <= 10 && period === shiftMonth(currentMonth, -1)) {
    return true;
  }
  return false;
}

export function inferDefaultTier(kind: 'USER' | 'WORKER' | 'DRIVER', designation: string, systemRole?: string): PmsTier {
  if (systemRole === 'ADMIN' || systemRole === 'DIRECTOR') return 'ABOVE_SUPERVISOR';
  const d = designation.toLowerCase();
  if (
    kind === 'USER' ||
    d.includes('supervisor') ||
    d.includes('engineer') ||
    d.includes('manager') ||
    d.includes('head') ||
    d.includes('officer') ||
    d.includes('accountant') ||
    d.includes('coordinator')
  ) {
    return 'ABOVE_SUPERVISOR';
  }
  return 'BELOW_SUPERVISOR';
}
