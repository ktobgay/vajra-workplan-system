'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { BoqRow, EntryRow } from '@/lib/workDoneTypes';

export type ProjectOption = { id: string; name: string; items: number };
export type ProjectRecord = { project: { id: string; name: string }; manage: boolean; items: BoqRow[]; entries: EntryRow[] };

/** The chosen project (kept in the address as ?project=) and its BOQ with every measurement. */
export function useProjectRecord() {
  const [projects, setProjects] = useState<ProjectOption[] | null>(null);
  const [projectId, setId] = useState('');
  const [record, setRecord] = useState<ProjectRecord | null>(null);
  const [error, setError] = useState('');

  const current = useRef('');
  current.current = projectId;

  const get = useCallback(async (url: string) => {
    const res = await fetch(url, { cache: 'no-store' }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    if (!res?.ok) {
      setError(d?.error || 'Could not load. Check the internet and try again.');
      return null;
    }
    return d;
  }, []);
  const load = useCallback(async () => {
    if (!projectId) return;
    const d = await get(`/api/work-done?projectId=${projectId}`);
    // Another project may have been picked while this one loaded.
    if (d && current.current === projectId) setRecord(d);
  }, [get, projectId]);

  useEffect(() => {
    get('/api/work-done').then((d) => {
      if (!d) return;
      const list: ProjectOption[] = d.projects;
      setProjects(list);
      const asked = new URLSearchParams(window.location.search).get('project');
      setId((list.find((p) => p.id === asked) ?? list.find((p) => p.items > 0) ?? list[0])?.id ?? '');
    });
  }, [get]);
  useEffect(() => {
    setRecord(null);
    load();
  }, [load]);

  const pick = (id: string) => {
    setError('');
    setId(id);
    const q = new URLSearchParams(window.location.search);
    q.set('project', id);
    window.history.replaceState(null, '', `?${q}`);
  };
  return { projects, projectId, pick, record: record?.project.id === projectId ? record : null, load, error, setError };
}

export function ProjectPicker({ projects, value, onPick }: { projects: ProjectOption[]; value: string; onPick: (id: string) => void }) {
  return (
    <label className="wd-project">
      Project
      <select value={value} onChange={(e) => onPick(e.target.value)}>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.items ? `${p.items} BOQ item${p.items === 1 ? '' : 's'}` : 'no BOQ yet'})
          </option>
        ))}
      </select>
    </label>
  );
}
