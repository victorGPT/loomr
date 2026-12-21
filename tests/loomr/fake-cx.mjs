export function fakeCx() {
  const cx = {
    tasks: [], next: [], notified: 0, timers: [],
    notify() { cx.notified++; },
    spawn(f) { const p = f(cx); cx.tasks.push(p); return p; },
    timer: { every(ms, f) { cx.timers.push({ ms, f }); return 0; },
      after(ms, f) { if (ms === 0) cx.next.push(f); else cx.timers.push({ ms, f, once: true }); return 0; } },
    async settle() {
      while (cx.next.length) cx.spawn(cx.next.shift());
      while (cx.tasks.length) {
        const p = cx.tasks.shift();
        await Promise.race([p, new Promise((r) => setTimeout(r, 5))]);
      }
    },
  };
  return cx;
}
