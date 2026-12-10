import { useEffect, useState } from 'react';
import { evaluateFreshness, type FreshnessState } from '@cockpit/protocol';
import { config } from '../config';
import { useIncidentStore } from '../store/incident.store';
import { FreshnessIndicator } from './FreshnessIndicator';

export function ParticipantsPanel() {
  const snapshot = useIncidentStore((s) => s.snapshot);
  const socketConnected = useIncidentStore((s) => s.connected);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  if (!snapshot) return null;

  return (
    <section className="panel" data-testid="participants-panel">
      <h2 className="panel-title">
        <span>Participants</span>
        <span className="pill" data-testid="participant-count">
          {snapshot.participants.filter((p) => !p.leftAt).length}
        </span>
      </h2>
      <ul className="participant-list">
        {snapshot.participants.map((p) => {
          const left = p.leftAt !== null;
          let locFreshness: FreshnessState = evaluateFreshness({
            kind: 'participant_location',
            nowMs: now,
            lastUpdatedAtMs: p.location?.updatedAt ?? null,
            sourceConnected: p.connected,
            viewerConnected: snapshot.status === 'closed' ? true : socketConnected,
            available: !left && p.location !== null,
          });
          // M9: Participant location never decays to Stale
          if (config.mutation === 'm9' && locFreshness === 'Stale') {
            locFreshness = 'Live';
          }
          const ageMs = p.location ? Math.max(0, now - p.location.updatedAt) : null;

          return (
            <li key={p.id} className="participant-item" data-testid={`participant-${p.id}`}>
              <div className="participant-main">
                <strong>{p.displayName}</strong>
                <span className="muted"> ({p.roleLabel})</span>
                <span
                  className="muted"
                  data-testid={`participant-conn-${p.id}`}
                  style={{ marginLeft: 6, fontSize: 11 }}
                >
                  {left ? 'left' : p.connected ? 'connected' : 'disconnected'}
                </span>
              </div>
              <FreshnessIndicator state={locFreshness} signal="participant_location" label="Loc" ageMs={ageMs} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
