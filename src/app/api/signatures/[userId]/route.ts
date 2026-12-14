import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { userSignature } from '@/lib/signature';

/** A user's uploaded e-signature image (signed-in users only). */
export async function GET(_req: Request, { params }: { params: { userId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const sig = await userSignature(params.userId);
  if (!sig) return NextResponse.json({ error: 'No signature uploaded.' }, { status: 404 });
  return new NextResponse(sig.data as unknown as ArrayBuffer, {
    headers: { 'Content-Type': sig.mime, 'Cache-Control': 'private, max-age=300' },
  });
}
