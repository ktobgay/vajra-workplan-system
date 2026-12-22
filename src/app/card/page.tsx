import { FileText, LogIn } from 'lucide-react';
import { prisma, runWithSite } from '@/lib/prisma';
import { siteDatabaseUrl } from '@/lib/sites';
import { parseAttendanceCode } from '@/lib/attendanceQr';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ID Card · Vajra' };

type CardPerson = { name: string; eid: string | null; detail: string; active: boolean; documentsUrl: string | null };

async function findPerson(code: string): Promise<{ site: string; person: CardPerson | null } | null> {
  const parsed = parseAttendanceCode(code);
  if (!parsed || !siteDatabaseUrl(parsed.site)) return null;
  const person = await runWithSite(parsed.site, async () => {
    if (parsed.kind === 'USER') {
      const u = await prisma.user.findUnique({ where: { id: parsed.id }, select: { name: true, eid: true, designation: true, active: true, documentsUrl: true } });
      return u && { name: u.name, eid: u.eid, detail: u.designation ?? '', active: u.active, documentsUrl: u.documentsUrl };
    }
    if (parsed.kind === 'WORKER') {
      const w = await prisma.worker.findUnique({ where: { id: parsed.id }, select: { name: true, eid: true, designation: true, active: true, documentsUrl: true } });
      return w && { name: w.name, eid: w.eid, detail: w.designation, active: w.active, documentsUrl: w.documentsUrl };
    }
    const d = await prisma.driverVehicle.findUnique({ where: { id: parsed.id }, select: { driverName: true, eid: true, vehicle: true, active: true, documentsUrl: true } });
    return d && { name: d.driverName, eid: d.eid, detail: d.vehicle ?? 'Driver', active: d.active, documentsUrl: d.documentsUrl };
  });
  return { site: parsed.site, person };
}

/**
 * What someone who isn't signed in sees after scanning an ID-card QR with
 * their phone camera: who the card belongs to and, if set, a button to open
 * the person's documents (e.g. a Drive PDF of their ID and licence). Staff
 * can sign in from here to mark attendance as usual.
 */
export default async function PublicCardPage({ searchParams }: { searchParams: { c?: string } }) {
  const code = (searchParams.c ?? '').trim();
  const found = code ? await findPerson(code) : null;
  const person = found?.person ?? null;
  // Same green mark and company name as the printed ID card.
  const logo = '/branding/logo-green.png';
  const loginHref = `/login?callbackUrl=${encodeURIComponent(`/daily-attendance/scan?c=${code}`)}`;

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, boxSizing: 'border-box' }}>
      <div className="card" style={{ maxWidth: 380, width: '100%', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} alt="Vajra" style={{ width: 84, height: 84, objectFit: 'contain' }} />
        <div style={{ fontWeight: 700, letterSpacing: 0.3, color: '#1b3a24' }}>VAJRA INFRATECH PTE. LTD.</div>

        {!person ? (
          <p className="meta" style={{ margin: '8px 0' }}>This QR code isn’t a valid Vajra ID card, or the card has been removed.</p>
        ) : !person.active ? (
          <>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{person.name}</div>
            <p className="meta" style={{ margin: 0 }}>This ID card is no longer active.</p>
          </>
        ) : (
          <>
            <div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{person.name}</div>
              {person.detail && <div style={{ fontWeight: 600, color: '#444' }}>{person.detail}</div>}
              {person.eid && <div className="meta" style={{ marginTop: 2 }}>EID: {person.eid}</div>}
            </div>
            {person.documentsUrl ? (
              <a
                href={person.documentsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary"
                style={{ width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '12px 16px', fontSize: 15 }}
              >
                <FileText size={18} /> Open documents
              </a>
            ) : (
              <p className="meta" style={{ margin: 0 }}>No documents have been added for this card.</p>
            )}
          </>
        )}

        {found && (
          <a href={loginHref} className="meta" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
            <LogIn size={14} /> Staff: sign in to mark attendance
          </a>
        )}
      </div>
    </div>
  );
}
