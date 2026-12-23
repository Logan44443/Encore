/**
 * Locks a key for the full `lockMs` once it reaches `limit` failures (counted
 * within `lockMs` of the first). Unlike RateLimiter's window, the lock always
 * lasts the whole time from the failure that set it off. In memory, like RateLimiter (one API instance).
 */
export class Lockout {
  private slots = new Map<string, { failures: number; firstAt: number; lockedUntil: number }>();

  constructor(
    private limit: number,
    private lockMs: number,
    private maxKeys = 50_000,
  ) {}

  /** Seconds left on `key`'s lock, else 0. */
  wait(key: string, now = Date.now()): number {
    const slot = this.slots.get(key);
    return slot && slot.lockedUntil > now ? Math.ceil((slot.lockedUntil - now) / 1000) : 0;
  }

  /** Counts one failure for `key`; returns the lock's length in seconds if this one set it off, else 0. */
  fail(key: string, now = Date.now()): number {
    let slot = this.slots.get(key);
    if (!slot || (slot.lockedUntil <= now && slot.firstAt + this.lockMs <= now)) {
      if (this.slots.size >= this.maxKeys) this.sweep(now);
      slot = { failures: 0, firstAt: now, lockedUntil: 0 };
      this.slots.set(key, slot);
    }
    slot.failures++;
    if (slot.failures < this.limit) return 0;
    slot.lockedUntil = now + this.lockMs;
    // The next failure after the lock ends starts a fresh count.
    slot.firstAt = 0;
    slot.failures = 0;
    return Math.ceil(this.lockMs / 1000);
  }

  reset(key: string) {
    this.slots.delete(key);
  }

  private sweep(now: number) {
    for (const [key, slot] of this.slots) if (slot.lockedUntil <= now && slot.firstAt + this.lockMs <= now) this.slots.delete(key);
    while (this.slots.size >= this.maxKeys) this.slots.delete(this.slots.keys().next().value!);
  }
}
