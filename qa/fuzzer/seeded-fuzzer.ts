import { expect, type Page } from '@playwright/test';
import { apiJson, clearFaults, injectFault } from '../drivers/api.driver.js';

function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface FuzzUser {
  name: string;
  token: string;
  page: Page;
}

/**
 * Seeded stateful fuzzer: interleaves actions across 3 browser users + faults,
 * waits for quiescence, and asserts all browser digests converge identically.
 */
export async function runSeededFuzzer(
  incidentId: string,
  users: FuzzUser[],
  seed: number,
  steps = 12,
): Promise<void> {
  const rng = mulberry32(seed);
  console.log(`[SeededFuzzer] Running with seed=${seed}, steps=${steps}`);

  for (let i = 0; i < steps; i++) {
    const user = users[Math.floor(rng() * users.length)];
    const actionRoll = rng();
    if (actionRoll < 0.35) {
      await apiJson(`/api/incidents/${incidentId}/messages`, {
        method: 'POST',
        token: user.token,
        body: { text: `fuzz-${seed}-${i}`, clientEventId: `fuzz-msg-${seed}-${i}` },
      });
    } else if (actionRoll < 0.65) {
      const lon = 73.85 + (rng() - 0.5) * 0.01;
      const lat = 18.52 + (rng() - 0.5) * 0.01;
      await apiJson(`/api/incidents/${incidentId}/annotations`, {
        method: 'POST',
        token: user.token,
        body: {
          kind: 'point',
          label: `fuzz-pt-${i}`,
          geometry: { type: 'Point', coordinates: [lon, lat] },
          clientEventId: `fuzz-ann-${seed}-${i}`,
        },
      });
    } else if (actionRoll < 0.85) {
      await apiJson(`/api/incidents/${incidentId}/location`, {
        method: 'PATCH',
        token: user.token,
        body: { latitude: 18.52 + rng() * 0.005, longitude: 73.85 + rng() * 0.005 },
      });
    } else {
      await injectFault({ kind: 'socket-kick' });
    }
  }

  await clearFaults();

  // Wait for quiescence and assert all 3 browser digests match
  await expect
    .poll(
      async () => {
        const digests = await Promise.all(
          users.map((u) => u.page.evaluate(() => window.__INCIDENT_QA__?.getDigest() ?? null)),
        );
        if (digests.some((d) => d === null)) return false;
        const first = JSON.stringify(digests[0]);
        return digests.every((d) => JSON.stringify(d) === first);
      },
      { timeout: 15_000, message: `[SeededFuzzer] Digests failed to converge for seed=${seed}` },
    )
    .toBe(true);
}
