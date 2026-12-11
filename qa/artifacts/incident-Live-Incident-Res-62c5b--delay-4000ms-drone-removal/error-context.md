# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: incident.spec.ts >> Live Incident Response — Multi-User, Freshness, Map, Video & Audit >> [T05,T06,T07,T12,FR-3.2,FR-3.3,§8.1] Telemetry switch, dynamic fields, video freeze, socket-delay 4000ms & drone removal
- Location: scenarios\incident.spec.ts:172:3

# Error details

```
Error: [FreshnessInvariantMonitor] 1 violations. First: video Claimed Live with age 5015ms > delayedMaxAgeMs 4500ms
```

# Test source

```ts
  1  | import type { Page } from '@playwright/test';
  2  | import { FRESHNESS_POLICY, type FreshnessSignalKind } from '@cockpit/protocol';
  3  | 
  4  | export interface FreshnessViolation {
  5  |   t: number;
  6  |   signal: string;
  7  |   displayed: string;
  8  |   ageMs: number;
  9  |   reason: string;
  10 | }
  11 | 
  12 | /**
  13 |  * Continuous 4 Hz background monitor checking that no badge claims 'Live'
  14 |  * when age exceeds policy or 'Stale' when age is well within Live threshold.
  15 |  */
  16 | export class FreshnessInvariantMonitor {
  17 |   private timer: ReturnType<typeof setInterval> | null = null;
  18 |   public violations: FreshnessViolation[] = [];
  19 | 
  20 |   start(page: Page): void {
  21 |     this.stop();
  22 |     this.violations = [];
  23 |     this.timer = setInterval(async () => {
  24 |       try {
  25 |         const samples = await page.evaluate(() => {
  26 |           const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-freshness]'));
  27 |           return nodes.map((el) => ({
  28 |             signal: el.dataset.signal ?? '',
  29 |             displayed: el.dataset.freshness ?? '',
  30 |             ageMs: el.dataset.ageMs ? Number(el.dataset.ageMs) : null,
  31 |           }));
  32 |         });
  33 |         const t = Date.now();
  34 |         for (const s of samples) {
  35 |           if (s.ageMs === null || s.signal === 'socket' || !s.signal) continue;
  36 |           const policy = FRESHNESS_POLICY[s.signal as Exclude<FreshnessSignalKind, 'socket'>];
  37 |           if (!policy) continue;
  38 |           // Allow 500ms render/polling slack
  39 |           if (s.displayed === 'Live' && s.ageMs > policy.delayedMaxAgeMs + 500) {
  40 |             this.violations.push({
  41 |               t,
  42 |               signal: s.signal,
  43 |               displayed: s.displayed,
  44 |               ageMs: s.ageMs,
  45 |               reason: `Claimed Live with age ${s.ageMs}ms > delayedMaxAgeMs ${policy.delayedMaxAgeMs}ms`,
  46 |             });
  47 |           }
  48 |           if (s.displayed === 'Stale' && s.ageMs < policy.liveMaxAgeMs - 300) {
  49 |             this.violations.push({
  50 |               t,
  51 |               signal: s.signal,
  52 |               displayed: s.displayed,
  53 |               ageMs: s.ageMs,
  54 |               reason: `Claimed Stale with age ${s.ageMs}ms < liveMaxAgeMs ${policy.liveMaxAgeMs}ms`,
  55 |             });
  56 |           }
  57 |         }
  58 |       } catch {
  59 |         // Page navigating or closed
  60 |       }
  61 |     }, 250);
  62 |   }
  63 | 
  64 |   stop(): void {
  65 |     if (this.timer) {
  66 |       clearInterval(this.timer);
  67 |       this.timer = null;
  68 |     }
  69 |   }
  70 | 
  71 |   assertClean(): void {
  72 |     if (this.violations.length > 0) {
  73 |       const first = this.violations[0];
> 74 |       throw new Error(
     |             ^ Error: [FreshnessInvariantMonitor] 1 violations. First: video Claimed Live with age 5015ms > delayedMaxAgeMs 4500ms
  75 |         `[FreshnessInvariantMonitor] ${this.violations.length} violations. First: ${first.signal} ${first.reason}`,
  76 |       );
  77 |     }
  78 |   }
  79 | }
  80 | 
```