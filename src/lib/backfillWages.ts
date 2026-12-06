import { prisma } from '@/lib/prisma';

/**
 * Roster rows that were created without a wage (Work Plan duplicates used to
 * skip copying the pay rates) take theirs from Master Data. Only blank rates
 * are filled — a rate already on a row is never changed. One cheap UPDATE.
 */
export async function backfillMissingWages() {
  await prisma.$executeRawUnsafe(`
    UPDATE "work_distribution_workers" AS r
    SET "wage" = COALESCE(r."wage", w."dailyWage"),
        "otNormalWage" = COALESCE(r."otNormalWage", w."otNormalWage"),
        "otOddWage" = COALESCE(r."otOddWage", w."otOddWage")
    FROM "workers" AS w
    WHERE r."workerId" = w."id"
      AND ((r."wage" IS NULL AND w."dailyWage" IS NOT NULL)
        OR (r."otNormalWage" IS NULL AND w."otNormalWage" IS NOT NULL)
        OR (r."otOddWage" IS NULL AND w."otOddWage" IS NOT NULL))
  `);
}
