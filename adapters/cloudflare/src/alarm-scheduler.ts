import type { Scheduler, TimerHandle } from '@despawn/server-core';

/** Maps the relay's in-process callbacks onto a single persistent Durable Object alarm. */
export class AlarmScheduler implements Scheduler {
  private readonly entries = new Set<{ at: number; callback: () => void }>();

  now(): number {
    return Date.now();
  }

  setTimeout(callback: () => void, ms: number): TimerHandle {
    const entry = { at: this.now() + ms, callback };
    this.entries.add(entry);
    return {
      cancel: () => {
        this.entries.delete(entry);
      },
    };
  }

  next(): number | null {
    const nearest = this.earliest();
    return nearest?.at ?? null;
  }

  drain(): void {
    for (
      let entry = this.earliest();
      entry !== null && entry.at <= this.now();
      entry = this.earliest()
    ) {
      this.entries.delete(entry);
      entry.callback();
    }
  }

  private earliest(): { at: number; callback: () => void } | null {
    let next = null;
    for (const entry of this.entries) {
      if (next === null || entry.at < next.at) next = entry;
    }
    return next;
  }
}
