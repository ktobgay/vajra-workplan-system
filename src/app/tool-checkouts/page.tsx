'use client';

import { useEffect, useState } from 'react';

type CheckoutRow = {
  id: string;
  returned: boolean;
  quantityUsed: number;
  tool: { id: string; name: string; quantity: number | null; unit: string | null };
  group: {
    id: string;
    orgNode: { id: string; name: string };
    workDistribution: { id: string; distributionDate: string };
  };
};

export default function ToolCheckoutsPage() {
  const [rows, setRows] = useState<CheckoutRow[] | null>(null);
  const [error, setError] = useState('');
  const [onlyOutstanding, setOnlyOutstanding] = useState(true);

  const load = async () => {
    const res = await fetch('/api/tool-checkouts');
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to load tool checkouts.');
      setRows([]);
      return;
    }
    setError('');
    setRows(await res.json());
  };

  useEffect(() => {
    load();
  }, []);

  async function toggleReturned(row: CheckoutRow) {
    const res = await fetch(
      `/api/work-distributions/${row.group.workDistribution.id}/groups/${row.group.id}/tools/${row.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ returned: !row.returned }),
      }
    );
    if (res.ok) await load();
  }

  if (rows === null) return <p>Loading…</p>;

  const visible = onlyOutstanding ? rows.filter((r) => !r.returned) : rows;

  return (
    <div>
      <h1>Tool Checkouts</h1>
      <p style={{ color: 'var(--text-muted)', fontSize: 13.5 }}>
        Every Tools &amp; Equipment checkout across all units and days, for the Store &amp; Procurement Section to
        confirm as returned.
      </p>

      {error && (
        <div className="card" style={{ borderColor: '#b03434', color: '#b03434' }}>
          {error}
        </div>
      )}

      {!error && (
        <>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5, marginBottom: 12 }}>
            <input type="checkbox" checked={onlyOutstanding} onChange={(e) => setOnlyOutstanding(e.target.checked)} />
            Only show outstanding (not yet returned)
          </label>

          <div className="card">
            <div className="table-scroll">
              <table className="plan-table">
                <thead>
                  <tr>
                    <th>Tool / Equipment</th>
                    <th>Qty Taken</th>
                    <th>Checked out by</th>
                    <th>Date</th>
                    <th>Returned</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => (
                    <tr key={r.id} style={{ opacity: r.returned ? 0.6 : 1 }}>
                      <td>{r.tool.name}</td>
                      <td className="meta">
                        {r.quantityUsed}
                        {r.tool.unit ? ` ${r.tool.unit}` : ''}
                        {r.tool.quantity != null ? ` of ${r.tool.quantity}` : ''}
                      </td>
                      <td>{r.group.orgNode.name}</td>
                      <td>
                        {new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(
                          new Date(r.group.workDistribution.distributionDate)
                        )}
                      </td>
                      <td>
                        <button className="btn btn-secondary" type="button" onClick={() => toggleReturned(r)}>
                          {r.returned ? '✓ Returned' : 'Mark returned'}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {visible.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ color: 'var(--text-muted)' }}>
                        {onlyOutstanding ? 'Nothing outstanding.' : 'No checkouts yet.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
