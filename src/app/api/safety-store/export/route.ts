import { NextResponse } from 'next/server';
import { day, sheetsToExcel, sheetsToPdf, slug, type Col, type Sheet } from '@/lib/companySheet';
import { safetySession, safetyStoreData } from '@/lib/safetyStore';
import { STOCK_LABEL } from '@/lib/storeStock';
import { amountOf, itemRecord, matchItems, PERSON_GROUP, personTotals, sizeLabel } from '@/lib/safetyStoreTypes';

const isDay = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '');

/**
 * ?what=person&person=KIND:id  one person's PPE issue record
 * ?what=people[&kind=]         everyone with their total qty and amount
 * ?what=stock                  receive, issue and balance of every item
 * ?what=items[&level=OUT|LOW][&q=]  the Master Data list, as filtered and searched there
 * ?what=item&item=id           one item's record with the running balance
 * &from= &to= (person, people), &format=xlsx|pdf
 */
export async function GET(req: Request) {
  const s = await safetySession();
  if (s.error) return s.error;
  const q = new URL(req.url).searchParams;
  const sheet = build(await safetyStoreData(), q);
  if (!sheet) return NextResponse.json({ error: 'Nothing found to download.' }, { status: 404 });
  const pdf = q.get('format') === 'pdf';
  const body = pdf ? await sheetsToPdf([sheet]) : await sheetsToExcel([sheet]);
  return new NextResponse(body as any, {
    headers: {
      'Content-Type': pdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="VIPL_VCSC-2_${sheet.file}.${pdf ? 'pdf' : 'xlsx'}"`,
    },
  });
}

function build(d: Awaited<ReturnType<typeof safetyStoreData>>, q: URLSearchParams): Sheet | null {
  const from = isDay(q.get('from'));
  const to = isDay(q.get('to'));
  const period: [string, string][] = from || to ? [['Period', `${from ? day(from) : 'Start'} to ${to ? day(to) : 'today'}`]] : [];
  const sl: Col = { h: 'Sl. No.', w: 7, num: true };
  switch (q.get('what')) {
    case 'person': {
      const p = d.people.find((x) => x.id === q.get('person'));
      if (!p) return null;
      const rows = d.movements.filter((m) => m.kind === 'ISSUE' && m.personKey === p.id && (!from || m.date >= from) && (!to || m.date <= to)).reverse();
      return {
        title: 'PPE ISSUE RECORD', file: `PPE-Issue-Record_${slug(p.name)}`, sign: ['Issued by', 'Received by'],
        facts: [['Name', p.name], ['EID', p.eid ?? ''], ['Group', PERSON_GROUP[p.kind]], [p.kind === 'DRIVER' ? 'Vehicle' : 'Designation', p.detail], ...period],
        cols: [sl, { h: 'Date', w: 12 }, { h: 'Description', w: 32 }, { h: 'Size', w: 11 }, { h: 'Qty', w: 8, num: true, total: true }, { h: 'Rate', w: 12, money: true }, { h: 'Amount', w: 14, money: true, total: true }, { h: 'Remarks', w: 28 }],
        rows: rows.map((m, i) => [i + 1, day(m.date), m.description, m.size, m.quantity, m.rate, amountOf(m.quantity, m.rate), m.remarks]),
      };
    }
    case 'people': {
      const kind = q.get('kind');
      const rows = personTotals(d.people, d.movements, from, to).filter((p) => p.quantity > 0 && (!kind || p.kind === kind));
      return {
        title: 'PPE ISSUED PER PERSON', file: 'PPE-Issued-Per-Person', facts: period,
        cols: [sl, { h: 'Name', w: 28 }, { h: 'EID', w: 14 }, { h: 'Group', w: 14 }, { h: 'Designation / Vehicle', w: 28 }, { h: 'PPE issued', w: 11, num: true, total: true }, { h: 'Total amount', w: 15, money: true, total: true }, { h: 'Last issued', w: 13 }],
        rows: rows.map((p, i) => [i + 1, p.name, p.eid, PERSON_GROUP[p.kind], p.detail, p.quantity, p.amount, day(p.last)]),
      };
    }
    case 'stock':
      return {
        title: 'SAFETY STORE: RECEIVE, ISSUE AND BALANCE', file: 'Safety-Store-Balance', facts: [],
        cols: [sl, { h: 'Description', w: 30 }, { h: 'Size', w: 11 }, { h: 'Opening', w: 9, num: true }, { h: 'Received', w: 9, num: true }, { h: 'Issued', w: 9, num: true }, { h: 'Balance', w: 9, num: true }, { h: 'Min. level', w: 10, num: true }, { h: 'Status', w: 13 }, { h: 'Rate', w: 12, money: true }, { h: 'Amount', w: 14, money: true, total: true }, { h: 'Remarks', w: 24 }],
        rows: d.items.filter((i) => i.active).map((i, k) => [k + 1, i.description, i.size, i.openingQty, i.received, i.issued, i.balance, i.minStock, STOCK_LABEL[i.level], i.rate, amountOf(i.balance, i.rate), i.remarks]),
      };
    case 'items': {
      const level = q.get('level') ?? 'ALL';
      const search = (q.get('q') ?? '').trim();
      const rows = matchItems(d.items, level, search);
      if (rows.length === 0) return null;
      return {
        title: 'SAFETY STORE: MASTER DATA', file: `Safety-Store-Master-Data${level === 'OUT' ? '_Out-of-stock' : level === 'LOW' ? '_Low-stock' : ''}`,
        facts: [['As on', day(new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10))], ...(search ? [['Search', search] as [string, string]] : [])],
        cols: [sl, { h: 'Description', w: 30 }, { h: 'Size', w: 11 }, { h: 'Opening qty', w: 10, num: true }, { h: 'Unit', w: 9 }, { h: 'In store', w: 9, num: true }, { h: 'Min. level', w: 10, num: true }, { h: 'Status', w: 13 }, { h: 'Rate', w: 12, money: true }, { h: 'Amount', w: 14, money: true, total: true }, { h: 'Remarks', w: 24 }],
        rows: rows.map((i, k) => [k + 1, i.description, i.size, i.openingQty, i.unit, i.balance, i.minStock, i.active ? STOCK_LABEL[i.level] : 'Not in use', i.rate, amountOf(i.balance, i.rate), i.remarks]),
      };
    }
    case 'item': {
      const item = d.items.find((i) => i.id === q.get('item'));
      if (!item) return null;
      return {
        title: 'SAFETY STORE: ITEM RECORD', file: `Safety-Store_${slug(`${item.description} ${item.size}`)}`,
        facts: [['Description', item.description], ['Size', sizeLabel(item.size)], ['Opening qty', String(item.openingQty)], ['Balance', String(item.balance)]],
        cols: [sl, { h: 'Date', w: 12 }, { h: 'Issued to', w: 28 }, { h: 'Receive', w: 9, num: true, total: true }, { h: 'Issue', w: 9, num: true, total: true }, { h: 'Balance', w: 9, num: true }, { h: 'Rate', w: 12, money: true }, { h: 'Amount', w: 14, money: true }, { h: 'Remarks', w: 28 }],
        rows: itemRecord(item, d.movements).map((m, i) => [i + 1, day(m.date), m.personName ?? '', m.kind === 'RECEIVE' ? m.quantity : null, m.kind === 'ISSUE' ? m.quantity : null, m.balance, m.rate, amountOf(m.quantity, m.rate), m.remarks]),
      };
    }
  }
  return null;
}
