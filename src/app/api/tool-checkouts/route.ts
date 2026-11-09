import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStoreProcurementHeadStrict } from '@/lib/org';
import { getClaimedQuantities } from '@/lib/toolStock';

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const allowed = await isStoreProcurementHeadStrict({ id: userId, systemRole: role });
  if (!allowed) {
    return NextResponse.json(
      { error: 'Only the Store & Procurement Section head (or Director) can view tool checkouts — not Admin.' },
      { status: 403 }
    );
  }

  // ?groupsOn=YYYY-MM-DD — the groups a walk-in issue can be booked against.
  const groupsOn = new URL(req.url).searchParams.get('groupsOn');
  if (groupsOn) {
    const day = new Date(`${groupsOn}T00:00:00.000Z`);
    if (Number.isNaN(day.getTime())) return NextResponse.json({ error: 'Invalid date.' }, { status: 400 });
    const groups = await prisma.workDistributionGroup.findMany({
      where: { workDistribution: { distributionDate: day } },
      select: {
        id: true,
        siteLocation: true,
        orgNode: { select: { name: true } },
        workDistribution: { select: { projectName: true } },
        sourceEntry: { select: { topic: true, linkedTopic: { select: { name: true } }, orgNode: { select: { name: true } } } },
      },
      orderBy: { order: 'asc' },
    });
    return NextResponse.json(
      groups.map((g) => {
        const site = g.sourceEntry ? g.sourceEntry.linkedTopic?.name || g.sourceEntry.topic || '' : g.siteLocation;
        const unit = g.sourceEntry?.orgNode?.name || g.orgNode.name;
        return { id: g.id, label: `${site || 'No site'} — ${unit} (${g.workDistribution.projectName})` };
      })
    );
  }

  const rows = await prisma.workDistributionGroupTool.findMany({
    include: {
      tool: true,
      group: {
        select: {
          id: true,
          siteLocation: true,
          orgNode: { select: { id: true, name: true } },
          workDistribution: { select: { id: true, distributionDate: true } },
          sourceEntry: { select: { topic: true, linkedTopic: { select: { name: true } }, orgNode: { select: { id: true, name: true } } } },
        },
      },
    },
    orderBy: { group: { workDistribution: { distributionDate: 'desc' } } },
  });

  // Site & unit follow the current Agenda 2 entry, same as everywhere else.
  return NextResponse.json(
    rows.map(({ group: { sourceEntry, ...group }, ...r }) => ({
      ...r,
      group: {
        ...group,
        orgNode: sourceEntry?.orgNode || group.orgNode,
        siteLocation: sourceEntry ? sourceEntry.linkedTopic?.name || sourceEntry.topic || '' : group.siteLocation,
      },
    }))
  );
}

/**
 * Walk-in issue: the Store & Procurement head hands out a tool/equipment that
 * nobody requisitioned in Work Distribution. It is booked against a group of
 * that day's roster so it is costed (and returned) like any other line, but it
 * is created already issued — and it works on a published roster too, since
 * issuing is never blocked by the lock.
 */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = { id: (session.user as any).id, systemRole: (session.user as any).role };
  if (!(await isStoreProcurementHeadStrict(user))) {
    return NextResponse.json(
      { error: 'Only the Store & Procurement Section head (or Director) can issue tools — not Admin.' },
      { status: 403 }
    );
  }

  const { groupId, toolId, quantity } = await req.json();
  const qty = Math.floor(Number(quantity));
  if (!groupId || !toolId) return NextResponse.json({ error: 'groupId and toolId are required.' }, { status: 400 });
  if (!(qty > 0)) return NextResponse.json({ error: 'Quantity must be a positive number.' }, { status: 400 });

  const [group, tool] = await Promise.all([
    prisma.workDistributionGroup.findUnique({ where: { id: groupId }, select: { id: true } }),
    prisma.toolEquipment.findUnique({ where: { id: toolId } }),
  ]);
  if (!group) return NextResponse.json({ error: 'Group not found.' }, { status: 404 });
  if (!tool) return NextResponse.json({ error: 'Tool/equipment not found.' }, { status: 404 });

  const existing = await prisma.workDistributionGroupTool.findUnique({ where: { groupId_toolId: { groupId, toolId } } });
  if (existing?.issued) {
    return NextResponse.json(
      { error: 'This tool/equipment is already issued to that group — adjust it from the table below.' },
      { status: 409 }
    );
  }

  if (tool.quantity != null) {
    const claimed = (await getClaimedQuantities({ toolId, excludeRowId: existing?.id })).get(toolId) ?? 0;
    if (claimed + qty > tool.quantity) {
      return NextResponse.json({ error: `Only ${tool.quantity - claimed} unit(s) of this tool/equipment are currently available.` }, { status: 409 });
    }
  }

  const row = existing
    ? await prisma.workDistributionGroupTool.update({
        where: { id: existing.id },
        data: { quantityRequested: Math.max(existing.quantityRequested, qty), issued: true, quantityIssued: qty },
      })
    : await prisma.workDistributionGroupTool.create({
        data: {
          groupId,
          toolId,
          quantityRequested: qty,
          issued: true,
          quantityIssued: qty,
          order: await prisma.workDistributionGroupTool.count({ where: { groupId } }),
          rate: tool.rate ?? null,
        },
      });
  return NextResponse.json(row, { status: 201 });
}
