import { supabase } from './supabase';

// Broadcasts carry no financial data. Always re-read through the viewer's own RPCs.
export function watchAccountingChanges(refresh: () => Promise<void>) {
  let active = true;
  let connected = false;
  let running = false;
  let queued = false;
  let lastRead = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    timer = undefined;
    if (!active || document.hidden || !navigator.onLine) return;
    if (running) { queued = true; return; }
    running = true;
    lastRead = Date.now();
    try {
      await refresh();
    } finally {
      running = false;
      if (active && queued) { queued = false; schedule(); }
    }
  };
  // Coalesce writes from a single save without starving updates during continuous edits.
  const schedule = () => {
    if (active && timer === undefined) timer = setTimeout(read, 200);
  };
  const channel = supabase.channel('accounting:report', { config: { private: true } });
  channel.on('broadcast', { event: 'changed' }, schedule).subscribe(status => {
    connected = status === 'SUBSCRIBED';
    if (connected) schedule();
  });
  const fallback = setInterval(() => {
    if (!connected || Date.now() - lastRead >= 60000) schedule();
  }, 5000);
  document.addEventListener('visibilitychange', schedule);
  window.addEventListener('focus', schedule);
  window.addEventListener('online', schedule);
  return () => {
    active = false;
    clearTimeout(timer);
    clearInterval(fallback);
    document.removeEventListener('visibilitychange', schedule);
    window.removeEventListener('focus', schedule);
    window.removeEventListener('online', schedule);
    void supabase.removeChannel(channel);
  };
}
