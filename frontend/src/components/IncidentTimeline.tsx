import type { IncidentEvent, IncidentSnapshot } from '@cockpit/protocol';

interface Props {
  snapshot: IncidentSnapshot;
  events: IncidentEvent[];
  scrubSeq?: number | null;
  onScrubSeq?: (seq: number) => void;
}

function describeEvent(ev: IncidentEvent): string {
  const p = ev.payload as Record<string, unknown>;
  switch (ev.type) {
    case 'incident.created':
      return `Incident "${String(p.title ?? '')}" started`;
    case 'incident.closed':
      return 'Incident closed';
    case 'participant.joined':
      return `${ev.actorName} joined`;
    case 'participant.left':
      return `${ev.actorName} left`;
    case 'participant.connected':
      return `${ev.actorName} connected`;
    case 'participant.disconnected':
      return `${ev.actorName} disconnected`;
    case 'participant.location':
      return `${ev.actorName} updated location`;
    case 'annotation.created': {
      const ann = p.annotation as { label?: string; kind?: string } | undefined;
      return `${ev.actorName} marked ${ann?.kind ?? 'point'}: ${ann?.label ?? ''}`;
    }
    case 'message.sent': {
      const msg = p.message as { body?: string; recipientId?: string | null } | undefined;
      return `${ev.actorName} ${msg?.recipientId ? '(DM)' : ''}: ${msg?.body ?? ''}`;
    }
    case 'message.acked':
      return `${ev.actorName} acknowledged message`;
    case 'observation.created': {
      const obs = p.observation as { text?: string } | undefined;
      return `${ev.actorName} observed: ${obs?.text ?? ''}`;
    }
    default:
      return ev.type;
  }
}

export function IncidentTimeline({ snapshot, events, scrubSeq, onScrubSeq }: Props) {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const maxSeq = ordered.length > 0 ? ordered[ordered.length - 1].seq : snapshot.seq;
  const activeCount = snapshot.participants.filter((p) => !p.leftAt).length;

  return (
    <section className="panel" data-testid="incident-timeline-panel">
      <h2 className="panel-title">History & Catch-Up</h2>
      <div className="catchup-brief" data-testid="catchup-brief">
        <strong>Catch-up brief:</strong> {activeCount} active participants, {snapshot.annotations.length} map markers,{' '}
        {snapshot.observations.length} observations, {snapshot.messages.length} messages.
      </div>

      {onScrubSeq && maxSeq > 1 && (
        <div className="scrub-controls" data-testid="scrub-controls" style={{ margin: '8px 0' }}>
          <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>Scrub seq: {scrubSeq ?? maxSeq} / {maxSeq}</span>
            <input
              type="range"
              min={1}
              max={maxSeq}
              value={scrubSeq ?? maxSeq}
              onChange={(e) => onScrubSeq(Number(e.target.value))}
              data-testid="scrub-slider"
            />
          </label>
        </div>
      )}

      <ol className="timeline-list" data-testid="timeline-list">
        {ordered.map((ev) => (
          <li
            key={ev.seq}
            className={`timeline-item ${scrubSeq && ev.seq > scrubSeq ? 'muted' : ''}`}
            data-testid={`timeline-event-${ev.seq}`}
            data-seq={ev.seq}
            data-type={ev.type}
          >
            <span className="timeline-seq">#{ev.seq}</span>
            <span className="timeline-time">{new Date(ev.createdAt).toLocaleTimeString()}</span>
            <span className="timeline-desc">{describeEvent(ev)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
