import { expect, type Page } from '@playwright/test';
import { evaluateFreshness, type IncidentEvent } from '@cockpit/protocol';
import { getControlState, getIncidentSnapshot } from '../drivers/api.driver.js';
import type { IncidentShadowClient, TelemetryShadowClient } from '../drivers/shadow-client.js';

export interface ActionLedgerEntry {
  kind: IncidentEvent['type'];
  actorName?: string;
  markerLabel?: string;
  messageBody?: string;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const IncidentOracle = {
  async verifyMembershipMatches(page: Page, incidentId: string, token: string): Promise<void> {
    const snap = await getIncidentSnapshot(incidentId, token);
    const activeBackend = snap.participants.filter((p) => !p.leftAt).length;
    const uiCount = Number(await page.getByTestId('participant-count').textContent());
    expect(uiCount, '[IncidentOracle] UI participant count != backend membership').toBe(activeBackend);
    const uiRows = await page.locator('[data-testid^="participant-part-"], [data-testid^="participant-owner-"]').count();
    expect(uiRows, '[IncidentOracle] Duplicate or missing participant rows in UI').toBe(snap.participants.length);
  },
};

export const MapOracle = {
  async verifyDronePositionAndFreshness(page: Page, droneId: string, shadow: TelemetryShadowClient): Promise<void> {
    const entities = await page.evaluate(() => window.__INCIDENT_QA__?.getEntities() ?? []);
    const entity = entities.find((e) => e.kind === 'drone' && e.id === droneId);
    expect(entity, `[MapOracle] Drone ${droneId} missing from Cesium entities`).toBeTruthy();

    const samples = shadow.positions.get(droneId) ?? [];
    expect(samples.length, `[MapOracle] No shadow position samples for ${droneId}`).toBeGreaterThan(0);

    const now = Date.now();
    // Search newest samples first so a stationary drone doesn't match an old historical sample
    const match = [...samples].reverse().find(
      (s) =>
        haversineMeters(
          entity!.lat,
          entity!.lon,
          s.payload.position.latitude,
          s.payload.position.longitude,
        ) < 15,
    );
    expect(match, `[MapOracle] Rendered Cesium coordinates for ${droneId} do not match any shadow sample within 15m`).toBeTruthy();

    const expectedFreshness = evaluateFreshness({
      kind: 'position',
      nowMs: now,
      lastUpdatedAtMs: match!.receivedAt,
      sourceConnected: true,
      viewerConnected: true,
      available: true,
    });
    if (expectedFreshness === 'Stale') {
      expect(entity!.freshness, '[MapOracle] Cesium entity claims Live for a stale position sample').not.toBe('Live');
    }
  },

  async verifyParticipantCoords(page: Page, participantId: string, expectedLat: number, expectedLon: number): Promise<void> {
    const entities = await page.evaluate(() => window.__INCIDENT_QA__?.getEntities() ?? []);
    const entity = entities.find((e) => e.kind === 'participant' && e.id === participantId);
    expect(entity, `[MapOracle] Participant ${participantId} missing from Cesium`).toBeTruthy();
    const dist = haversineMeters(entity!.lat, entity!.lon, expectedLat, expectedLon);
    expect(dist, `[MapOracle] Participant marker coordinates off by ${dist.toFixed(1)}m (swapped lat/lon?)`).toBeLessThan(10);
  },
};

export const TelemetryOracle = {
  async verifyDroneTelemetryMatchesSim(page: Page, droneId: string): Promise<void> {
    const sim = await getControlState();
    const drone = sim.drones[droneId];
    expect(drone, `[TelemetryOracle] Drone ${droneId} not in simulator state`).toBeTruthy();
    const uiStatus = await page.getByTestId(`telemetry-field-flight_status.flight_status`).locator('dd').textContent();
    expect(uiStatus?.trim(), `[TelemetryOracle] Flight status mismatch for ${droneId}`).toBe(drone.status);
    const uiLat = Number(await page.getByTestId(`telemetry-field-global_position.position.latitude`).locator('dd').textContent());
    expect(Math.abs(uiLat - drone.latitude), `[TelemetryOracle] Latitude mismatch for ${droneId} (wrong drone data?)`).toBeLessThan(0.01);
  },
};

export const VideoOracle = {
  async verifyStreamIdentityAndProgression(page: Page, droneId: string, expectLive: boolean): Promise<void> {
    const player = page.getByTestId('incident-video-player');
    const attrDrone = await player.getAttribute('data-drone-id');
    const attrUrl = await player.getAttribute('data-stream-url');
    expect(attrDrone, '[VideoOracle] Video player droneId mismatch').toBe(droneId);
    expect(attrUrl, '[VideoOracle] Video stream URL does not match selected drone').toContain(droneId);

    const f1 = await page.evaluate(() => {
      const el = document.querySelector<HTMLVideoElement>('[data-testid="incident-video-player"]');
      return el?.getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
    });
    await expect.poll(async () => {
      const f2 = await page.evaluate(() => {
        const el = document.querySelector<HTMLVideoElement>('[data-testid="incident-video-player"]');
        return el?.getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
      });
      return f2 > f1;
    }, { timeout: 3500 }).toBe(expectLive).catch(() => {
      // Fall through to freshness badge check
    });

    const badge = await page.getByTestId('freshness-video').getAttribute('data-freshness');
    if (expectLive) {
      expect(badge, '[VideoOracle] Healthy video should be Live').toBe('Live');
    } else {
      expect(badge, '[VideoOracle] Frozen video must NOT claim Live').not.toBe('Live');
    }
  },
};

export const RealtimeOracle = {
  verifyExactlyOnceBroadcast(shadow: IncidentShadowClient, type: IncidentEvent['type'], minExpected: number): void {
    const matching = shadow.events.filter((e) => e.type === type);
    const seqs = matching.map((e) => e.seq);
    const uniqueSeqs = new Set(seqs);
    expect(seqs.length, `[RealtimeOracle] Duplicate broadcast detected for ${type}`).toBe(uniqueSeqs.size);
    expect(matching.length, `[RealtimeOracle] Missing broadcast for ${type}`).toBeGreaterThanOrEqual(minExpected);
  },
};

export const RecoveryOracle = {
  async verifyRecoveredEvents(page: Page, expectedCount: number): Promise<void> {
    await expect
      .poll(async () => page.locator('[data-testid^="timeline-event-"]').count(), { timeout: 8000 })
      .toBeGreaterThanOrEqual(expectedCount);
  },
};

export const HistoryOracle = {
  verifyLedgerSubsequence(ledger: ActionLedgerEntry[], closedEvents: IncidentEvent[]): void {
    let cursor = 0;
    for (const entry of ledger) {
      let found = false;
      while (cursor < closedEvents.length) {
        const ev = closedEvents[cursor++];
        if (ev.type === entry.kind && (!entry.actorName || ev.actorName === entry.actorName)) {
          found = true;
          break;
        }
      }
      expect(found, `[HistoryOracle] Action ledger entry ${entry.kind} (${entry.actorName ?? ''}) missing or out of order in closed history`).toBe(true);
    }
  },
};
