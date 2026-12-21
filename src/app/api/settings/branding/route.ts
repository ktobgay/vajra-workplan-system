import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function GET() {
  const settings =
    (await prisma.brandSettings.findUnique({ where: { id: 1 } })) ||
    (await prisma.brandSettings.create({ data: {} }));
  return NextResponse.json(settings);
}

export async function PATCH(req: Request) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session || !(await can(session.user as any, 'branding', role === 'ADMIN'))) {
    return NextResponse.json({ error: 'Only Admin (IT Officer) can edit branding' }, { status: 403 });
  }

  const body = await req.json();
  const allowed = [
    'companyName',
    'dailyReportSiteLabel',
    'logoUrl',
    'faviconUrl',
    'colorPrimaryGreen',
    'colorPrimaryBrown',
    'colorSecondary1',
    'colorSecondary2',
    'colorSecondary3',
    'colorSecondary4',
  ];
  const data: Record<string, string> = {};
  for (const key of allowed) if (body[key] !== undefined) data[key] = body[key];

  const settings = await prisma.brandSettings.upsert({
    where: { id: 1 },
    update: data,
    create: { id: 1, ...data },
  });

  return NextResponse.json(settings);
}
