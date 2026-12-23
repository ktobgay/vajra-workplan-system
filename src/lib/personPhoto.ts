import { prisma } from '@/lib/prisma';

/** When each person of one kind last had their Master Data photo changed (ms), for cache-busting the image URL. */
export async function photoTimes(kind: 'USER' | 'WORKER' | 'DRIVER'): Promise<Map<string, number>> {
  const photos = await prisma.personPhoto.findMany({ where: { kind }, select: { subjectId: true, updatedAt: true } });
  return new Map(photos.map((p) => [p.subjectId, p.updatedAt.getTime()]));
}
