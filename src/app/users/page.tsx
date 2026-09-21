'use client';

import { useEffect, useState, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { PIU_ROLE_OPTIONS, piuRoleLabel } from '@/lib/piuRoles';

type User = {
  id: string;
  name: string;
  email: string;
  designation: string | null;
  systemRole: 'ADMIN' | 'DIRECTOR' | 'STAFF';
  piuRole: string | null;
  customPiuRoleId: string | null;
  customPiuRole: { id: string; label: string } | null;
  salaryPerDay: number | null;
  active: boolean;
};
type CustomPiuRole = { id: string; label: string; _count: { users: number } };

// Edit-row dropdown value: '' (not PIU), a built-in PiuRole enum value, or
// 'custom:<id>' for an Admin-defined role.
function piuSelectValue(u: Pick<User, 'piuRole' | 'customPiuRoleId'>) {
  return u.customPiuRoleId ? `custom:${u.customPiuRoleId}` : u.piuRole || '';
}

const ROLE_HELP: Record<User['systemRole'], string> = {
  ADMIN: 'Manages users, org chart, and branding.',
  DIRECTOR: 'Sees/approves everything, can open new Work Plans & Work Distributions, assign SOD.',
  STAFF: 'Everyone else — what they can fill in comes from being made head of a unit/section/division under "Org Chart & Heads".',
};

export default function UsersPage() {
  const { data: session } = useSession();
  const role = (session?.user as any)?.role;
  const isAdmin = role === 'ADMIN';

  const [users, setUsers] = useState<User[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', email: '', password: '', designation: '', systemRole: 'STAFF' as User['systemRole'] });
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [customRoles, setCustomRoles] = useState<CustomPiuRole[]>([]);
  const [newRole, setNewRole] = useState('');

  const loadRoles = useCallback(async () => {
    const res = await fetch('/api/piu-roles');
    if (res.ok) setCustomRoles(await res.json());
  }, []);

  const load = useCallback(async () => {
    const [res] = await Promise.all([fetch('/api/users?all=1'), loadRoles()]);
    if (res.ok) setUsers(await res.json());
  }, [loadRoles]);

  async function addRole(e: React.FormEvent) {
    e.preventDefault();
    if (!newRole.trim()) return;
    setError('');
    const res = await fetch('/api/piu-roles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: newRole }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to add PIU role.');
      return;
    }
    setNewRole('');
    await loadRoles();
  }

  async function renameRole(r: CustomPiuRole) {
    const name = prompt('Rename this PIU role:', r.label);
    if (!name || !name.trim() || name.trim() === r.label) return;
    setError('');
    const res = await fetch(`/api/piu-roles/${r.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: name }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to rename.');
      return;
    }
    await load();
  }

  async function deleteRole(r: CustomPiuRole) {
    const note = r._count.users > 0 ? ` ${r._count.users} user(s) tagged with it will become "Not PIU staff".` : '';
    if (!confirm(`Delete the PIU role "${r.label}"?${note}`)) return;
    await fetch(`/api/piu-roles/${r.id}`, { method: 'DELETE' });
    await load();
  }

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  if (!isAdmin) {
    return (
      <div className="card">
        Only the Admin (IT Officer) account can create or manage employee logins. Ask Admin to add
        your unit/section/division's staff here.
      </div>
    );
  }

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    const res = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    });
    setSaving(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to create user.');
      return;
    }
    setForm({ name: '', email: '', password: '', designation: '', systemRole: 'STAFF' });
    await load();
  }

  async function toggleActive(u: User) {
    await fetch(`/api/users/${u.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: !u.active }),
    });
    await load();
  }

  async function deleteUser(u: User) {
    if (!confirm(`Permanently delete ${u.name}'s login? This cannot be undone.`)) return;
    setError('');
    const res = await fetch(`/api/users/${u.id}`, { method: 'DELETE' });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to delete user.');
      return;
    }
    await load();
  }

  async function saveEdit(
    id: string,
    data: {
      name: string;
      designation: string;
      systemRole: User['systemRole'];
      piuRole: string;
      salaryPerDay: string;
      password: string;
    }
  ) {
    setError('');
    const body: Record<string, any> = {
      name: data.name,
      designation: data.designation,
      systemRole: data.systemRole,
      // '' | built-in enum value | 'custom:<id>' — see piuSelectValue.
      piuRole: data.piuRole.startsWith('custom:') ? null : data.piuRole || null,
      customPiuRoleId: data.piuRole.startsWith('custom:') ? data.piuRole.slice(7) : null,
      salaryPerDay: data.salaryPerDay === '' ? null : Number(data.salaryPerDay),
    };
    if (data.password.trim()) body.password = data.password.trim();
    const res = await fetch(`/api/users/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to save changes.');
      return;
    }
    setEditingId(null);
    await load();
  }

  const filteredUsers = users.filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
  });

  return (
    <div className="wide-page">
      <h1>Users</h1>
      <p style={{ color: 'var(--text-muted)', fontSize: 13.5 }}>
        Create a login for each employee here. Once created, go to{' '}
        <a href="/org" style={{ textDecoration: 'underline' }}>
          Org Chart &amp; Heads
        </a>{' '}
        to make them head of their unit/section/division — that's what lets them fill in their own
        Daily Work Distribution row and Work Distribution groups instead of Admin doing it for
        everyone.
      </p>

      <div className="card">
        <h3>Add an employee login</h3>
        <form onSubmit={createUser} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Name</label>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Email (login)</label>
            <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Temporary Password</label>
            <input
              type="text"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder="They should change this after first login"
              required
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Designation</label>
            <input value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} placeholder='e.g. "CE", "OA(Admin)"' />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>System Role</label>
            <select value={form.systemRole} onChange={(e) => setForm({ ...form, systemRole: e.target.value as User['systemRole'] })}>
              <option value="STAFF">Staff</option>
              <option value="DIRECTOR">Director</option>
              <option value="ADMIN">Admin</option>
            </select>
          </div>
          <button className="btn btn-primary" disabled={saving}>
            {saving ? 'Creating…' : 'Create login'}
          </button>
        </form>
        <p className="locked-note" style={{ marginTop: 10 }}>
          {ROLE_HELP[form.systemRole]}
        </p>
        {error && <p style={{ color: '#b03434', fontSize: 13 }}>{error}</p>}
      </div>

      <div className="card">
        <h3>PIU roles</h3>
        <p className="locked-note" style={{ marginTop: 0 }}>
          Director, Engineer, Admin/Finance CSS &amp; Store and Driver/Operator are built in. Add any other PIU
          role here — it becomes selectable per user below and prints as its own row in Section B (PIU
          Expenditure) of the Daily Work Report (headcount × salary/day).
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          {customRoles.length === 0 && <span className="meta">No custom PIU roles yet.</span>}
          {customRoles.map((r) => (
            <span key={r.id} className="tag tag-draft" style={{ gap: 8 }}>
              {r.label} · {r._count.users}
              <button type="button" title="Rename" onClick={() => renameRole(r)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: 0 }}>
                ✎
              </button>
              <button type="button" title="Delete" onClick={() => deleteRole(r)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: 0, fontWeight: 700 }}>
                ×
              </button>
            </span>
          ))}
        </div>
        <form onSubmit={addRole} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input placeholder="New PIU role, e.g. Surveyor" value={newRole} onChange={(e) => setNewRole(e.target.value)} style={{ minWidth: 220 }} />
          <button className="btn btn-primary" disabled={!newRole.trim()}>
            + Add PIU role
          </button>
        </form>
      </div>

      <div className="field" style={{ maxWidth: 320 }}>
        <label>Search</label>
        <input
          type="text"
          placeholder="Search by name or email…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="card">
        <div className="table-scroll">
        <table className="plan-table">
          <thead>
            <tr>
              <th style={{ width: 64, whiteSpace: 'nowrap' }}>Sl. No.</th>
              <th>Name</th>
              <th>Email</th>
              <th>Designation</th>
              <th>Role</th>
              <th>PIU Role</th>
              <th>Salary/Day</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {filteredUsers.map((u, i) =>
              editingId === u.id ? (
                <EditRow key={u.id} slNo={i + 1} customRoles={customRoles} user={u} onCancel={() => setEditingId(null)} onSave={(data) => saveEdit(u.id, data)} />
              ) : (
                <tr key={u.id} style={{ opacity: u.active ? 1 : 0.5 }}>
                  <td>{i + 1}</td>
                  <td>{u.name}</td>
                  <td>{u.email}</td>
                  <td>{u.designation || '—'}</td>
                  <td>{u.systemRole}</td>
                  <td>
                    {u.customPiuRole ? (
                      <span className="tag tag-draft">{u.customPiuRole.label}</span>
                    ) : u.piuRole ? (
                      <span className="tag tag-draft">{piuRoleLabel(u.piuRole)}</span>
                    ) : (
                      <span className="meta">—</span>
                    )}
                  </td>
                  <td>{u.salaryPerDay != null ? u.salaryPerDay.toLocaleString() : '—'}</td>
                  <td>{u.active ? 'Active' : 'Deactivated'}</td>
                  <td style={{ display: 'flex', gap: 6 }}>
                    <button className="icon-btn" title="Edit" onClick={() => setEditingId(u.id)}>
                      ✎
                    </button>
                    <button className="icon-btn" title={u.active ? 'Deactivate' : 'Reactivate'} onClick={() => toggleActive(u)}>
                      {u.active ? '⏸' : '▶'}
                    </button>
                    <button className="icon-btn" title="Delete permanently" onClick={() => deleteUser(u)}>
                      ×
                    </button>
                  </td>
                </tr>
              )
            )}
            {filteredUsers.length === 0 && (
              <tr>
                <td colSpan={9} style={{ color: 'var(--text-muted)' }}>
                  {users.length === 0 ? 'None yet.' : 'No users match your search.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}

function EditRow({
  slNo,
  customRoles,
  user,
  onCancel,
  onSave,
}: {
  slNo: number;
  customRoles: CustomPiuRole[];
  user: User;
  onCancel: () => void;
  onSave: (data: {
    name: string;
    designation: string;
    systemRole: User['systemRole'];
    piuRole: string;
    salaryPerDay: string;
    password: string;
  }) => void;
}) {
  const [name, setName] = useState(user.name);
  const [designation, setDesignation] = useState(user.designation || '');
  const [systemRole, setSystemRole] = useState(user.systemRole);
  const [piuRole, setPiuRole] = useState(piuSelectValue(user));
  const [salaryPerDay, setSalaryPerDay] = useState(user.salaryPerDay != null ? String(user.salaryPerDay) : '');
  const [password, setPassword] = useState('');

  return (
    <tr>
      <td>{slNo}</td>
      <td>
        <input value={name} onChange={(e) => setName(e.target.value)} style={{ width: '100%' }} />
      </td>
      <td className="meta">{user.email}</td>
      <td>
        <input value={designation} onChange={(e) => setDesignation(e.target.value)} style={{ width: '100%' }} />
      </td>
      <td>
        <select value={systemRole} onChange={(e) => setSystemRole(e.target.value as User['systemRole'])}>
          <option value="STAFF">Staff</option>
          <option value="DIRECTOR">Director</option>
          <option value="ADMIN">Admin</option>
        </select>
      </td>
      <td>
        <select value={piuRole} onChange={(e) => setPiuRole(e.target.value)} style={{ width: 150 }}>
          <option value="">Not PIU staff</option>
          {PIU_ROLE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
          {customRoles.map((r) => (
            <option key={r.id} value={`custom:${r.id}`}>
              {r.label}
            </option>
          ))}
        </select>
      </td>
      <td>
        <input
          type="number"
          min={0}
          placeholder="Nu./day"
          value={salaryPerDay}
          onChange={(e) => setSalaryPerDay(e.target.value)}
          style={{ width: 90 }}
        />
      </td>
      <td>
        <input
          type="text"
          placeholder="Reset password (optional)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{ width: '100%' }}
        />
      </td>
      <td style={{ display: 'flex', gap: 6 }}>
        <button
          className="btn btn-primary"
          style={{ padding: '6px 10px' }}
          onClick={() => onSave({ name, designation, systemRole, piuRole, salaryPerDay, password })}
        >
          Save
        </button>
        <button className="btn btn-secondary" style={{ padding: '6px 10px' }} onClick={onCancel}>
          Cancel
        </button>
      </td>
    </tr>
  );
}
