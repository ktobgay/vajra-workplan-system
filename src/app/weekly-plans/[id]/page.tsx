'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { isoDay } from '@/lib/weeklyPlanShared';

/** Old links to one plan open the Weekly Plan page on that plan's week. */
export default function WeeklyPlanLink({ params }: { params: { id: string } }) {
  const router = useRouter();
  useEffect(() => {
    fetch(`/api/weekly-plans/${params.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((p) => router.replace(p ? `/weekly-plans?date=${isoDay(p.weekStart)}` : '/weekly-plans'));
  }, [params.id, router]);
  return <p>Loading…</p>;
}
