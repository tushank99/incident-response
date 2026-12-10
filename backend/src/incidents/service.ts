import { randomUUID } from 'node:crypto';
import type {
  CloseIncidentResponse,
  ContextSnapshot,
  CreateIncidentRequest,
  CreateIncidentResponse,
  IncidentAnnotation,
  IncidentEvent,
  IncidentGeometry,
  IncidentMessage,
  IncidentObservation,
  IncidentParticipant,
  IncidentSnapshot,
  JoinIncidentRequest,
  JoinIncidentResponse,
} from '@cockpit/protocol';
import { generateToken, hashToken, type IncidentRecord, type IncidentStore } from './store.js';

export type TokenRole = 'owner' | 'participant' | 'reviewer';

export interface AuthContext {
  incidentId: string;
  role: TokenRole;
  actorId: string;
  actorName: string;
}

export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export interface IncidentBroadcaster {
  emitEvent: (incidentId: string, event: IncidentEvent) => void;
  emitClosed: (incidentId: string) => void;
}

export class IncidentService {
  constructor(
    private readonly store: IncidentStore,
    private readonly broadcaster: IncidentBroadcaster,
    private readonly mutation: string = '',
  ) {}

  private cloneSnapshot(snap: IncidentSnapshot): IncidentSnapshot {
    return structuredClone(snap);
  }

  verifyToken(incidentId: string, rawToken: string | undefined): AuthContext {
    if (!rawToken) throw new HttpError(401, 'missing token');
    const rec = this.store.get(incidentId);
    if (!rec) throw new HttpError(404, 'incident not found');
    const h = hashToken(rawToken);

    if (h === rec.meta.ownerTokenHash) {
      const owner = rec.snapshot.participants.find((p) => p.id === rec.snapshot.ownerId);
      return {
        incidentId,
        role: 'owner',
        actorId: rec.snapshot.ownerId,
        actorName: owner?.displayName ?? 'Incident Owner',
      };
    }

    if (rec.meta.reviewerTokenHash && h === rec.meta.reviewerTokenHash) {
      return {
        incidentId,
        role: 'reviewer',
        actorId: 'reviewer',
        actorName: 'Reviewer',
      };
    }

    const participantId = rec.meta.participantTokens[h];
    if (participantId) {
      if (rec.snapshot.status === 'closed') {
        throw new HttpError(403, 'incident closed');
      }
      const part = rec.snapshot.participants.find((p) => p.id === participantId);
      if (!part) throw new HttpError(403, 'participant not found');
      return {
        incidentId,
        role: 'participant',
        actorId: part.id,
        actorName: part.displayName,
      };
    }

    throw new HttpError(403, 'invalid or revoked token');
  }

  createIncident(req: CreateIncidentRequest): CreateIncidentResponse {
    if (!req.title?.trim()) throw new HttpError(400, 'title required');
    if (!req.location || typeof req.location.latitude !== 'number' || typeof req.location.longitude !== 'number') {
      throw new HttpError(400, 'valid location required');
    }
    const id = `inc-${randomUUID().slice(0, 8)}`;
    const now = Date.now();
    const ownerId = `owner-${randomUUID().slice(0, 8)}`;
    const ownerName = req.ownerName?.trim() || 'Incident Owner';
    const ownerToken = generateToken();
    const inviteToken = generateToken();

    const ownerParticipant: IncidentParticipant = {
      id: ownerId,
      incidentId: id,
      displayName: ownerName,
      roleLabel: 'Owner',
      joinedAt: now,
      leftAt: null,
      connected: false,
      lastSeenAt: now,
      location: { ...req.location, updatedAt: now },
    };

    const snapshot: IncidentSnapshot = {
      id,
      title: req.title.trim(),
      status: 'active',
      location: req.location,
      droneIds: [...new Set(req.droneIds ?? [])],
      ownerId,
      createdAt: now,
      closedAt: null,
      seq: 2,
      participants: [ownerParticipant],
      annotations: [],
      messages: [],
      observations: [],
    };

    const createdEvent: IncidentEvent = {
      incidentId: id,
      seq: 1,
      type: 'incident.created',
      actorId: ownerId,
      actorName: ownerName,
      payload: {
        title: snapshot.title,
        location: snapshot.location,
        droneIds: snapshot.droneIds,
        ownerId,
      },
      createdAt: now,
    };

    const ownerJoinedEvent: IncidentEvent = {
      incidentId: id,
      seq: 2,
      type: 'participant.joined',
      actorId: ownerId,
      actorName: ownerName,
      payload: { participant: ownerParticipant },
      createdAt: now,
    };

    const record: IncidentRecord = {
      snapshot,
      events: [createdEvent, ownerJoinedEvent],
      meta: {
        incidentId: id,
        inviteTokenHash: hashToken(inviteToken),
        ownerTokenHash: hashToken(ownerToken),
        reviewerTokenHash: null,
        participantTokens: {},
      },
      idempotency: new Map(),
    };

    this.store.create(record);

    return {
      incident: this.cloneSnapshot(snapshot),
      ownerToken,
      inviteToken,
      inviteUrlFragment: `/join/${id}#${inviteToken}`,
    };
  }

  joinIncident(incidentId: string, req: JoinIncidentRequest): JoinIncidentResponse {
    const rec = this.store.get(incidentId);
    if (!rec) throw new HttpError(404, 'incident not found');
    if (rec.snapshot.status === 'closed') throw new HttpError(409, 'incident is closed');
    if (!req.inviteToken || hashToken(req.inviteToken) !== rec.meta.inviteTokenHash) {
      throw new HttpError(403, 'invalid invite token');
    }
    if (!req.displayName?.trim()) throw new HttpError(400, 'displayName required');
    if (!req.clientEventId) throw new HttpError(400, 'clientEventId required');

    // M1: Join handler ignores clientEventId deduplication
    if (this.mutation !== 'm1') {
      const existingSeq = rec.idempotency.get(req.clientEventId);
      if (existingSeq !== undefined) {
        const existingEv = rec.events.find((e) => e.seq === existingSeq);
        const existingPart = (existingEv?.payload as { participant?: IncidentParticipant } | undefined)?.participant;
        const found = existingPart && rec.snapshot.participants.find((p) => p.id === existingPart.id);
        if (found) {
          const sessionToken = generateToken();
          rec.meta.participantTokens[hashToken(sessionToken)] = found.id;
          this.store.saveMeta(rec.meta);
          return {
            participant: structuredClone(found),
            sessionToken,
            snapshot: this.cloneSnapshot(rec.snapshot),
          };
        }
      }
    }

    const now = Date.now();
    const participantId = `part-${randomUUID().slice(0, 8)}`;
    const participant: IncidentParticipant = {
      id: participantId,
      incidentId,
      displayName: req.displayName.trim(),
      roleLabel: req.roleLabel?.trim() || 'Responder',
      joinedAt: now,
      leftAt: null,
      connected: false,
      lastSeenAt: now,
      location: null,
    };

    const sessionToken = generateToken();
    rec.meta.participantTokens[hashToken(sessionToken)] = participantId;
    this.store.saveMeta(rec.meta);

    const ev = this.store.appendEvent(incidentId, {
      incidentId,
      clientEventId: req.clientEventId,
      type: 'participant.joined',
      actorId: participantId,
      actorName: participant.displayName,
      payload: { participant },
      createdAt: now,
    });
    this.broadcaster.emitEvent(incidentId, ev);

    return {
      participant: structuredClone(participant),
      sessionToken,
      snapshot: this.cloneSnapshot(rec.snapshot),
    };
  }

  getSnapshot(incidentId: string, token: string | undefined): IncidentSnapshot {
    this.verifyToken(incidentId, token);
    const rec = this.store.get(incidentId)!;
    return this.cloneSnapshot(rec.snapshot);
  }

  getEvents(incidentId: string, token: string | undefined, afterSeq = 0): IncidentEvent[] {
    const auth = this.verifyToken(incidentId, token);
    const rec = this.store.get(incidentId)!;
    let events = rec.events.filter((e) => e.seq > afterSeq);

    // M7: Drop one non-initial event from closed incident history
    if (this.mutation === 'm7' && rec.snapshot.status === 'closed' && auth.role === 'reviewer' && events.length > 2) {
      events = [...events.slice(0, events.length - 2), events[events.length - 1]];
    }
    return structuredClone(events);
  }

  leaveIncident(incidentId: string, token: string | undefined): void {
    const auth = this.verifyToken(incidentId, token);
    const rec = this.store.get(incidentId)!;
    if (rec.snapshot.status === 'closed') throw new HttpError(409, 'incident is closed');
    if (auth.role !== 'participant' && auth.role !== 'owner') throw new HttpError(403, 'forbidden');

    const ev = this.store.appendEvent(incidentId, {
      incidentId,
      type: 'participant.left',
      actorId: auth.actorId,
      actorName: auth.actorName,
      payload: {},
      createdAt: Date.now(),
    });
    this.broadcaster.emitEvent(incidentId, ev);
  }

  closeIncident(incidentId: string, token: string | undefined): CloseIncidentResponse {
    const auth = this.verifyToken(incidentId, token);
    if (auth.role !== 'owner') throw new HttpError(403, 'only owner can close incident');
    const rec = this.store.get(incidentId)!;
    if (rec.snapshot.status === 'closed') throw new HttpError(409, 'already closed');

    const reviewerToken = generateToken();
    rec.meta.reviewerTokenHash = hashToken(reviewerToken);
    // Invalidate all participant session tokens and invite token
    rec.meta.participantTokens = {};
    rec.meta.inviteTokenHash = '';
    this.store.saveMeta(rec.meta);

    const ev = this.store.appendEvent(incidentId, {
      incidentId,
      type: 'incident.closed',
      actorId: auth.actorId,
      actorName: auth.actorName,
      payload: {},
      createdAt: Date.now(),
    });
    this.broadcaster.emitEvent(incidentId, ev);
    this.broadcaster.emitClosed(incidentId);

    return {
      incident: this.cloneSnapshot(rec.snapshot),
      reviewerToken,
    };
  }

  updateLocation(incidentId: string, token: string | undefined, latitude: number, longitude: number): IncidentEvent {
    const auth = this.verifyToken(incidentId, token);
    const rec = this.store.get(incidentId)!;
    if (rec.snapshot.status === 'closed') throw new HttpError(409, 'incident is closed');
    if (auth.role === 'reviewer') throw new HttpError(403, 'reviewer is read-only');
    if (typeof latitude !== 'number' || typeof longitude !== 'number') {
      throw new HttpError(400, 'invalid coordinates');
    }

    const ev = this.store.appendEvent(incidentId, {
      incidentId,
      type: 'participant.location',
      actorId: auth.actorId,
      actorName: auth.actorName,
      payload: { latitude, longitude },
      createdAt: Date.now(),
    });
    this.broadcaster.emitEvent(incidentId, ev);
    return ev;
  }

  sendMessage(
    incidentId: string,
    token: string | undefined,
    body: { text: string; recipientId?: string | null; clientEventId: string },
  ): IncidentMessage {
    const auth = this.verifyToken(incidentId, token);
    const rec = this.store.get(incidentId)!;
    // M8: Closed incident still accepts messages
    if (this.mutation !== 'm8' && rec.snapshot.status === 'closed') {
      throw new HttpError(409, 'incident is closed');
    }
    if (auth.role === 'reviewer') throw new HttpError(403, 'reviewer is read-only');
    if (!body.text?.trim()) throw new HttpError(400, 'text required');
    if (!body.clientEventId) throw new HttpError(400, 'clientEventId required');

    const existingSeq = rec.idempotency.get(body.clientEventId);
    if (existingSeq !== undefined) {
      const existingEv = rec.events.find((e) => e.seq === existingSeq);
      const msg = (existingEv?.payload as { message?: IncidentMessage } | undefined)?.message;
      if (msg) return structuredClone(msg);
    }

    const message: IncidentMessage = {
      id: `msg-${randomUUID().slice(0, 8)}`,
      incidentId,
      senderId: auth.actorId,
      senderName: auth.actorName,
      recipientId: body.recipientId ?? null,
      body: body.text.trim(),
      ackedBy: [],
      createdAt: Date.now(),
    };

    const ev = this.store.appendEvent(incidentId, {
      incidentId,
      clientEventId: body.clientEventId,
      type: 'message.sent',
      actorId: auth.actorId,
      actorName: auth.actorName,
      payload: { message },
      createdAt: message.createdAt,
    });
    this.broadcaster.emitEvent(incidentId, ev);
    return structuredClone(message);
  }

  ackMessage(incidentId: string, token: string | undefined, messageId: string): void {
    const auth = this.verifyToken(incidentId, token);
    const rec = this.store.get(incidentId)!;
    if (rec.snapshot.status === 'closed') throw new HttpError(409, 'incident is closed');
    if (auth.role === 'reviewer') throw new HttpError(403, 'reviewer is read-only');
    const msg = rec.snapshot.messages.find((m) => m.id === messageId);
    if (!msg) throw new HttpError(404, 'message not found');
    if (msg.ackedBy.includes(auth.actorId)) return;

    const ev = this.store.appendEvent(incidentId, {
      incidentId,
      type: 'message.acked',
      actorId: auth.actorId,
      actorName: auth.actorName,
      payload: { messageId },
      createdAt: Date.now(),
    });
    this.broadcaster.emitEvent(incidentId, ev);
  }

  createAnnotation(
    incidentId: string,
    token: string | undefined,
    body: {
      kind: 'point' | 'zone' | 'staging';
      label: string;
      geometry: IncidentGeometry;
      contextSnapshot?: ContextSnapshot;
      clientEventId: string;
    },
  ): IncidentAnnotation {
    const auth = this.verifyToken(incidentId, token);
    const rec = this.store.get(incidentId)!;
    if (rec.snapshot.status === 'closed') throw new HttpError(409, 'incident is closed');
    if (auth.role === 'reviewer') throw new HttpError(403, 'reviewer is read-only');
    if (!body.clientEventId) throw new HttpError(400, 'clientEventId required');

    const existingSeq = rec.idempotency.get(body.clientEventId);
    if (existingSeq !== undefined) {
      const existingEv = rec.events.find((e) => e.seq === existingSeq);
      const ann = (existingEv?.payload as { annotation?: IncidentAnnotation } | undefined)?.annotation;
      if (ann) return structuredClone(ann);
    }

    const annotation: IncidentAnnotation = {
      id: `ann-${randomUUID().slice(0, 8)}`,
      incidentId,
      authorId: auth.actorId,
      authorName: auth.actorName,
      kind: body.kind,
      label: body.label?.trim() || body.kind,
      geometry: body.geometry,
      contextSnapshot: body.contextSnapshot,
      createdAt: Date.now(),
    };

    const ev = this.store.appendEvent(incidentId, {
      incidentId,
      clientEventId: body.clientEventId,
      type: 'annotation.created',
      actorId: auth.actorId,
      actorName: auth.actorName,
      payload: { annotation },
      createdAt: annotation.createdAt,
    });
    this.broadcaster.emitEvent(incidentId, ev);
    return structuredClone(annotation);
  }

  createObservation(
    incidentId: string,
    token: string | undefined,
    body: {
      text: string;
      latitude: number;
      longitude: number;
      contextSnapshot?: ContextSnapshot;
      clientEventId: string;
    },
  ): IncidentObservation {
    const auth = this.verifyToken(incidentId, token);
    const rec = this.store.get(incidentId)!;
    if (rec.snapshot.status === 'closed') throw new HttpError(409, 'incident is closed');
    if (auth.role === 'reviewer') throw new HttpError(403, 'reviewer is read-only');
    if (!body.text?.trim()) throw new HttpError(400, 'text required');
    if (!body.clientEventId) throw new HttpError(400, 'clientEventId required');

    const existingSeq = rec.idempotency.get(body.clientEventId);
    if (existingSeq !== undefined) {
      const existingEv = rec.events.find((e) => e.seq === existingSeq);
      const obs = (existingEv?.payload as { observation?: IncidentObservation } | undefined)?.observation;
      if (obs) return structuredClone(obs);
    }

    const observation: IncidentObservation = {
      id: `obs-${randomUUID().slice(0, 8)}`,
      incidentId,
      authorId: auth.actorId,
      authorName: auth.actorName,
      text: body.text.trim(),
      latitude: body.latitude,
      longitude: body.longitude,
      contextSnapshot: body.contextSnapshot,
      createdAt: Date.now(),
    };

    const ev = this.store.appendEvent(incidentId, {
      incidentId,
      clientEventId: body.clientEventId,
      type: 'observation.created',
      actorId: auth.actorId,
      actorName: auth.actorName,
      payload: { observation },
      createdAt: observation.createdAt,
    });
    this.broadcaster.emitEvent(incidentId, ev);
    return structuredClone(observation);
  }

  markParticipantConnection(incidentId: string, actorId: string, actorName: string, connected: boolean): void {
    const rec = this.store.get(incidentId);
    if (!rec || rec.snapshot.status === 'closed') return;
    const ev = this.store.appendEvent(incidentId, {
      incidentId,
      type: connected ? 'participant.connected' : 'participant.disconnected',
      actorId,
      actorName,
      payload: {},
      createdAt: Date.now(),
    });
    this.broadcaster.emitEvent(incidentId, ev);
  }
}
