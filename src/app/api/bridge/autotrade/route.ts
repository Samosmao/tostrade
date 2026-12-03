import { NextResponse } from 'next/server';

/** The MT5 EA auto trade path was removed (Nov 2026): auto trade runs through Exness accounts linked by API key. */
const gone = () => NextResponse.json({ error: 'MT5 EA auto trade was removed. Link your Exness account by API key in Settings.' }, { status: 410 });

export const GET = gone;
export const POST = gone;
