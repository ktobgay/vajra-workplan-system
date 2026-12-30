import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import fs from 'fs';
import path from 'path';
import { authOptions } from '@/lib/auth';
import { currentSite } from '@/lib/prisma';
import { launchPdfBrowser } from '@/lib/pdfBrowser';
import { hrTrace } from '@/lib/hrTrace';
import { HR_RULE, type HrTrace, type HrWorkerLine } from '@/lib/hrExpenditure';

export const dynamic = 'force-dynamic';

/** Who worked in each area and how the amount adds up, by head (VCSC-2). ?format=pdf for the printed copy. */
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (currentSite() !== 'vcsc2') return NextResponse.json({ error: 'Not available on this site.' }, { status: 404 });
  const u = session.user as any;
  const trace = await hrTrace(params.id, { id: u.id, role: u.role });
  if (!trace) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const q = new URL(req.url).searchParams;
  if (q.get('format') !== 'pdf') return NextResponse.json(trace);

  const browser = await launchPdfBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(toHtml(trace), { waitUntil: 'domcontentloaded' });
    const pdf = await page.pdf({
      format: 'A4', landscape: true, printBackground: true, margin: { top: '12mm', bottom: '14mm', left: '10mm', right: '10mm' },
      displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#666">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
    });
    return new NextResponse(pdf as any, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${q.get('inline') ? 'inline' : 'attachment'}; filename="VIPL_VCSC-2_HR-Expenditure-Details_${trace.date.slice(0, 10)}.pdf"`,
      },
    });
  } finally {
    await browser.close();
  }
}

const COMPANY = ['VAJRA INFRATECH PTE. LTD.', 'A Subsidiary of Vajra Builders Private Limited', '(Incorporated under Company Act 2025 of Gelephu Mindfulness City)'];
const nu = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const ot = (h: number, rate: number) => (h > 0 ? `${h} h × ${nu(rate)}` : '');

function toHtml(t: HrTrace) {
  const logo = fs.readFileSync(path.join(process.cwd(), 'public', 'branding', 'logo-green.png')).toString('base64');
  const row = (w: HrWorkerLine, i: number) => `<tr><td>${i + 1}</td><td>${esc(w.name)}${w.note ? `<br><small>${esc(w.note)}</small>` : ''}</td><td>${esc(w.designation)}</td><td>${esc(w.work)}</td>
    <td class="r">${w.wage == null ? 'Not set' : nu(w.wage)}</td><td class="r">${w.hours}</td><td class="r">${nu(w.dayPay)}</td><td class="r">${ot(w.otNormal, w.otNormalRate)}</td><td class="r">${ot(w.otOdd, w.otOddRate)}</td><td class="r">${nu(w.amount)}</td></tr>`;
  const areas = t.areas
    .map(
      (a, i) => `<h2>${i + 1}. ${esc(a.site || 'No area given')}<span>${a.count} worker${a.count === 1 ? '' : 's'} &middot; Nu. ${nu(a.amount)}</span></h2>
  <table><colgroup>${[4, 18, 13, 17, 8, 6, 9, 9, 9, 9].map((w) => `<col style="width:${w}%">`).join('')}</colgroup>
  <thead><tr><th>Sl.</th><th>Worker</th><th>Designation</th><th>Work</th><th class="r">Daily wage</th><th class="r">Hours</th><th class="r">Day pay</th><th class="r">Normal OT</th><th class="r">Odd OT</th><th class="r">Amount</th></tr></thead><tbody>
  ${a.units
    .map(
      (u) => `<tr class="head"><td colspan="10">${esc(u.unit)} &mdash; Head: ${esc(u.heads.join(', ') || 'not set')}</td></tr>
    ${u.workers.map(row).join('')}
    ${u.hidden ? `<tr><td colspan="10"><i>${u.hidden} worker${u.hidden === 1 ? '' : 's'} of this head not listed (visible to the head, Admin and Director).</i></td></tr>` : ''}
    <tr class="sub"><td colspan="9">Subtotal: ${u.count} worker${u.count === 1 ? '' : 's'}</td><td class="r">${nu(u.amount)}</td></tr>`
    )
    .join('')}
  </tbody></table>`
    )
    .join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body{font-family:Arial,Helvetica,sans-serif;font-size:10px;color:#111;margin:0}
  header{text-align:center;border-bottom:2px solid #1e4f22;padding-bottom:8px;margin-bottom:10px}
  header img{height:70px;display:block;margin:0 auto 4px} .co{font-size:15px;font-weight:700} header div{margin-top:2px}
  h1{font-size:13px;text-align:center;margin:0 0 4px} .rule{text-align:center;color:#444;margin:0 0 8px}
  h2{font-size:12px;margin:14px 0 4px;page-break-after:avoid} h2 span{float:right;font-weight:600}
  table{width:100%;border-collapse:collapse;table-layout:fixed} tr{page-break-inside:avoid} thead{display:table-header-group}
  th,td{border:1px solid #bbb;padding:4px 5px;vertical-align:top;text-align:left;overflow-wrap:anywhere} th{background:#1e4f22;color:#fff}
  .r{text-align:right} .head td{background:#eef4ee;font-weight:700;page-break-after:avoid} .sub td{font-weight:700;background:#f7f7f4} small{color:#555}
  .grand{margin-top:12px;border:1px solid #1e4f22;padding:6px 8px;font-weight:700;font-size:12px;display:flex;justify-content:space-between}
  .miss{color:#b03434;margin-top:6px}
  </style></head><body>
  <header><img src="data:image/png;base64,${logo}"><div class="co">${COMPANY[0]}</div><div>${COMPANY[1]}</div><div>${COMPANY[2]}</div></header>
  <h1>HR EXPENDITURE: WORKERS AND AMOUNT BY HEAD, ${t.date.slice(0, 10).split('-').reverse().join('/')}</h1>
  <p class="rule">${HR_RULE}</p>
  ${areas || '<p>No workers on this day.</p>'}
  <div class="grand"><span>Total HR Expenditure (A): ${t.count} workers</span><span>Nu. ${nu(t.total)}</span></div>
  ${t.missingWage.length ? `<p class="miss">Daily wage not set for: ${t.missingWage.map(esc).join(', ')}. Counted as 0.</p>` : ''}
  </body></html>`;
}
