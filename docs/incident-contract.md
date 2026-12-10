# Live Incident Response — Architecture & API Contract

## 1. Access & Security Model (FR-1.1 – FR-1.6, §8.4)
- **Incident Creation (`POST /api/incidents`)**:
  - Generates a 256-bit `inviteToken` (stored only as SHA-256 hash) and an `ownerToken`.
  - Invite links use a **URL fragment** (`/join/:id#token`), never a query string, so tokens stay out of server logs and `Referer` headers.
- **Joining (`POST /api/incidents/:id/join`)**:
  - Accepts `{ inviteToken, displayName, roleLabel?, clientEventId }`.
  - `clientEventId` is generated **once per join attempt** in the UI; double-clicking Join sends the same `clientEventId` and returns the existing participant/session without creating a duplicate.
  - Issues a participant `sessionToken` scoped strictly to `incidentId`.
- **Closing & Reviewer Resolution (§6.7 vs §5)**:
  - `POST /api/incidents/:id/close` (owner only) marks the incident `closed`, **immediately invalidates all participant session tokens and invite tokens**, disconnects live `/incident` sockets for participants, and issues a **separate read-only `reviewerToken`** to the owner.
  - Closed incidents reject all live writes (`409 Conflict` / `403 Forbidden`).
  - Reviewers use `reviewerToken` on `GET /api/incidents/:id` and `GET /api/incidents/:id/events` for read-only historical reconstruction and scrub-replay.

## 2. Persistence & Ordered Event Log (FR-5.1 – FR-5.3, §8.5)
- **Append-only JSONL**: Each incident writes committed events to `${DATA_DIR}/<incidentId>.jsonl` (outside watched source directories; backed by Docker volume `/data/incidents`).
- **In-memory projection**: Rebuilt from JSONL files on backend startup so state survives container/process restarts.
- **Monotonic `seq`**: Allocated atomically per incident on append; `/incident` socket broadcasts happen **only after** the JSONL append succeeds.
- **Late join & reconnect**: Client receives `IncidentSnapshot` at `seq = N`, then fetches `GET /api/incidents/:id/events?afterSeq=N` and deduplicates incoming `incident:event` messages on `seq`.

## 3. Socket.IO Namespaces
- `/` (existing): Unauthenticated operator cockpit namespace. Retained for `CockpitPage.tsx` and QA ground-truth telemetry shadow client.
- `/incident` (new): Requires `auth: { token, incidentId }`. Server validates token, joins `incident:<id>`, and relays **only** `incident:telemetry` for `droneIds` attached to that incident.

## 4. Freshness Policy (§8.1)
Evaluated via `evaluateFreshness()` in `protocol/src/index.ts`:
- **States**: `Live`, `Delayed`, `Stale`, `Disconnected`, `Unavailable`.
- **Thresholds**:
  - `telemetry` (1 Hz): Live `<= 2500 ms`, Delayed `<= 6000 ms`, else Stale.
  - `position` (2 Hz): Live `<= 1500 ms`, Delayed `<= 4000 ms`, else Stale.
  - `participant_location`: Live `<= 12000 ms`, Delayed `<= 30000 ms`, else Stale.
  - `video` (decoded frames): Live `<= 2000 ms`, Delayed `<= 4500 ms`, else Stale.
- **Disconnects / Removal**:
  - Viewer socket disconnected → `Disconnected`
  - Simulator offline (`heartbeat.connected === false` or sim disconnected) → `Disconnected`
  - Drone removed (`DELETE /api/control/drones/:id`) → `Unavailable`
