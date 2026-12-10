# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: incident.spec.ts >> Live Incident Response — Multi-User, Freshness, Map, Video & Audit >> [T03,T04,T14,FR-2.2,FR-2.3,FR-4.3,§6.2,§6.6] Map marker sync, participant coords, drone position & 4Hz freshness monitor
- Location: scenarios\incident.spec.ts:86:3

# Error details

```
Test timeout of 60000ms exceeded.
```

```
Fixture "trace recording" timeout of 60000ms exceeded during teardown.
```

```
Error: browserContext.close: Target page, context or browser has been closed
```

# Test source

```ts
  47  |     });
  48  | 
  49  |     const u1 = await openContext(browser);
  50  |     const u2 = await openContext(browser, { width: 390, height: 844 }); // Mobile phone viewport
  51  |     const monitor = new FreshnessInvariantMonitor();
  52  | 
  53  |     try {
  54  |       await u1.page.goto(joinUrl(inc.inviteUrlFragment));
  55  |       await u1.page.getByTestId('join-name-input').fill('Chief Miller');
  56  |       await u1.page.getByTestId('join-role-input').fill('Fire Dept');
  57  |       // Rapid double-click Join
  58  |       await u1.page.getByTestId('join-submit-btn').evaluate((b) => {
  59  |         (b as HTMLButtonElement).click();
  60  |         (b as HTMLButtonElement).click();
  61  |       });
  62  |       await u1.page.waitForURL(`**/incident/${inc.incident.id}*`);
  63  |       monitor.start(u1.page);
  64  | 
  65  |       await u2.page.goto(joinUrl(inc.inviteUrlFragment));
  66  |       await u2.page.getByTestId('join-name-input').fill('Medic Sarah');
  67  |       await u2.page.getByTestId('join-submit-btn').click();
  68  |       await u2.page.waitForURL(`**/incident/${inc.incident.id}*`);
  69  | 
  70  |       await expect.poll(async () => Number(await u1.page.getByTestId('participant-count').textContent())).toBe(3);
  71  |       await IncidentOracle.verifyMembershipMatches(u1.page, inc.incident.id, inc.ownerToken);
  72  | 
  73  |       // Mobile tab bar usable on 390x844
  74  |       await expect(u2.page.getByTestId('mobile-tab-bar')).toBeVisible();
  75  |       await u2.page.getByTestId('mobile-tab-chat').click();
  76  |       await expect(u2.page.getByTestId('incident-chat-panel')).toBeVisible();
  77  | 
  78  |       monitor.assertClean();
  79  |     } finally {
  80  |       monitor.stop();
  81  |       await u1.ctx.close();
  82  |       await u2.ctx.close();
  83  |     }
  84  |   });
  85  | 
  86  |   test('[T03,T04,T14,FR-2.2,FR-2.3,FR-4.3,§6.2,§6.6] Map marker sync, participant coords, drone position & 4Hz freshness monitor', async ({ browser }) => {
  87  |     const inc = await createIncident({
  88  |       title: 'Tank 3 Leak',
  89  |       location: { latitude: 18.5204, longitude: 73.8567 },
  90  |       droneIds: ['drone-1'],
  91  |     });
  92  |     const shadowTel = new TelemetryShadowClient();
  93  |     const shadowInc = new IncidentShadowClient();
  94  |     await shadowTel.connect(['drone-1']);
  95  |     await shadowInc.connect(inc.incident.id, inc.ownerToken);
  96  | 
  97  |     const u1 = await openContext(browser);
  98  |     const u2 = await openContext(browser);
  99  |     const monitor = new FreshnessInvariantMonitor();
  100 | 
  101 |     try {
  102 |       await u1.page.goto(joinUrl(inc.inviteUrlFragment));
  103 |       await u1.page.getByTestId('join-name-input').fill('Pilot A');
  104 |       await u1.page.getByTestId('join-submit-btn').click();
  105 |       await u1.page.waitForURL(`**/incident/${inc.incident.id}*`);
  106 |       monitor.start(u1.page);
  107 | 
  108 |       await u2.page.goto(joinUrl(inc.inviteUrlFragment));
  109 |       await u2.page.getByTestId('join-name-input').fill('Crew B');
  110 |       await u2.page.getByTestId('join-submit-btn').click();
  111 |       await u2.page.waitForURL(`**/incident/${inc.incident.id}*`);
  112 | 
  113 |       // Wait for drone telemetry on map
  114 |       await expect.poll(async () => (await u1.page.evaluate(() => window.__INCIDENT_QA__?.getEntities() ?? [])).some((e) => e.kind === 'drone')).toBe(true);
  115 |       await MapOracle.verifyDronePositionAndFreshness(u1.page, 'drone-1', shadowTel);
  116 | 
  117 |       // User A creates a point marker via API (or UI) and verify User B + Shadow receive once
  118 |       const snap = await apiJson<{ participants: Array<{ id: string; displayName: string }> }>(`/api/incidents/${inc.incident.id}`, { token: inc.ownerToken });
  119 |       const crewB = snap.data.participants.find((p) => p.displayName === 'Crew B')!;
  120 |       await apiJson(`/api/incidents/${inc.incident.id}/location`, {
  121 |         method: 'PATCH',
  122 |         token: inc.ownerToken,
  123 |         body: { latitude: 18.521, longitude: 73.857 },
  124 |       });
  125 |       await expect.poll(async () => (await u1.page.evaluate(() => window.__INCIDENT_QA__?.getEntities() ?? [])).some((e) => e.kind === 'participant')).toBe(true);
  126 |       await MapOracle.verifyParticipantCoords(u1.page, inc.incident.ownerId, 18.5204, 73.8567);
  127 | 
  128 |       await apiJson(`/api/incidents/${inc.incident.id}/annotations`, {
  129 |         method: 'POST',
  130 |         token: inc.ownerToken,
  131 |         body: {
  132 |           kind: 'point',
  133 |           label: 'Venting Cylinder',
  134 |           geometry: { type: 'Point', coordinates: [73.8572, 18.5209] },
  135 |           clientEventId: 'ann-t03-1',
  136 |         },
  137 |       });
  138 |       await expect.poll(() => shadowInc.events.filter((e) => e.type === 'annotation.created').length).toBe(1);
  139 |       RealtimeOracle.verifyExactlyOnceBroadcast(shadowInc, 'annotation.created', 1);
  140 |       expect(crewB).toBeTruthy();
  141 | 
  142 |       monitor.assertClean();
  143 |     } finally {
  144 |       monitor.stop();
  145 |       shadowTel.disconnect();
  146 |       shadowInc.disconnect();
> 147 |       await u1.ctx.close();
      |       ^ Error: browserContext.close: Target page, context or browser has been closed
  148 |       await u2.ctx.close();
  149 |     }
  150 |   });
  151 | 
  152 |   test('[T05,T06,T07,T12,FR-3.2,FR-3.3,§8.1] Telemetry switch, dynamic fields, video freeze, socket-delay 4000ms & drone removal', async ({ browser }) => {
  153 |     const inc = await createIncident({
  154 |       title: 'Substation Flood',
  155 |       location: { latitude: 18.5204, longitude: 73.8567 },
  156 |       droneIds: ['drone-1', 'drone-2'],
  157 |     });
  158 |     const u1 = await openContext(browser);
  159 |     const monitor = new FreshnessInvariantMonitor();
  160 | 
  161 |     try {
  162 |       await u1.page.goto(joinUrl(inc.inviteUrlFragment));
  163 |       await u1.page.getByTestId('join-name-input').fill('Commander');
  164 |       await u1.page.getByTestId('join-submit-btn').click();
  165 |       await u1.page.waitForURL(`**/incident/${inc.incident.id}*`);
  166 |       monitor.start(u1.page);
  167 | 
  168 |       // Verify drone-1 telemetry & video identity
  169 |       await expect(u1.page.getByTestId('telemetry-field-flight_status.flight_status')).toBeVisible({ timeout: 10_000 });
  170 |       await expect(u1.page.getByTestId('freshness-video')).toHaveAttribute('data-freshness', 'Live', { timeout: 10_000 });
  171 |       await TelemetryOracle.verifyDroneTelemetryMatchesSim(u1.page, 'drone-1');
  172 |       await VideoOracle.verifyStreamIdentityAndProgression(u1.page, 'drone-1', true);
  173 | 
  174 |       // T07: Switch to drone-2 and verify telemetry & video stream identity match drone-2
  175 |       await u1.page.getByTestId('drone-tab-drone-2').click();
  176 |       await expect(u1.page.getByTestId('incident-video-drone')).toHaveText('drone-2');
  177 |       await expect(u1.page.getByTestId('freshness-video')).toHaveAttribute('data-freshness', 'Live', { timeout: 10_000 });
  178 |       await TelemetryOracle.verifyDroneTelemetryMatchesSim(u1.page, 'drone-2');
  179 |       await VideoOracle.verifyStreamIdentityAndProgression(u1.page, 'drone-2', true);
  180 | 
  181 |       // T06: Freeze video and verify UI stops claiming Live
  182 |       await injectFault({ kind: 'video-freeze', deviceId: 'drone-2', seconds: 8 });
  183 |       await expect
  184 |         .poll(async () => u1.page.getByTestId('freshness-video').getAttribute('data-freshness'), { timeout: 10_000 })
  185 |         .not.toBe('Live');
  186 |       await VideoOracle.verifyStreamIdentityAndProgression(u1.page, 'drone-2', false);
  187 |       await clearFaults();
  188 | 
  189 |       // T05: Inject 4000ms socket-delay (clearly beyond 2.5s Live threshold)
  190 |       await injectFault({ kind: 'socket-delay', value: 4000 });
  191 |       await expect
  192 |         .poll(async () => u1.page.getByTestId('freshness-telemetry').getAttribute('data-freshness'), { timeout: 10_000 })
  193 |         .not.toBe('Live');
  194 |       await clearFaults();
  195 | 
  196 |       monitor.assertClean();
  197 |     } finally {
  198 |       monitor.stop();
  199 |       await u1.ctx.close();
  200 |     }
  201 |   });
  202 | 
  203 |   test('[T08,T09,T10,T11,FR-1.5,FR-5.1,FR-5.2,FR-5.3,§8.3,§8.4,§8.5] Recovery, late join, close, ledger history & scrub-replay audit', async ({ browser }) => {
  204 |     const inc = await createIncident({
  205 |       title: 'Bridge Collapse',
  206 |       location: { latitude: 18.5204, longitude: 73.8567 },
  207 |       droneIds: ['drone-1'],
  208 |     });
  209 |     const ledger: ActionLedgerEntry[] = [{ kind: 'incident.created' }];
  210 | 
  211 |     const u1 = await openContext(browser);
  212 |     try {
  213 |       await u1.page.goto(joinUrl(inc.inviteUrlFragment));
  214 |       await u1.page.getByTestId('join-name-input').fill('Lead A');
  215 |       await u1.page.getByTestId('join-submit-btn').click();
  216 |       await u1.page.waitForURL(`**/incident/${inc.incident.id}*`);
  217 |       ledger.push({ kind: 'participant.joined', actorName: 'Lead A' });
  218 | 
  219 |       // Send a message and capture live digest at seq=k for scrub-replay audit
  220 |       await u1.page.getByTestId('chat-input').fill('Evacuate north gate');
  221 |       await u1.page.getByTestId('chat-send-btn').click();
  222 |       ledger.push({ kind: 'message.sent', actorName: 'Lead A' });
  223 |       await expect.poll(async () => u1.page.locator('[data-testid^="chat-msg-"]').count()).toBe(1);
  224 | 
  225 |       const liveDigestAtK = await u1.page.evaluate(() => window.__INCIDENT_QA__?.getDigest() ?? null);
  226 |       expect(liveDigestAtK).toBeTruthy();
  227 | 
  228 |       // T08: Kick sockets, send another event while disconnected, verify recovery via afterSeq
  229 |       await injectFault({ kind: 'socket-kick' });
  230 |       await apiJson(`/api/incidents/${inc.incident.id}/messages`, {
  231 |         method: 'POST',
  232 |         token: inc.ownerToken,
  233 |         body: { text: 'Message during kick', clientEventId: 'msg-during-kick' },
  234 |       });
  235 |       ledger.push({ kind: 'message.sent' });
  236 |       await RecoveryOracle.verifyRecoveredEvents(u1.page, ledger.length);
  237 | 
  238 |       // T09: Late joiner receives complete prior context
  239 |       const late = await openContext(browser);
  240 |       await late.page.goto(joinUrl(inc.inviteUrlFragment));
  241 |       await late.page.getByTestId('join-name-input').fill('Hazmat Late');
  242 |       await late.page.getByTestId('join-submit-btn').click();
  243 |       await late.page.waitForURL(`**/incident/${inc.incident.id}*`);
  244 |       ledger.push({ kind: 'participant.joined', actorName: 'Hazmat Late' });
  245 |       await expect(late.page.getByTestId('catchup-brief')).toContainText('2 messages');
  246 |       await late.ctx.close();
  247 | 
```