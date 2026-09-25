'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { toLocalISODate } from '@/lib/format';

export default function NewWorkPlanPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const [form, setForm] = useState(() => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return {
      projectName: 'VCSC-2',
      meetingDate: toLocalISODate(tomorrow),
      startTime: '',
      endTime: '',
      venue: '',
    };
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [canCreate, setCanCreate] = useState<boolean | null>(null);

  useEffect(() => {
    if (!session?.user) return;
    fetch('/api/org/can-open-work-plan')
      .then((r) => r.json())
      .then((d) => setCanCreate(!!d?.allowed))
      .catch(() => setCanCreate(false));
  }, [session?.user]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    // sodDate is today, in the browser's own local time — this is who's
    // actually filling the plan in, and the SOD rotation should be resolved
    // against that, not against the future work date being planned for.
    const sodDate = toLocalISODate(new Date());
    const res = await fetch('/api/work-plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, sodDate }),
    });
    setSaving(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to create work plan.');
      return;
    }
    const plan = await res.json();
    router.push(`/work-plans/${plan.id}`);
  }

  if (canCreate === null) return <p>Loading…</p>;

  if (!canCreate) {
    return (
      <div className="card">
        Only Admin, Director, or the head of Project Engineer (Project Execution) / Project Coordinator
        (Documentation &amp; Reporting) can open a new Work Plan. Ask one of them to open today's plan.
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 520 }}>
      <h1>New Work Plan</h1>
      <div className="card">
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>Project Name</label>
            <input value={form.projectName} onChange={(e) => setForm({ ...form, projectName: e.target.value })} />
          </div>
          <div className="field">
            <label>Work Date (the day this plan covers)</label>
            <input type="date" value={form.meetingDate} onChange={(e) => setForm({ ...form, meetingDate: e.target.value })} required />
            <p className="locked-note" style={{ marginTop: 4, marginBottom: 0 }}>
              Defaults to tomorrow, since the plan you fill in today is normally for the next day's work.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 12 }}>
            <div className="field" style={{ flex: 1 }}>
              <label>Start Time</label>
              <input type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label>End Time</label>
              <input type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
            </div>
          </div>
          <div className="field">
            <label>Venue</label>
            <input value={form.venue} onChange={(e) => setForm({ ...form, venue: e.target.value })} />
          </div>
          <p className="locked-note" style={{ marginBottom: 14 }}>
            The Supervisor(s) on Duty are assigned automatically from today's slot in the weekly SOD rotation (set
            up under Master Data → SOD Rotation) — today's SOD is who's filling this plan in, regardless of which
            future date it covers. You can add or remove them from the plan afterwards if needed.
          </p>
          {error && <p style={{ color: '#b03434', fontSize: 13 }}>{error}</p>}
          <button className="btn btn-primary" disabled={saving}>
            {saving ? 'Creating…' : 'Create Work Plan'}
          </button>
        </form>
      </div>
    </div>
  );
}
