# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: incident.spec.ts >> Live Incident Response — Multi-User, Freshness, Map, Video & Audit >> [T08,T09,T10,T11,FR-1.5,FR-5.1,FR-5.2,FR-5.3,§8.3,§8.4,§8.5] Recovery, late join, close, ledger history & scrub-replay audit
- Location: scenarios\incident.spec.ts:203:3

# Error details

```
Error: expect(received).toBeTruthy()

Received: null
```

# Test source

```ts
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
  147 |       await u1.ctx.close();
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
> 226 |       expect(liveDigestAtK).toBeTruthy();
      |                             ^ Error: expect(received).toBeTruthy()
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
  248 |       // T10: Close incident & verify closed incident rejects live writes
  249 |       const closed = await closeIncident(inc.incident.id, inc.ownerToken);
  250 |       ledger.push({ kind: 'incident.closed' });
  251 |       const writeAfterClose = await apiJson(`/api/incidents/${inc.incident.id}/messages`, {
  252 |         method: 'POST',
  253 |         token: inc.ownerToken,
  254 |         body: { text: 'Should fail', clientEventId: 'fail-after-close' },
  255 |       });
  256 |       expect([403, 409], '[SecurityOracle] Closed incident accepted a live message').toContain(writeAfterClose.status);
  257 | 
  258 |       // T11: Reviewer opens read-only review & verifies ledger + scrub-replay digest
  259 |       const rev = await openContext(browser);
  260 |       await rev.page.goto(`${BASE_URL}/review/${inc.incident.id}#${closed.reviewerToken}`);
  261 |       await expect(rev.page.getByTestId('review-status')).toHaveText('closed');
  262 |       const closedEvents = await getIncidentEvents(inc.incident.id, closed.reviewerToken);
  263 |       HistoryOracle.verifyLedgerSubsequence(ledger, closedEvents);
  264 | 
  265 |       const scrubbedDigest = await rev.page.evaluate(
  266 |         (seq) => window.__REVIEW_QA__?.getDigestAtSeq(seq) ?? null,
  267 |         liveDigestAtK!.seq,
  268 |       );
  269 |       expect(scrubbedDigest, '[ScrubReplay] Review state at seq=k diverged from live state at seq=k').toEqual(liveDigestAtK);
  270 |       await rev.ctx.close();
  271 |     } finally {
  272 |       await u1.ctx.close();
  273 |     }
  274 |   });
  275 | 
  276 |   test('[FUZZ,FR-4.2,FR-4.3,§8.3] Seeded 3-user stateful fuzzer with digest convergence', async ({ browser }) => {
  277 |     const inc = await createIncident({
  278 |       title: 'Fuzz Convergence Incident',
  279 |       location: { latitude: 18.5204, longitude: 73.8567 },
  280 |       droneIds: ['drone-1'],
  281 |     });
  282 |     const seed = Number(process.env.FUZZ_SEED ?? 4242);
  283 | 
  284 |     const contexts = await Promise.all([openContext(browser), openContext(browser), openContext(browser)]);
  285 |     try {
  286 |       const users = [];
  287 |       for (let i = 0; i < 3; i++) {
  288 |         const name = `FuzzUser-${i + 1}`;
  289 |         await contexts[i].page.goto(joinUrl(inc.inviteUrlFragment));
  290 |         await contexts[i].page.getByTestId('join-name-input').fill(name);
  291 |         await contexts[i].page.getByTestId('join-submit-btn').click();
  292 |         await contexts[i].page.waitForURL(`**/incident/${inc.incident.id}*`);
  293 |         const sessionRaw = await contexts[i].page.evaluate(
  294 |           (id) => sessionStorage.getItem(`incident_session_${id}`),
  295 |           inc.incident.id,
  296 |         );
  297 |         const parsed = JSON.parse(sessionRaw!) as { token: string };
  298 |         users.push({ name, token: parsed.token, page: contexts[i].page });
  299 |       }
  300 |       await runSeededFuzzer(inc.incident.id, users, seed, 10);
  301 |     } finally {
  302 |       await Promise.all(contexts.map((c) => c.ctx.close()));
  303 |     }
  304 |   });
  305 | });
  306 | 
```