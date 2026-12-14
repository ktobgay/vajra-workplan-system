import fs from 'fs';
import path from 'path';
import { prisma } from './prisma';

/**
 * A user's signature image: from the database, or — for one uploaded before
 * signatures moved there — the old file under public/signatures if it's
 * still on this server. Null if there's none.
 */
export async function userSignature(userId: string): Promise<{ data: Buffer; mime: string; ext: 'png' | 'jpeg' } | null> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { signatureImage: true, signatureMime: true, signatureUrl: true } });
  if (!u) return null;
  if (u.signatureImage) {
    const mime = u.signatureMime || 'image/png';
    return { data: Buffer.from(u.signatureImage), mime, ext: mime === 'image/png' ? 'png' : 'jpeg' };
  }
  const m = u.signatureUrl?.match(/^\/signatures\/([^?]+)/);
  if (m) {
    const file = path.join(process.cwd(), 'public', 'signatures', path.basename(m[1]));
    if (fs.existsSync(file)) {
      const ext = file.endsWith('.png') ? 'png' : 'jpeg';
      return { data: fs.readFileSync(file), mime: ext === 'png' ? 'image/png' : 'image/jpeg', ext };
    }
  }
  return null;
}
