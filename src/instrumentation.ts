/** Runs once when the server process starts: boots the signal desk (auto scanner + TP/SL tracker). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.GV_DISABLE_SCANNER === '1' || process.env.NEXT_PHASE === 'phase-production-build') return;
  const { startAutoScanner } = await import('@/lib/signals/autoScanner');
  startAutoScanner();
  // Auto trade for members who linked an Exness account by API key.
  const { startExnessExecutor } = await import('@/lib/exness/executor');
  startExnessExecutor();

  // Open price streams keep the HTTP server from closing on SIGTERM. Give in-flight requests a moment,
  // then exit cleanly. Orders are idempotent, so an interrupted send is retried safely by the next process.
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(0), 2_000).unref();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
