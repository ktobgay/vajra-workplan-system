'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { buildOrgColorMap } from '@/lib/orgColors';

type Node = {
  id: string;
  name: string;
  type: string;
  heads: { id: string; name: string }[];
  children: Node[];
};
type UserOpt = { id: string; name: string; designation: string | null };

export default function OrgPage() {
  const { data: session } = useSession();
  const [tree, setTree] = useState<Node[]>([]);
  const [users, setUsers] = useState<UserOpt[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const role = (session?.user as any)?.role;
  const canEdit = role === 'ADMIN' || role === 'DIRECTOR';
  const colorMap = useMemo(() => buildOrgColorMap(tree), [tree]);

  async function load() {
    const res = await fetch('/api/org');
    if (res.ok) setTree(await res.json());
  }

  useEffect(() => {
    load();
    fetch('/api/users').then((r) => r.json()).then((d) => setUsers(Array.isArray(d) ? d : []));
  }, []);

  async function addHead(nodeId: string, userId: string) {
    if (!userId) return;
    await fetch(`/api/org/nodes/${nodeId}/heads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    load();
  }

  async function removeHead(nodeId: string, userId: string) {
    await fetch(`/api/org/nodes/${nodeId}/heads/${userId}`, { method: 'DELETE' });
    load();
  }

  function toggle(nodeId: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }

  function renderNode(n: Node, depth: number) {
    const hasChildren = n.children.length > 0;
    const isOpen = expanded.has(n.id);
    const headIds = new Set(n.heads.map((h) => h.id));
    const color = colorMap[n.id];

    return (
      <div key={n.id} style={{ marginLeft: depth * 24, marginBottom: 8 }}>
        <div className="node-block" style={color ? { borderLeftColor: color } : undefined}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              {hasChildren ? (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => toggle(n.id)}
                  title={isOpen ? 'Collapse' : 'Expand'}
                  style={{ transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s var(--ease)' }}
                >
                  ›
                </button>
              ) : (
                <span style={{ width: 30, display: 'inline-block' }} />
              )}
              <div>
                {color && (
                  <span
                    title="Section color"
                    style={{
                      display: 'inline-block',
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      background: color,
                      marginRight: 7,
                    }}
                  />
                )}
                <strong>{n.name}</strong> <span className="meta">({n.type})</span>
                {hasChildren && (
                  <span className="meta" style={{ marginLeft: 8 }}>
                    {n.children.length} {n.children[0]?.type === 'UNIT' ? 'unit(s)' : 'section(s)'}
                  </span>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {n.heads.length === 0 && <span className="meta">No head (falls back to parent)</span>}
                {n.heads.map((h) => (
                  <span key={h.id} className="tag tag-draft" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {h.name}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => removeHead(n.id, h.id)}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: 0, fontWeight: 700 }}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
              {canEdit && (
                <select value="" onChange={(e) => addHead(n.id, e.target.value)}>
                  <option value="">+ Add a head…</option>
                  {users
                    .filter((u) => !headIds.has(u.id))
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                </select>
              )}
            </div>
          </div>
        </div>
        {hasChildren && isOpen && n.children.map((c) => renderNode(c, depth + 1))}
      </div>
    );
  }

  return (
    <div>
      <h1>Org Chart & Heads</h1>
      <p style={{ color: 'var(--text-muted)', fontSize: 13.5 }}>
        Assign who fills Agenda 2 (Daily Work Distribution) for each unit/section — a node can have
        more than one head. If a unit has no head, its section head fills it instead automatically —
        and if the section also has no head, it falls back to the division head. Click the arrow to
        expand a division into its sections/units.
      </p>
      {tree.map((n) => renderNode(n, 0))}
    </div>
  );
}
