import { createHash, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type {
  IncidentAnnotation,
  IncidentEvent,
  IncidentMessage,
  IncidentObservation,
  IncidentParticipant,
  IncidentSnapshot,
} from '@cockpit/protocol';

export interface IncidentAuthMeta {
  incidentId: string;
  inviteTokenHash: string;
  ownerTokenHash: string;
  reviewerTokenHash: string | null;
  /** tokenHash -> participantId */
  participantTokens: Record<string, string>;
}

export interface IncidentRecord {
  snapshot: IncidentSnapshot;
  events: IncidentEvent[];
  meta: IncidentAuthMeta;
  /** clientEventId -> event seq */
  idempotency: Map<string, number>;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateToken(): string {
  return randomBytes(32).toString('hex');
}

export function applyEventToSnapshot(snap: IncidentSnapshot, ev: IncidentEvent): void {
  snap.seq = ev.seq;
  const p = ev.payload as Record<string, unknown>;
  switch (ev.type) {
    case 'incident.created':
      break;
    case 'incident.closed':
      snap.status = 'closed';
      snap.closedAt = ev.createdAt;
      break;
    case 'participant.joined': {
      const part = p.participant as IncidentParticipant;
      if (!snap.participants.some((x) => x.id === part.id)) {
        snap.participants.push(part);
      }
      break;
    }
    case 'participant.left': {
      const target = snap.participants.find((x) => x.id === ev.actorId);
      if (target) {
        target.leftAt = ev.createdAt;
        target.connected = false;
      }
      break;
    }
    case 'participant.connected': {
      const target = snap.participants.find((x) => x.id === ev.actorId);
      if (target) {
        target.connected = true;
        target.lastSeenAt = ev.createdAt;
      }
      break;
    }
    case 'participant.disconnected': {
      const target = snap.participants.find((x) => x.id === ev.actorId);
      if (target) {
        target.connected = false;
      }
      break;
    }
    case 'participant.location': {
      const target = snap.participants.find((x) => x.id === ev.actorId);
      if (target) {
        target.location = {
          latitude: p.latitude as number,
          longitude: p.longitude as number,
          updatedAt: ev.createdAt,
        };
        target.lastSeenAt = ev.createdAt;
      }
      break;
    }
    case 'annotation.created': {
      const ann = p.annotation as IncidentAnnotation;
      if (!snap.annotations.some((x) => x.id === ann.id)) {
        snap.annotations.push(ann);
      }
      break;
    }
    case 'message.sent': {
      const msg = p.message as IncidentMessage;
      if (!snap.messages.some((x) => x.id === msg.id)) {
        snap.messages.push(msg);
      }
      break;
    }
    case 'message.acked': {
      const messageId = p.messageId as string;
      const msg = snap.messages.find((x) => x.id === messageId);
      if (msg && !msg.ackedBy.includes(ev.actorId)) {
        msg.ackedBy.push(ev.actorId);
      }
      break;
    }
    case 'observation.created': {
      const obs = p.observation as IncidentObservation;
      if (!snap.observations.some((x) => x.id === obs.id)) {
        snap.observations.push(obs);
      }
      break;
    }
    case 'drone.removed': {
      const droneId = p.droneId as string;
      snap.droneIds = snap.droneIds.filter((id) => id !== droneId);
      break;
    }
    case 'drone.alert':
      break;
  }
}

export class IncidentStore {
  private records = new Map<string, IncidentRecord>();

  constructor(private readonly dataDir: string) {
    mkdirSync(this.dataDir, { recursive: true });
    this.loadAll();
  }

  private logPath(incidentId: string): string {
    return join(this.dataDir, `${incidentId}.jsonl`);
  }

  private metaPath(incidentId: string): string {
    return join(this.dataDir, `${incidentId}.meta.json`);
  }

  private loadAll(): void {
    const files = readdirSync(this.dataDir);
    for (const file of files) {
      if (!file.endsWith('.meta.json')) continue;
      const incidentId = file.replace(/\.meta\.json$/, '');
      try {
        const meta = JSON.parse(readFileSync(this.metaPath(incidentId), 'utf8')) as IncidentAuthMeta;
        const logFile = this.logPath(incidentId);
        if (!existsSync(logFile)) continue;
        const lines = readFileSync(logFile, 'utf8')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const events = lines.map((l) => JSON.parse(l) as IncidentEvent);
        if (events.length === 0) continue;
        const first = events[0];
        const p0 = first.payload as {
          title: string;
          location: { latitude: number; longitude: number };
          droneIds: string[];
          ownerId: string;
        };
        const snapshot: IncidentSnapshot = {
          id: incidentId,
          title: p0.title,
          status: 'active',
          location: p0.location,
          droneIds: [...p0.droneIds],
          ownerId: p0.ownerId,
          createdAt: first.createdAt,
          closedAt: null,
          seq: 0,
          participants: [],
          annotations: [],
          messages: [],
          observations: [],
        };
        const idempotency = new Map<string, number>();
        for (const ev of events) {
          applyEventToSnapshot(snapshot, ev);
          if (ev.clientEventId) idempotency.set(ev.clientEventId, ev.seq);
        }
        this.records.set(incidentId, { snapshot, events, meta, idempotency });
      } catch (err) {
        console.warn(`[incidents] failed to load ${incidentId}:`, (err as Error).message);
      }
    }
  }

  create(record: IncidentRecord): void {
    this.records.set(record.snapshot.id, record);
    this.saveMeta(record.meta);
    for (const ev of record.events) {
      appendFileSync(this.logPath(record.snapshot.id), JSON.stringify(ev) + '\n', 'utf8');
    }
  }

  get(incidentId: string): IncidentRecord | undefined {
    return this.records.get(incidentId);
  }

  listActive(): IncidentRecord[] {
    return [...this.records.values()].filter((r) => r.snapshot.status === 'active');
  }

  saveMeta(meta: IncidentAuthMeta): void {
    const tmp = `${this.metaPath(meta.incidentId)}.tmp`;
    writeFileSync(tmp, JSON.stringify(meta, null, 2), 'utf8');
    renameSync(tmp, this.metaPath(meta.incidentId));
  }

  appendEvent(incidentId: string, event: Omit<IncidentEvent, 'seq'>): IncidentEvent {
    const rec = this.records.get(incidentId);
    if (!rec) throw new Error(`Incident ${incidentId} not found`);
    const nextSeq = rec.snapshot.seq + 1;
    const committed: IncidentEvent = { ...event, seq: nextSeq };
    appendFileSync(this.logPath(incidentId), JSON.stringify(committed) + '\n', 'utf8');
    rec.events.push(committed);
    applyEventToSnapshot(rec.snapshot, committed);
    if (committed.clientEventId) {
      rec.idempotency.set(committed.clientEventId, committed.seq);
    }
    return committed;
  }
}
