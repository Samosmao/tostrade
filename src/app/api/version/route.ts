import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** The build the server runs. Installed apps compare it with their own and reload after a deploy. */
export function GET() {
  return NextResponse.json({ build: process.env.TOS_BUILD ?? '' }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
}
