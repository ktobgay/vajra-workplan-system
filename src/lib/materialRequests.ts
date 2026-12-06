import { prisma } from '@/lib/prisma';

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Fields the list/detail views need — never the photo bytes themselves. */
export const materialRequestSelect = {
  id: true,
  itemName: true,
  specification: true,
  quantity: true,
  unit: true,
  purpose: true,
  siteLocation: true,
  neededBy: true,
  photoType: true,
  status: true,
  storeRemark: true,
  orgNodeId: true,
  orgNode: { select: { name: true } },
  requestedById: true,
  requestedBy: { select: { name: true } },
  handledBy: { select: { name: true } },
  toolId: true,
  tool: { select: { code: true, name: true } },
  createdAt: true,
  updatedAt: true,
} as const;

export async function loadMaterialRequest(id: string) {
  return prisma.materialRequest.findUnique({ where: { id }, select: materialRequestSelect });
}

/** Reads an optional photo from multipart form data; `undefined` = not sent, `null` = remove. */
export async function readPhoto(form: FormData): Promise<{ photo?: Buffer | null; photoType?: string | null; error?: string }> {
  if (form.get('removePhoto') === '1') return { photo: null, photoType: null };
  const f = form.get('photo');
  if (!f || typeof f === 'string' || f.size === 0) return {};
  if (!PHOTO_TYPES.includes(f.type)) return { error: 'Photo must be a JPEG, PNG or WebP image.' };
  if (f.size > MAX_PHOTO_BYTES) return { error: 'Photo is too large (max 2 MB).' };
  return { photo: Buffer.from(await f.arrayBuffer()), photoType: f.type };
}

export function str(form: FormData, k: string): string | undefined {
  const v = form.get(k);
  if (v === null) return undefined;
  return String(v).trim();
}
