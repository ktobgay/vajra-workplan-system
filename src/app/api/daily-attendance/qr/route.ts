import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import JSZip from 'jszip';
import QRCode from 'qrcode';
import { authOptions } from '@/lib/auth';
import { currentSite } from '@/lib/prisma';
import { siteLabel } from '@/lib/sites';
import { attendanceQrUrl } from '@/lib/attendanceQr';
import { attendanceRoster, type AttendanceKind } from '@/lib/dailyAttendance';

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
  if (role !== 'ADMIN' && role !== 'DIRECTOR') return NextResponse.json({ error: 'Only Admin or Director can download QR codes.' }, { status: 403 });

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
  const render = async (text: string) =>
    format === 'svg' ? Buffer.from(await QRCode.toString(text, { ...QR_OPTS, type: 'svg' })) : await QRCode.toBuffer(text, { ...QR_OPTS, width: 1000 });
  const contentType = format === 'svg' ? 'image/svg+xml' : 'image/png';

  const sections = await attendanceRoster();

  const kind = sp.get('kind') as AttendanceKind | null;
  const id = sp.get('id');
  if (kind && id) {
    const person = sections.flatMap((s) => s.people).find((p) => p.kind === kind && p.id === id);
    if (!person) return NextResponse.json({ error: 'Not found on the attendance roster.' }, { status: 404 });
    const file = `${safe(person.name)}${person.detail ? ` - ${safe(person.detail)}` : ''} QR.${format}`;
    return new NextResponse((await render(qrFor(kind, id))) as unknown as ArrayBuffer, {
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
      folder.file(`${name}.${format}`, await render(qrFor(p.kind, p.id)));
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
