// Workers with a recurring, day-to-day-identical duty (the office
// drivers, the cooks, someone permanently transferred, a joint-venture
// assignment) — nobody files an Agenda 2 entry for these, so unlike every
// other row on the roster this content is fixed rather than pulled from the
// Work Plan. Rendered as its own block on the Work Distribution PDF, after
// the real dispatched groups and before "Not yet assigned"/long-leave.
// Matched against Worker Master Data by exact name — if a name here is
// renamed or removed in Master Data, that person silently drops out of this
// block (same fragility as the org-node name lookups in lib/org.ts).
export type StandingAssignmentGroup = {
  workerNames: string[];
  // Site Location + Work Description merged into one cell, spanning the
  // whole group.
  combinedLines: string[];
  // Vehicle plate shown in that one person's own Driver cell, not merged
  // with groupmates. Anyone in the group without an entry here falls back
  // to a blank cell (or shares one with adjacent blank/uniform-text
  // groupmates — see the run-merging in pdf-template-distribution.ts).
  driverPlates?: Record<string, string>;
  // A single driver-cell value shared (rowspan-merged) by everyone in the
  // group who has no individual plate above, e.g. "--NA--".
  uniformDriver?: string;
  // Tendrel Wangdi's case: the whole row is one merged cell — Driver +
  // Site Location + Work Description all collapse into `combinedLines`.
  mergeDriverIntoText?: boolean;
};

export const STANDING_ASSIGNMENT_GROUPS: StandingAssignmentGroup[] = [
  {
    workerNames: ['Bhakta Prasad Rai', 'Sonam Chophel', 'Pema Thinley'],
    combinedLines: ['Responsible for any site locals', 'Pick and drop of workers'],
    driverPlates: { 'Pema Thinley': 'BP-1-F4105' },
  },
  {
    workerNames: ['Phuntsho Dorji', 'Cheychey'],
    combinedLines: ['Kitchen'],
    uniformDriver: '--NA--',
  },
  {
    workerNames: ['Tendrel Wangdi'],
    combinedLines: ['Transfer to VCSC-1'],
    mergeDriverIntoText: true,
  },
  {
    workerNames: ['Jigme Dorji', 'Tul Bahadur Chuwan'],
    combinedLines: ['RV-JV project'],
    driverPlates: { 'Jigme Dorji': 'BP-2-B1972', 'Tul Bahadur Chuwan': 'BP-2-A3678' },
  },
];
