import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import JSZip from 'jszip';
import QRCode from 'qrcode';
import { authOptions } from '@/lib/auth';
import { currentSite } from '@/lib/prisma';
import { siteLabel } from '@/lib/sites';
import { attendanceQrUrl } from '@/lib/attendanceQr';
import { attendanceRoster, type AttendanceKind } from '@/lib/dailyAttendance';
import { can, isAdminOrDirectorRole } from '@/lib/access';

const QR_OPTS = { errorCorrectionLevel: 'M' as const, margin: 2 };
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim() || 'unnamed';

/**
 * ID-card QR codes for Daily Attendance scanning (Admin/Director only).
 *   ?section=<key>|all  → ZIP, one image per person, a folder per roster section
 *   ?kind=WORKER|DRIVER|USER&id=<id> → one person's image
 *   &format=png (default, 1000 px) | svg
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const role = (session.user as any).role;
  if (!(await can(session?.user as any, 'attendanceCards', isAdminOrDirectorRole(role)))) return NextResponse.json({ error: 'Only Admin or Director can download QR codes.' }, { status: 403 });

  const url = new URL(req.url);
  const sp = url.searchParams;
  const format = sp.get('format') === 'svg' ? 'svg' : 'png';
  const site = currentSite();
  // The address printed in the QR — the public address the person is using
  // (behind Render's proxy the request URL can be an internal one).
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  const proto = req.headers.get('x-forwarded-proto') || url.protocol.replace(':', '');
  const origin = host ? `${proto}://${host}` : process.env.NEXTAUTH_URL || url.origin;
  const qrFor = (kind: AttendanceKind, id: string) => attendanceQrUrl(origin, site, kind, id);
  const escXml = (s: string) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  /** SVG downloads are a labelled card; PNGs stay the plain code. */
  const renderLabeledSvg = async (text: string, personName: string, detail: string, department: string, eid: string | null) => {
    const rawSvg = await QRCode.toString(text, { ...QR_OPTS, type: 'svg' });
    // Extract inner SVG content & viewBox from qrcode's SVG output
    const vbMatch = rawSvg.match(/viewBox="([^"]+)"/);
    const viewBox = vbMatch ? vbMatch[1] : '0 0 41 41';
    const inner = rawSvg.replace(/^[\s\S]*?<svg[^>]*>/i, '').replace(/<\/svg>\s*$/i, '');
    const sub = [eid ? `EID: ${eid}` : '', detail || 'Staff / Worker'].filter(Boolean).join(' · ');
    const card = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 420" width="680" height="840">
  <rect width="340" height="420" rx="16" fill="#ffffff" stroke="#d5d9d4" stroke-width="2"/>
  <rect x="0" y="0" width="340" height="44" rx="16" fill="#1b3a24"/>
  <rect x="0" y="28" width="340" height="16" fill="#1b3a24"/>
  <text x="170" y="28" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="13" font-weight="bold" letter-spacing="1">VAJRA ATTENDANCE ID</text>
  <svg x="35" y="58" width="270" height="270" viewBox="${escXml(viewBox)}">${inner}</svg>
  <line x1="24" y1="340" x2="316" y2="340" stroke="#e5e7eb" stroke-width="1.5"/>
  <text x="170" y="368" text-anchor="middle" fill="#111827" font-family="Arial, sans-serif" font-size="18" font-weight="bold">${escXml(personName)}</text>
  <text x="170" y="406" text-anchor="middle" fill="#4b5563" font-family="Arial, sans-serif" font-size="11">${escXml(department.length > 52 ? department.slice(0, 51) + '…' : department)}</text>
  <text x="170" y="388" text-anchor="middle" fill="#4b5563" font-family="Arial, sans-serif" font-size="12.5">${escXml(sub)}</text>
</svg>`;
    return Buffer.from(card, 'utf-8');
  };

  const render = async (text: string, personName = '', detail = '', department = '', eid: string | null = null) =>
    format === 'svg'
      ? renderLabeledSvg(text, personName, detail, department, eid)
      : await QRCode.toBuffer(text, { ...QR_OPTS, width: 1000 });
  const contentType = format === 'svg' ? 'image/svg+xml' : 'image/png';

  const sections = await attendanceRoster();

  const kind = sp.get('kind') as AttendanceKind | null;
  const id = sp.get('id');
  if (kind && id) {
    const person = sections.flatMap((s) => s.people).find((p) => p.kind === kind && p.id === id);
    if (!person) return NextResponse.json({ error: 'Not found on the attendance roster.' }, { status: 404 });
    const file = `${safe(person.name)}${person.detail ? ` - ${safe(person.detail)}` : ''} QR.${format}`;
    return new NextResponse((await render(qrFor(kind, id), person.name, person.detail, person.department, person.eid)) as unknown as ArrayBuffer, {
      headers: { 'Content-Type': contentType, 'Content-Disposition': `attachment; filename="${encodeURIComponent(file)}"; filename*=UTF-8''${encodeURIComponent(file)}` },
    });
  }

  const want = sp.get('section') || 'all';
  const picked = want === 'all' ? sections : sections.filter((s) => s.key === want);
  if (picked.length === 0) return NextResponse.json({ error: 'Unknown section.' }, { status: 400 });

  const zip = new JSZip();
  let count = 0;
  for (const sec of picked) {
    const folder = zip.folder(safe(sec.title))!;
    const used = new Set<string>();
    for (const p of sec.people) {
      let name = `${safe(p.name)}${p.detail ? ` - ${safe(p.detail)}` : ''}`;
      // Two people with the same name and designation still get a file each.
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${safe(p.name)} (${n})`;
      used.add(name.toLowerCase());
      folder.file(`${name}.${format}`, await render(qrFor(p.kind, p.id), p.name, p.detail, p.department, p.eid));
      count++;
    }
  }
  if (count === 0) return NextResponse.json({ error: 'No one on the roster in that section.' }, { status: 404 });
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const label = want === 'all' ? 'All' : safe(picked[0].title);
  const file = `Attendance-QR-${siteLabel(site)}-${label}-${format.toUpperCase()}.zip`.replace(/\s+/g, '-');
  return new NextResponse(buf as unknown as ArrayBuffer, {
    headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${file}"` },
  });
}
