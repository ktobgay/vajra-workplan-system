'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';

type Brand = {
  companyName: string;
  dailyReportSiteLabel: string;
  colorPrimaryGreen: string;
  colorPrimaryBrown: string;
  colorSecondary1: string;
  colorSecondary2: string;
  colorSecondary3: string;
  colorSecondary4: string;
};

export default function BrandingPage() {
  const { data: session } = useSession();
  const [brand, setBrand] = useState<Brand | null>(null);
  const [saved, setSaved] = useState(false);
  const role = (session?.user as any)?.role;

  useEffect(() => {
    fetch('/api/settings/branding')
      .then((r) => r.json())
      .then(setBrand);
  }, []);

  async function save() {
    if (!brand) return;
    const res = await fetch('/api/settings/branding', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(brand),
    });
    if (res.ok) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    }
  }

  if (!brand) return <p>Loading…</p>;
  if (role !== 'ADMIN') {
    return <div className="card">Only the Admin (IT Officer) account can edit branding.</div>;
  }

  const colorFields: [keyof Brand, string][] = [
    ['colorPrimaryGreen', 'Primary — Emerald Green'],
    ['colorPrimaryBrown', 'Primary — Dark Brown'],
    ['colorSecondary1', 'Secondary — Dark Forest'],
    ['colorSecondary2', 'Secondary — Soft Clay'],
    ['colorSecondary3', 'Secondary — Warm Gold'],
    ['colorSecondary4', 'Secondary — Neutral Sand'],
  ];

  return (
    <div style={{ maxWidth: 560 }}>
      <h1>Branding</h1>
      <div className="card">
        <h3>Company Name (shown on PDF header)</h3>
        <input
          value={brand.companyName}
          onChange={(e) => setBrand({ ...brand, companyName: e.target.value })}
          style={{ width: '100%', padding: 8, border: '1px solid var(--border)', borderRadius: 6 }}
        />
      </div>

      <div className="card">
        <h3>Site Label (shown on the Daily Work Report)</h3>
        <p className="meta">e.g. "Vajra Construction &amp; Service Center - 2" — printed as the second header line and folded into the form code.</p>
        <input
          value={brand.dailyReportSiteLabel}
          onChange={(e) => setBrand({ ...brand, dailyReportSiteLabel: e.target.value })}
          style={{ width: '100%', padding: 8, border: '1px solid var(--border)', borderRadius: 6 }}
        />
      </div>

      <div className="card">
        <h3>Color Palette</h3>
        {colorFields.map(([key, label]) => (
          <div key={key} className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <input
              type="color"
              value={brand[key]}
              onChange={(e) => setBrand({ ...brand, [key]: e.target.value })}
              style={{ width: 40, height: 32, padding: 0, border: 'none' }}
            />
            <span style={{ fontSize: 13.5 }}>
              {label} — <code>{brand[key]}</code>
            </span>
          </div>
        ))}
      </div>

      <button className="btn btn-primary" onClick={save}>
        {saved ? 'Saved ✓' : 'Save branding'}
      </button>
    </div>
  );
}
