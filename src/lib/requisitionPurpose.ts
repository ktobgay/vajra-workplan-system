const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Whether a requisition's "For" names this work item — exactly, or one
 * containing the other (so "False Ceiling" names "False Ceiling work"), with
 * both at least 4 characters so a stray short word doesn't match everything.
 */
export function purposeNamesWorkItem(purpose: string, workItem: string): 'exact' | 'contains' | null {
  const p = normalize(purpose);
  const w = normalize(workItem);
  if (p === w) return 'exact';
  if (p.length >= 4 && w.length >= 4 && (w.includes(p) || p.includes(w))) return 'contains';
  return null;
}

/** The work items followed by any requisition "For" not already one of them (each once). */
export function workDescriptionWithPurposes(workItems: string[], purposes: (string | null)[]): string[] {
  const lines = [...workItems];
  for (const raw of purposes) {
    const purpose = (raw ?? '').trim();
    if (purpose && !lines.some((l) => purposeNamesWorkItem(purpose, l))) lines.push(purpose);
  }
  return lines;
}
