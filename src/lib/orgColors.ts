// Section color coding — user-specified per named Section (or, for R&D, the
// whole Division since it has no Section level beneath it). Units inherit
// their nearest colored ancestor's color. Matched by name *prefix* rather
// than exact equality since some real org node names carry a parenthetical
// suffix (e.g. "R&D Lead (Innovation & Development Activities)").
export const SECTION_COLOR_RULES: { match: string; color: string }[] = [
  { match: 'Fabrication & Production Section', color: '#bf9000' }, // dark yellow 2
  { match: 'Technical Service Section', color: '#ff0000' }, // red
  { match: 'R&D Lead', color: '#ff8eb9' },
  { match: 'Tools & Equipment Section', color: '#666666' }, // dark grey 3
  { match: 'Store & Procurement Section', color: '#00b050' },
  { match: 'Training & Apprenticeship Section', color: '#7030a0' },
  { match: 'Facility & Service Section', color: '#0070c0' },
];

export function colorForName(name: string): string | undefined {
  return SECTION_COLOR_RULES.find((r) => name.startsWith(r.match))?.color;
}

type MinimalNode = { id: string; name: string; children?: MinimalNode[] };

/** Walks a full org tree (roots -> children) and returns a map of every node
 * id to the color of itself or its nearest colored ancestor. Nodes under an
 * uncolored branch (e.g. divisions/sections not in SECTION_COLOR_RULES) get
 * no entry — callers should fall back to their default styling. */
export function buildOrgColorMap(tree: MinimalNode[]): Record<string, string> {
  const map: Record<string, string> = {};
  function walk(node: MinimalNode, inherited: string | undefined) {
    const own = colorForName(node.name) ?? inherited;
    if (own) map[node.id] = own;
    (node.children || []).forEach((c) => walk(c, own));
  }
  tree.forEach((n) => walk(n, undefined));
  return map;
}

/** White or near-black text, whichever reads better on the given hex
 * background — used when a section color is applied as a fill (e.g. a table
 * header) rather than just an accent border/dot, since some section colors
 * (the pink, the gold) are too light for white text. */
export function readableTextColor(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? '#211a13' : '#ffffff';
}
