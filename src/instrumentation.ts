/**
 * Next.js instrumentation hook — runs once when the server process boots.
 * We use it to start the background scheduler (event ingest, alert rules,
 * daily briefing) on the single container designated as the worker.
 *
 * Guards:
 *   - NEXT_RUNTIME === 'nodejs'  → skip the edge runtime invocation
 *   - OSIRIS_WORKER === '1'      → only one replica owns the loops
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.OSIRIS_WORKER !== '1') return;

  try {
    const { startScheduler } = await import('./lib/scheduler');
    await startScheduler();
  } catch (e) {
    console.error('[osiris-scheduler] failed to start:', e);
  }
}
