/**
 * Seeds the org chart exactly as drawn in VCSC_2_Organogram_01_06_2026.pdf,
 * plus one Admin (IT Officer) login so you can sign in on first boot.
 *
 * Run with: npm run prisma:seed
 * Safe to re-run — uses upsert-by-name-and-parent.
 */
import { PrismaClient, OrgNodeType, SystemRole } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

type NodeDef = {
  name: string;
  type: OrgNodeType;
  children?: NodeDef[];
};

// Director's 4 direct divisions, each with their sections/units as drawn.
const ORG_TREE: NodeDef[] = [
  {
    name: 'Project Coordinator (Documentation & Reporting)',
    type: 'DIVISION',
  },
  {
    name: 'Project Engineer (Project Execution)',
    type: 'DIVISION',
    children: [
      {
        name: 'Fabrication & Production Section',
        type: 'SECTION',
        children: [
          { name: 'Timber & Woodwork Fabrication', type: 'UNIT' },
          { name: 'Metal Fabrication', type: 'UNIT' },
          { name: 'Precast & RMC Production', type: 'UNIT' },
          { name: 'Stone Fabrication', type: 'UNIT' },
        ],
      },
      {
        name: 'Store & Procurement Section',
        type: 'SECTION',
        children: [
          { name: 'Central Store', type: 'UNIT' },
          { name: 'T&E Store', type: 'UNIT' },
          { name: 'Product Store', type: 'UNIT' },
          { name: 'Safety Store', type: 'UNIT' },
          { name: 'Mechanical Store', type: 'UNIT' },
        ],
      },
      {
        name: 'Technical Service Section',
        type: 'SECTION',
        children: [
          { name: 'Civil', type: 'UNIT' },
          { name: 'Electrical', type: 'UNIT' },
          { name: 'Mechanical', type: 'UNIT' },
          { name: 'Survey', type: 'UNIT' },
          { name: 'Architect', type: 'UNIT' },
        ],
      },
      {
        name: 'Tools & Equipment Section',
        type: 'SECTION',
        children: [
          { name: 'Repair and Maintenance', type: 'UNIT' },
          { name: 'Tools Calibration', type: 'UNIT' },
          { name: 'Tools Orientation', type: 'UNIT' },
        ],
      },
    ],
  },
  {
    name: 'HR & Admin Head (Support & Administrative)',
    type: 'DIVISION',
    children: [
      {
        name: 'Training & Apprenticeship Section',
        type: 'SECTION',
        children: [
          { name: 'Training and Apprenticeship', type: 'UNIT' },
          { name: 'OJT/Intern', type: 'UNIT' },
          { name: 'Assessment & Certification', type: 'UNIT' },
          { name: 'Induction (SOP)', type: 'UNIT' },
        ],
      },
      {
        name: 'Facility & Service Section',
        type: 'SECTION',
        children: [
          { name: 'Admin', type: 'UNIT' },
          { name: 'Accounts', type: 'UNIT' },
          { name: 'Construction & Safety Supervision', type: 'UNIT' },
          { name: 'Estate & Event Management', type: 'UNIT' },
        ],
      },
    ],
  },
  {
    name: 'R&D Lead (Innovation & Development Activities)',
    type: 'DIVISION',
    // No section layer here — units sit directly under the division,
    // exactly as drawn in the organogram.
    children: [
      { name: 'Research Lab', type: 'UNIT' },
      { name: 'QA/QC', type: 'UNIT' },
      { name: 'Design Prototype & Development', type: 'UNIT' },
      { name: 'Field Trials & Performance Evaluation', type: 'UNIT' },
    ],
  },
];

async function createNode(def: NodeDef, parentId: string | null, order: number) {
  const existing = await prisma.orgNode.findFirst({
    where: { name: def.name, parentId: parentId ?? null },
  });
  const node = existing
    ? await prisma.orgNode.update({
        where: { id: existing.id },
        data: { type: def.type, order },
      })
    : await prisma.orgNode.create({
        data: { name: def.name, type: def.type, order, parentId },
      });

  if (def.children) {
    let i = 0;
    for (const child of def.children) {
      await createNode(child, node.id, i);
      i++;
    }
  }
  return node;
}

async function main() {
  console.log('Seeding organogram...');
  let i = 0;
  for (const division of ORG_TREE) {
    await createNode(division, null, i);
    i++;
  }

  console.log('Seeding brand settings (Vajra Builders palette)...');
  await prisma.brandSettings.upsert({
    where: { id: 1 },
    update: {},
    create: {}, // uses schema defaults — the palette from your color sheet
  });

  const adminEmail = process.env.SEED_ADMIN_EMAIL || 'it.officer@vajrabuilders.bt';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'ChangeMe@123';
  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (!existingAdmin) {
    console.log(`Creating initial Admin login: ${adminEmail}`);
    await prisma.user.create({
      data: {
        name: 'IT Officer',
        email: adminEmail,
        passwordHash: await bcrypt.hash(adminPassword, 10),
        systemRole: SystemRole.ADMIN,
      },
    });
    console.log(`  Password: ${adminPassword}  (change this after first login!)`);
  } else {
    console.log('Admin login already exists, skipping.');
  }

  console.log('Done.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
