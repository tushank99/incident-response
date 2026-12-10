import type { Page } from '@playwright/test';
import { FRESHNESS_POLICY, type FreshnessSignalKind } from '@cockpit/protocol';

export interface FreshnessViolation {
  t: number;
  signal: string;
  displayed: string;
  ageMs: number;
  reason: string;
}

/**
 * Continuous 4 Hz background monitor checking that no badge claims 'Live'
 * when age exceeds policy or 'Stale' when age is well within Live threshold.
 */
export class FreshnessInvariantMonitor {
  private timer: ReturnType<typeof setInterval> | null = null;
  public violations: FreshnessViolation[] = [];

  start(page: Page): void {
    this.stop();
    this.violations = [];
    this.timer = setInterval(async () => {
      try {
        const samples = await page.evaluate(() => {
          const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-freshness]'));
          return nodes.map((el) => ({
            signal: el.dataset.signal ?? '',
            displayed: el.dataset.freshness ?? '',
            ageMs: el.dataset.ageMs ? Number(el.dataset.ageMs) : null,
          }));
        });
        const t = Date.now();
        for (const s of samples) {
          if (s.ageMs === null || s.signal === 'socket' || !s.signal) continue;
          const policy = FRESHNESS_POLICY[s.signal as Exclude<FreshnessSignalKind, 'socket'>];
          if (!policy) continue;
          // Allow 500ms render/polling slack
          if (s.displayed === 'Live' && s.ageMs > policy.delayedMaxAgeMs + 500) {
            this.violations.push({
              t,
              signal: s.signal,
              displayed: s.displayed,
              ageMs: s.ageMs,
              reason: `Claimed Live with age ${s.ageMs}ms > delayedMaxAgeMs ${policy.delayedMaxAgeMs}ms`,
            });
          }
          if (s.displayed === 'Stale' && s.ageMs < policy.liveMaxAgeMs - 300) {
            this.violations.push({
              t,
              signal: s.signal,
              displayed: s.displayed,
              ageMs: s.ageMs,
              reason: `Claimed Stale with age ${s.ageMs}ms < liveMaxAgeMs ${policy.liveMaxAgeMs}ms`,
            });
          }
        }
      } catch {
        // Page navigating or closed
      }
    }, 250);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  assertClean(): void {
    if (this.violations.length > 0) {
      const first = this.violations[0];
      throw new Error(
        `[FreshnessInvariantMonitor] ${this.violations.length} violations. First: ${first.signal} ${first.reason}`,
      );
    }
  }
}
