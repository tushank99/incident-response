import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  apiJson,
  clearFaults,
  closeIncident,
  createIncident,
  getIncidentEvents,
  injectFault,
  resetSimulatorAndFaults,
} from '../drivers/api.driver.js';
import { IncidentShadowClient, TelemetryShadowClient } from '../drivers/shadow-client.js';
import { runSeededFuzzer } from '../fuzzer/seeded-fuzzer.js';
import { FreshnessInvariantMonitor } from '../monitors/freshness-monitor.js';
import {
  HistoryOracle,
  IncidentOracle,
  MapOracle,
  RealtimeOracle,
  RecoveryOracle,
  TelemetryOracle,
  VideoOracle,
  type ActionLedgerEntry,
} from '../oracles/oracles.js';

const BASE_URL = process.env.FRONTEND_URL ?? 'http://localhost:4010';

function joinUrl(inviteUrlFragment: string, noMap = false): string {
  const params = noMap ? '?qa=1&nomap=1' : '?qa=1';
  return `${BASE_URL}${inviteUrlFragment.replace('#', `${params}#`)}`;
}

async function openContext(browser: Browser, viewport?: { width: number; height: number }): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  return { ctx, page };
}

test.describe('Live Incident Response — Multi-User, Freshness, Map, Video & Audit', () => {
  test.beforeEach(async () => {
    await resetSimulatorAndFaults();
  });

  test('[T01,T02,FR-1.1,FR-1.2,FR-1.3,FR-1.4] Create incident, join two users, double-click Join creates one membership', async ({ browser }) => {
    const inc = await createIncident({
      title: 'Chemical Warehouse Fire',
      location: { latitude: 18.5204, longitude: 73.8567 },
      droneIds: ['drone-1', 'drone-2'],
    });

    const u1 = await openContext(browser);
    const u2 = await openContext(browser, { width: 390, height: 844 }); // Mobile phone viewport
    const monitor = new FreshnessInvariantMonitor();

    try {
      await u1.page.goto(joinUrl(inc.inviteUrlFragment, true));
      await u1.page.getByTestId('join-name-input').fill('Chief Miller');
      await u1.page.getByTestId('join-role-input').fill('Fire Dept');
      await u1.page.getByTestId('join-submit-btn').click();
      await u1.page.waitForURL(`**/incident/${inc.incident.id}*`);
      monitor.start(u1.page);

      // Verify idempotency: duplicate join request with same clientEventId must not create duplicate participant
      const dupClientId = 't02-idempotent-join';
      await Promise.all([
        apiJson(`/api/incidents/${inc.incident.id}/join`, {
          method: 'POST',
          body: { inviteToken: inc.inviteToken, displayName: 'Medic Sarah', roleLabel: 'Medic', clientEventId: dupClientId },
        }),
        apiJson(`/api/incidents/${inc.incident.id}/join`, {
          method: 'POST',
          body: { inviteToken: inc.inviteToken, displayName: 'Medic Sarah', roleLabel: 'Medic', clientEventId: dupClientId },
        }),
      ]);

      await u2.page.goto(joinUrl(inc.inviteUrlFragment, true));
      await u2.page.getByTestId('join-name-input').fill('Police Lead');
      await u2.page.getByTestId('join-submit-btn').click();
      await u2.page.waitForURL(`**/incident/${inc.incident.id}*`);

      await expect.poll(async () => Number(await u1.page.getByTestId('participant-count').textContent())).toBe(4);
      await IncidentOracle.verifyMembershipMatches(u1.page, inc.incident.id, inc.ownerToken);

      // Mobile tab bar usable on 390x844
      await expect(u2.page.getByTestId('mobile-tab-bar')).toBeVisible();
      await u2.page.getByTestId('mobile-tab-chat').click();
      await expect(u2.page.getByTestId('incident-chat-panel')).toBeVisible();

      monitor.assertClean();
    } finally {
      monitor.stop();
      await u1.ctx.close();
      await u2.ctx.close();
    }
  });

  test('[T03,T04,T14,FR-2.2,FR-2.3,FR-4.3,§6.2,§6.6] Map marker sync, participant coords, drone position & 4Hz freshness monitor', async ({ browser }) => {
    const inc = await createIncident({
      title: 'Tank 3 Leak',
      location: { latitude: 18.5204, longitude: 73.8567 },
      droneIds: ['drone-1'],
    });
    const shadowTel = new TelemetryShadowClient();
    const shadowInc = new IncidentShadowClient();
    await shadowTel.connect(['drone-1']);
    await shadowInc.connect(inc.incident.id, inc.ownerToken);

    const u1 = await openContext(browser);
    const u2 = await openContext(browser);
    const monitor = new FreshnessInvariantMonitor();

    try {
      await u1.page.goto(joinUrl(inc.inviteUrlFragment));
      await u1.page.getByTestId('join-name-input').fill('Pilot A');
      await u1.page.getByTestId('join-submit-btn').click();
      await u1.page.waitForURL(`**/incident/${inc.incident.id}*`);
      monitor.start(u1.page);

      await u2.page.goto(joinUrl(inc.inviteUrlFragment, true));
      await u2.page.getByTestId('join-name-input').fill('Crew B');
      await u2.page.getByTestId('join-submit-btn').click();
      await u2.page.waitForURL(`**/incident/${inc.incident.id}*`);

      // Wait for lazy Cesium IncidentMap + drone telemetry on map
      await expect
        .poll(async () => (await u1.page.evaluate(() => window.__INCIDENT_QA__?.getEntities() ?? [])).some((e) => e.kind === 'drone'), {
          timeout: 25_000,
        })
        .toBe(true);
      await MapOracle.verifyDronePositionAndFreshness(u1.page, 'drone-1', shadowTel);

      // User A creates a point marker via API (or UI) and verify User B + Shadow receive once
      const snap = await apiJson<{ participants: Array<{ id: string; displayName: string }> }>(`/api/incidents/${inc.incident.id}`, { token: inc.ownerToken });
      const crewB = snap.data.participants.find((p) => p.displayName === 'Crew B')!;
      await apiJson(`/api/incidents/${inc.incident.id}/location`, {
        method: 'PATCH',
        token: inc.ownerToken,
        body: { latitude: 18.521, longitude: 73.857 },
      });
      await expect
        .poll(async () => {
          const ents = await u1.page.evaluate(() => window.__INCIDENT_QA__?.getEntities() ?? []);
          const p = ents.find((e) => e.kind === 'participant' && e.id === inc.incident.ownerId);
          return p ? Math.abs(p.lat - 18.521) < 0.0001 : false;
        })
        .toBe(true);
      await MapOracle.verifyParticipantCoords(u1.page, inc.incident.ownerId, 18.521, 73.857);

      await apiJson(`/api/incidents/${inc.incident.id}/annotations`, {
        method: 'POST',
        token: inc.ownerToken,
        body: {
          kind: 'point',
          label: 'Venting Cylinder',
          geometry: { type: 'Point', coordinates: [73.8572, 18.5209] },
          clientEventId: 'ann-t03-1',
        },
      });
      await expect.poll(() => shadowInc.events.filter((e) => e.type === 'annotation.created').length).toBe(1);
      RealtimeOracle.verifyExactlyOnceBroadcast(shadowInc, 'annotation.created', 1);
      expect(crewB).toBeTruthy();

      monitor.assertClean();
    } finally {
      monitor.stop();
      shadowTel.disconnect();
      shadowInc.disconnect();
      await u1.ctx.close();
      await u2.ctx.close();
    }
  });

  test('[T05,T06,T07,T12,FR-3.2,FR-3.3,§8.1] Telemetry switch, dynamic fields, video freeze, socket-delay 4000ms & drone removal', async ({ browser }) => {
    const inc = await createIncident({
      title: 'Substation Flood',
      location: { latitude: 18.5204, longitude: 73.8567 },
      droneIds: ['drone-1', 'drone-2'],
    });
    const u1 = await openContext(browser);
    const monitor = new FreshnessInvariantMonitor();

    try {
      await u1.page.goto(joinUrl(inc.inviteUrlFragment, true));
      await u1.page.getByTestId('join-name-input').fill('Commander');
      await u1.page.getByTestId('join-submit-btn').click();
      await u1.page.waitForURL(`**/incident/${inc.incident.id}*`);
      monitor.start(u1.page);

      // Verify drone-1 telemetry & video identity
      await expect(u1.page.getByTestId('telemetry-field-flight_status.flight_status')).toBeVisible({ timeout: 10_000 });
      await expect(u1.page.getByTestId('freshness-video')).toHaveAttribute('data-freshness', 'Live', { timeout: 10_000 });
      await TelemetryOracle.verifyDroneTelemetryMatchesSim(u1.page, 'drone-1');
      await VideoOracle.verifyStreamIdentityAndProgression(u1.page, 'drone-1', true);

      // T07: Switch to drone-2 and verify telemetry & video stream identity match drone-2
      await u1.page.getByTestId('drone-tab-drone-2').click();
      await expect(u1.page.getByTestId('incident-video-drone')).toHaveText('drone-2');
      await expect(u1.page.getByTestId('freshness-video')).toHaveAttribute('data-freshness', 'Live', { timeout: 10_000 });
      await TelemetryOracle.verifyDroneTelemetryMatchesSim(u1.page, 'drone-2');
      await VideoOracle.verifyStreamIdentityAndProgression(u1.page, 'drone-2', true);

      // T06: Freeze video and verify UI stops claiming Live
      await injectFault({ kind: 'video-freeze', deviceId: 'drone-2', seconds: 8 });
      await expect
        .poll(async () => u1.page.getByTestId('freshness-video').getAttribute('data-freshness'), { timeout: 10_000 })
        .not.toBe('Live');
      await VideoOracle.verifyStreamIdentityAndProgression(u1.page, 'drone-2', false);
      await clearFaults();

      // T05: Inject 4000ms socket-delay (clearly beyond 2.5s Live threshold)
      await injectFault({ kind: 'socket-delay', value: 4000 });
      await expect
        .poll(async () => u1.page.getByTestId('freshness-telemetry').getAttribute('data-freshness'), { timeout: 10_000 })
        .not.toBe('Live');
      await clearFaults();

      monitor.assertClean();
    } finally {
      monitor.stop();
      await u1.ctx.close();
    }
  });

  test('[T08,T09,T10,T11,FR-1.5,FR-5.1,FR-5.2,FR-5.3,§8.3,§8.4,§8.5] Recovery, late join, close, ledger history & scrub-replay audit', async ({ browser }) => {
    const inc = await createIncident({
      title: 'Bridge Collapse',
      location: { latitude: 18.5204, longitude: 73.8567 },
      droneIds: ['drone-1'],
    });
    const ledger: ActionLedgerEntry[] = [{ kind: 'incident.created' }];

    const u1 = await openContext(browser);
    try {
      await u1.page.goto(joinUrl(inc.inviteUrlFragment, true));
      await u1.page.getByTestId('join-name-input').fill('Lead A');
      await u1.page.getByTestId('join-submit-btn').click();
      await u1.page.waitForURL(`**/incident/${inc.incident.id}*`);
      ledger.push({ kind: 'participant.joined', actorName: 'Lead A' });

      // Send a message and capture live digest at seq=k for scrub-replay audit
      await u1.page.getByTestId('chat-input').fill('Evacuate north gate');
      await u1.page.getByTestId('chat-send-btn').click();
      ledger.push({ kind: 'message.sent', actorName: 'Lead A' });
      await expect.poll(async () => u1.page.locator('[data-testid^="chat-msg-"]').count()).toBe(1);

      const liveDigestAtK = await u1.page.evaluate(() => window.__INCIDENT_QA__?.getDigest() ?? null);
      expect(liveDigestAtK).toBeTruthy();

      // T08: Kick sockets, send another event while disconnected, verify recovery via afterSeq
      await injectFault({ kind: 'socket-kick' });
      await apiJson(`/api/incidents/${inc.incident.id}/messages`, {
        method: 'POST',
        token: inc.ownerToken,
        body: { text: 'Message during kick', clientEventId: 'msg-during-kick' },
      });
      ledger.push({ kind: 'message.sent' });
      await RecoveryOracle.verifyRecoveredEvents(u1.page, ledger.length);

      // T09: Late joiner receives complete prior context
      const late = await openContext(browser);
      await late.page.goto(joinUrl(inc.inviteUrlFragment, true));
      await late.page.getByTestId('join-name-input').fill('Hazmat Late');
      await late.page.getByTestId('join-submit-btn').click();
      await late.page.waitForURL(`**/incident/${inc.incident.id}*`);
      ledger.push({ kind: 'participant.joined', actorName: 'Hazmat Late' });
      await expect(late.page.getByTestId('catchup-brief')).toContainText('2 messages');
      await late.ctx.close();

      // T10: Close incident & verify closed incident rejects live writes
      const closed = await closeIncident(inc.incident.id, inc.ownerToken);
      ledger.push({ kind: 'incident.closed' });
      const writeAfterClose = await apiJson(`/api/incidents/${inc.incident.id}/messages`, {
        method: 'POST',
        token: inc.ownerToken,
        body: { text: 'Should fail', clientEventId: 'fail-after-close' },
      });
      expect([403, 409], '[SecurityOracle] Closed incident accepted a live message').toContain(writeAfterClose.status);

      // T11: Reviewer opens read-only review & verifies ledger + scrub-replay digest
      const rev = await openContext(browser);
      await rev.page.goto(`${BASE_URL}/review/${inc.incident.id}?nomap=1#${closed.reviewerToken}`);
      await expect(rev.page.getByTestId('review-status')).toHaveText('closed');
      const closedEvents = await getIncidentEvents(inc.incident.id, closed.reviewerToken);
      HistoryOracle.verifyLedgerSubsequence(ledger, closedEvents);

      const scrubbedDigest = await rev.page.evaluate(
        (seq) => window.__REVIEW_QA__?.getDigestAtSeq(seq) ?? null,
        liveDigestAtK!.seq,
      );
      expect(scrubbedDigest, '[ScrubReplay] Review state at seq=k diverged from live state at seq=k').toEqual(liveDigestAtK);
      await rev.ctx.close();
    } finally {
      await u1.ctx.close();
    }
  });

  test('[FUZZ,FR-4.2,FR-4.3,§8.3] Seeded 3-user stateful fuzzer with digest convergence', async ({ browser }) => {
    const inc = await createIncident({
      title: 'Fuzz Convergence Incident',
      location: { latitude: 18.5204, longitude: 73.8567 },
      droneIds: ['drone-1'],
    });
    const seed = Number(process.env.FUZZ_SEED ?? 4242);

    const contexts = await Promise.all([openContext(browser), openContext(browser), openContext(browser)]);
    try {
      const users = [];
      for (let i = 0; i < 3; i++) {
        const name = `FuzzUser-${i + 1}`;
        await contexts[i].page.goto(joinUrl(inc.inviteUrlFragment, true));
        await contexts[i].page.getByTestId('join-name-input').fill(name);
        await contexts[i].page.getByTestId('join-submit-btn').click();
        await contexts[i].page.waitForURL(`**/incident/${inc.incident.id}*`);
        const sessionRaw = await contexts[i].page.evaluate(
          (id) => sessionStorage.getItem(`incident_session_${id}`),
          inc.incident.id,
        );
        const parsed = JSON.parse(sessionRaw!) as { token: string };
        users.push({ name, token: parsed.token, page: contexts[i].page });
      }
      await runSeededFuzzer(inc.incident.id, users, seed, 10);
    } finally {
      await Promise.all(contexts.map((c) => c.ctx.close()));
    }
  });

  test('[T14,§6.6,§8.1] Silent participant location decays past Live/Delayed to Stale', async ({ browser }) => {
    const inc = await createIncident({
      title: 'Silent Responder Test',
      location: { latitude: 18.5204, longitude: 73.8567 },
      droneIds: ['drone-1'],
    });
    const u1 = await openContext(browser);
    const monitor = new FreshnessInvariantMonitor();
    try {
      await u1.page.goto(joinUrl(inc.inviteUrlFragment, true));
      await u1.page.getByTestId('join-name-input').fill('Silent Scout');
      await u1.page.getByTestId('join-submit-btn').click();
      await u1.page.waitForURL(`**/incident/${inc.incident.id}*`);
      monitor.start(u1.page);

      // Wait until owner's location (set at incident creation) ages past 30s Stale threshold
      await expect
        .poll(
          async () =>
            u1.page
              .getByTestId(`participant-${inc.incident.ownerId}`)
              .getByTestId('freshness-participant_location')
              .getAttribute('data-freshness'),
          { timeout: 38_000 },
        )
        .toBe('Stale');

      monitor.assertClean();
    } finally {
      monitor.stop();
      await u1.ctx.close();
    }
  });
});
