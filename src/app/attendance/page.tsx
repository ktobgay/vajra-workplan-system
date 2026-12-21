'use client';

import { useEffect, useState, useCallback } from 'react';
import { DateField, MonthField } from '@/components/DateField';
import { useSession } from 'next-auth/react';
import { useAccess } from '@/lib/useAccess';
import { CalendarDatePicker } from '@/components/CalendarDatePicker';
import type { CurrentAttendeeStatus } from '@/lib/attendance';

type AttendeeStatus = CurrentAttendeeStatus;
type AttendeeRow = { id: string; name: string; designation: string | null; userId: string | null; status: AttendeeStatus; remark: string | null };
type PlanRow = { id: string; meetingDate: string; attendees: AttendeeRow[] };

const STATUS_LABELS: Record<AttendeeStatus, string> = {
  PRESENT: 'Present',
  ABSENT: 'Absent',
  LEAVE: 'Leave',
  ON_TOUR: 'On Tour',
};

// A Work Plan is made the day before the work it covers; its attendee list
// records the meeting day's attendance — the plan dated D+1 is attendance for D.
function attendanceDay(meetingDate: string) {
  const d = new Date(`${meetingDate.slice(0, 10)}T00:00:00Z`);
  return new Date(d.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function formatDate(d: string) {
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', weekday: 'long' }).format(new Date(d));
}

export default function AttendancePage() {
  const { data: session } = useSession();
  const { has } = useAccess();
  const role = (session?.user as any)?.role;
  const isAdmin = has('attendanceLog', role === 'ADMIN');

  const [plans, setPlans] = useState<PlanRow[] | null>(null);
  const [error, setError] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [search, setSearch] = useState('');
  const [exportMonth, setExportMonth] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/attendance');
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to load attendance.');
      setPlans([]);
      return;
    }
    setError('');
    setPlans(await res.json());
  }, []);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  if (!isAdmin) {
    return <div className="card">Only the Admin (IT Officer) account can view attendance.</div>;
  }

  if (plans === null) return <p>Loading…</p>;

  if (error) {
    return (
      <div className="card" style={{ borderColor: '#b03434', color: '#b03434' }}>
        {error}
      </div>
    );
  }

  const availableDates = new Set(plans.map((p) => attendanceDay(p.meetingDate)));
  const effectiveDate = dateFilter || (plans[0] ? attendanceDay(plans[0].meetingDate) : '');
  const plan = plans.find((p) => attendanceDay(p.meetingDate) === effectiveDate) || null;

  const rows = plan
    ? plan.attendees.filter((a) => {
        const q = search.trim().toLowerCase();
        if (!q) return true;
        return a.name.toLowerCase().includes(q) || (a.designation || '').toLowerCase().includes(q);
      })
    : [];

  const counts = (plan?.attendees || []).reduce(
    (acc, a) => {
      acc[a.status] = (acc[a.status] || 0) + 1;
      return acc;
    },
    {} as Record<AttendeeStatus, number>
  );

  const effectiveMonth = exportMonth || effectiveDate.slice(0, 7) || '';

  return (
    <div>
      <h1>Attendance</h1>

      {plans.length === 0 ? (
        <div className="card">
          <p style={{ color: 'var(--text-muted)' }}>No Work Plans yet.</p>
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className="field" style={{ maxWidth: 240 }}>
              <label>Day</label>
              <CalendarDatePicker value={effectiveDate} onChange={(v) => setDateFilter(v || effectiveDate)} availableDates={availableDates} />
            </div>
            <div className="field" style={{ maxWidth: 280 }}>
              <label>Search</label>
              <input placeholder="Name or designation…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <div className="field" style={{ maxWidth: 200 }}>
              <label>Export month</label>
              <MonthField value={effectiveMonth} onChange={setExportMonth} />
            </div>
            <a className="btn btn-secondary" href={`/api/attendance/export?month=${effectiveMonth}&format=xlsx`} style={{ marginBottom: 1 }}>
              Export Excel
            </a>
            <a className="btn btn-secondary" href={`/api/attendance/export?month=${effectiveMonth}&format=pdf`} style={{ marginBottom: 1 }}>
              Export PDF
            </a>
          </div>

          {plan && (
            <div className="card">
              <h3 style={{ marginTop: 0, marginBottom: 2 }}>{formatDate(`${effectiveDate}T00:00:00`)}</h3>
              <div className="meta" style={{ marginBottom: 10 }}>From the Work Plan of {formatDate(plan.meetingDate)}</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                <span className="tag tag-published">Present: {counts.PRESENT || 0}</span>
                <span className="tag tag-draft">Absent: {counts.ABSENT || 0}</span>
                <span className="tag tag-draft">Leave: {counts.LEAVE || 0}</span>
                <span className="tag tag-draft">On Tour: {counts.ON_TOUR || 0}</span>
                <span className="meta" style={{ padding: '4px 0' }}>· {plan.attendees.length} total</span>
              </div>
              <table className="plan-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th style={{ width: 170 }}>Status</th>
                    <th>Remark</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id}>
                      <td>
                        {a.name}
                        {a.designation ? `, ${a.designation}` : ''}
                      </td>
                      <td>
                        <span className={`tag ${a.status === 'PRESENT' ? 'tag-published' : 'tag-draft'}`}>{STATUS_LABELS[a.status]}</span>
                      </td>
                      <td>{a.remark || <span className="meta">—</span>}</td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={3} style={{ color: 'var(--text-muted)' }}>
                        No attendees match that search.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
