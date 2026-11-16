import { NextResponse } from 'next/server';
import { availableSites } from '@/lib/sites';

export const dynamic = 'force-dynamic';

// Public: the login page lists the project sites that have a database.
export async function GET() {
  return NextResponse.json(availableSites());
}
