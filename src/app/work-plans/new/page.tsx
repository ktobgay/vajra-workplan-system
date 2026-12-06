'use client';

import { useEffect, useState } from 'react';
import { DateField, MonthField } from '@/components/DateField';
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

  // Project name defaults to the site you signed in to (VCSC-1 / VCSC-2).
  const sessionSite = (session?.user as any)?.site as string | undefined;
  useEffect(() => {
    if (!sessionSite) return;
    fetch('/api/sites')
      .then((r) => r.json())
      .then((list: { key: string; label: string }[]) => {
        const label = list.find((x) => x.key === sessionSite)?.label;
        if (label) setForm((f) => (f.projectName === 'VCSC-2' ? { ...f, projectName: label } : f));
      })
      .catch(() => {});
  }, [sessionSite]);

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
            <DateField value={form.meetingDate} onChange={(v) => v && setForm({ ...form, meetingDate: v })} />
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
          {error && <p style={{ color: '#b03434', fontSize: 13 }}>{error}</p>}
          <button className="btn btn-primary" disabled={saving}>
            {saving ? 'Creating…' : 'Create Work Plan'}
          </button>
        </form>
      </div>
    </div>
  );
}
