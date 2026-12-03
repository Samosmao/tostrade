import { NextResponse } from 'next/server';
import { buildWeeklyAnalyticsReport, readDecisionRecords } from '@/lib/signals/decisionAnalytics';
import { loadPaperState } from '@/lib/signals/paperTracker';

export const dynamic = 'force-dynamic';

/** Read-only weekly analytics report + current open paper position for Intelligent XAUUSD M5 Candidate. */
export async function GET() {
  const records = readDecisionRecords();
  const report = buildWeeklyAnalyticsReport(records, Date.now(), 7);
  const paperState = loadPaperState();
  return NextResponse.json({ ok: true, openPaper: paperState.openPaper, lastClosedPaper: paperState.lastClosed, report });
}
