# QA Harness Agent Skill & Oracle Rules (`qa/AGENTS.md`)

Read this before writing or modifying any test, oracle, fuzzer, or monitor in `qa/`.

## 1. Structural Independence Rule
- `qa/oracles/**`, `qa/monitors/**`, and `qa/fuzzer/**` **MUST NOT** import from `backend/` or `frontend/`.
- Allowed imports: `@cockpit/protocol` (shared contract types & `evaluateFreshness`), Playwright, Node stdlib, and `qa/`-local drivers.
- Enforced by ESLint `no-restricted-imports` in `qa/`.

## 2. Ground Truth Separation
- **Telemetry & Drone Position Ground Truth**: Connect an independent Shadow Client to the **operator `/` namespace** and poll `GET /api/control/state`. Do **not** use `/incident` for telemetry truth (that would mask `/incident` relay bugs).
- **Event Delivery Ground Truth**: Use an `/incident` Shadow Client to verify broadcast delivery and `seq` ordering.
- **History Ground Truth**: Maintain an **in-test Action Ledger** recording every user action and shadow-observed event. Assert that the Action Ledger is an ordered subsequence of the closed timeline. Never compare the UI only against the backend's own JSONL file.

## 3. Anti-Flake & Determinism Rules
1. **Never use `page.waitForTimeout()`** for application synchronization. Use `expect.poll()` or explicit state/event assertions.
2. Reset simulator (`POST /api/control/sim { action: "reset" }`) and clear all faults (`DELETE /api/control/fault`) before every test.
3. Create one fresh incident per test with unique participant names.
4. Zero retries on assertion failures.
5. Never trust the UI's own freshness label as ground truth: compute expected freshness independently from measured sample age and `evaluateFreshness()`.
6. For `MapOracle`, match Cesium entity `lon/lat` (read via `?qa=1` hook) against recent `global_position` samples **and** require the UI's claimed freshness to agree with the matching sample's age.

## 4. PRD Traceability
Every scenario in `qa/scenarios/*.spec.ts` must tag the PRD requirement IDs it verifies (e.g., `FR-1.4`, `§6.6`, `§8.1`) so the reporter emits a Requirement Coverage Matrix.

## 5. Mutation Blindness
`qa/` must **never** read `MUTATION` or `VITE_MUTATION`. The blind `run-matrix` script restarts the app with one mutation active and scores `qa/` output externally.
