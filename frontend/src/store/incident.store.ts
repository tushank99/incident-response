import { create } from 'zustand';
import type {
  DeviceInfo,
  IncidentAnnotation,
  IncidentEvent,
  IncidentMessage,
  IncidentObservation,
  IncidentParticipant,
  IncidentSnapshot,
  IncidentTelemetryEnvelope,
} from '@cockpit/protocol';

export interface TelemetryEntry {
  payload: unknown;
  receivedAt: number;
}

export function foldIncidentEvent(snap: IncidentSnapshot, ev: IncidentEvent): IncidentSnapshot {
  const next: IncidentSnapshot = {
    ...snap,
    seq: Math.max(snap.seq, ev.seq),
    participants: snap.participants.map((p) => ({ ...p })),
    annotations: [...snap.annotations],
    messages: snap.messages.map((m) => ({ ...m, ackedBy: [...m.ackedBy] })),
    observations: [...snap.observations],
  };
  const p = ev.payload as Record<string, unknown>;
  switch (ev.type) {
    case 'incident.closed':
      next.status = 'closed';
      next.closedAt = ev.createdAt;
      break;
    case 'participant.joined': {
      const part = p.participant as IncidentParticipant;
      if (!next.participants.some((x) => x.id === part.id)) {
        next.participants.push(part);
      }
      break;
    }
    case 'participant.left': {
      const target = next.participants.find((x) => x.id === ev.actorId);
      if (target) {
        target.leftAt = ev.createdAt;
        target.connected = false;
      }
      break;
    }
    case 'participant.connected': {
      const target = next.participants.find((x) => x.id === ev.actorId);
      if (target) {
        target.connected = true;
        target.lastSeenAt = ev.createdAt;
      }
      break;
    }
    case 'participant.disconnected': {
      const target = next.participants.find((x) => x.id === ev.actorId);
      if (target) target.connected = false;
      break;
    }
    case 'participant.location': {
      const target = next.participants.find((x) => x.id === ev.actorId);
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
      if (!next.annotations.some((x) => x.id === ann.id)) {
        next.annotations.push(ann);
      }
      break;
    }
    case 'message.sent': {
      const msg = p.message as IncidentMessage;
      if (!next.messages.some((x) => x.id === msg.id)) {
        next.messages.push(msg);
      }
      break;
    }
    case 'message.acked': {
      const messageId = p.messageId as string;
      const msg = next.messages.find((x) => x.id === messageId);
      if (msg && !msg.ackedBy.includes(ev.actorId)) {
        msg.ackedBy.push(ev.actorId);
      }
      break;
    }
    case 'observation.created': {
      const obs = p.observation as IncidentObservation;
      if (!next.observations.some((x) => x.id === obs.id)) {
        next.observations.push(obs);
      }
      break;
    }
    case 'drone.removed': {
      const droneId = p.droneId as string;
      next.droneIds = next.droneIds.filter((id) => id !== droneId);
      break;
    }
  }
  return next;
}

export function buildSnapshotAtSeq(events: IncidentEvent[], targetSeq: number): IncidentSnapshot | null {
  const ordered = [...events].filter((e) => e.seq <= targetSeq).sort((a, b) => a.seq - b.seq);
  if (ordered.length === 0) return null;
  const first = ordered[0];
  const p0 = first.payload as {
    title: string;
    location: { latitude: number; longitude: number };
    droneIds: string[];
    ownerId: string;
  };
  let snap: IncidentSnapshot = {
    id: first.incidentId,
    title: p0.title,
    status: 'active',
    location: p0.location,
    droneIds: [...(p0.droneIds ?? [])],
    ownerId: p0.ownerId,
    createdAt: first.createdAt,
    closedAt: null,
    seq: 1,
    participants: [],
    annotations: [],
    messages: [],
    observations: [],
  };
  for (let i = 1; i < ordered.length; i++) {
    snap = foldIncidentEvent(snap, ordered[i]);
  }
  return snap;
}

export function computeIncidentDigest(snap: IncidentSnapshot) {
  return {
    seq: snap.seq,
    status: snap.status,
    participantIds: snap.participants.map((p) => p.id).sort(),
    annotations: snap.annotations
      .map((a) => ({ id: a.id, geometry: a.geometry }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    messageIds: snap.messages.map((m) => m.id).sort(),
    observationIds: snap.observations.map((o) => o.id).sort(),
  };
}

export interface IncidentState {
  snapshot: IncidentSnapshot | null;
  baseSnapshot: IncidentSnapshot | null;
  initialSeq: number;
  events: IncidentEvent[];
  token: string | null;
  role: 'owner' | 'participant' | 'reviewer' | null;
  actorId: string | null;
  connected: boolean;
  reconnecting: boolean;
  closed: boolean;
  reviewerToken: string | null;
  telemetry: Record<string, Record<string, TelemetryEntry>>;
  availableDroneIds: string[];
  selectedDroneId: string | null;
  videoFrameUpdatedAt: Record<string, number>;

  initSession: (params: {
    snapshot: IncidentSnapshot;
    token: string;
    role: 'owner' | 'participant' | 'reviewer';
    actorId: string;
    events?: IncidentEvent[];
  }) => void;
  setConnection: (connected: boolean, reconnecting?: boolean) => void;
  applyEvent: (ev: IncidentEvent) => void;
  applyEvents: (evs: IncidentEvent[]) => void;
  applyTelemetry: (env: IncidentTelemetryEnvelope) => void;
  setAvailableDevices: (devices: DeviceInfo[]) => void;
  selectDrone: (droneId: string) => void;
  setVideoFrameTime: (droneId: string, ts: number) => void;
  markClosed: (reviewerToken?: string) => void;
  reset: () => void;
}

export const useIncidentStore = create<IncidentState>((set, get) => ({
  snapshot: null,
  baseSnapshot: null,
  initialSeq: 0,
  events: [],
  token: null,
  role: null,
  actorId: null,
  connected: false,
  reconnecting: false,
  closed: false,
  reviewerToken: null,
  telemetry: {},
  availableDroneIds: [],
  selectedDroneId: null,
  videoFrameUpdatedAt: {},

  initSession({ snapshot, token, role, actorId, events }) {
    const evList = events ?? [];
    const initialSeq = evList.length > 0 ? Math.min(snapshot.seq, evList[0].seq - 1) : snapshot.seq;
    set({
      snapshot,
      baseSnapshot: snapshot,
      initialSeq,
      events: evList,
      token,
      role,
      actorId,
      closed: snapshot.status === 'closed',
      availableDroneIds: [...snapshot.droneIds],
      selectedDroneId: snapshot.droneIds[0] ?? null,
    });
  },

  setConnection(connected, reconnecting = false) {
    set({ connected, reconnecting });
  },

  applyEvent(ev) {
    const { snapshot, baseSnapshot, initialSeq, events } = get();
    if (!snapshot || ev.incidentId !== snapshot.id) return;
    if (ev.seq <= initialSeq || events.some((e) => e.seq === ev.seq)) return;
    const isOutOfOrder = ev.seq < snapshot.seq;
    if (!isOutOfOrder) {
      const nextSnap = foldIncidentEvent(snapshot, ev);
      set({
        snapshot: nextSnap,
        events: [...events, ev],
        closed: nextSnap.status === 'closed',
      });
      return;
    }
    // Out-of-order event arrived: fold sorted events onto baseSnapshot
    const merged = [...events, ev].sort((a, b) => a.seq - b.seq);
    let rebuilt = baseSnapshot ?? snapshot;
    for (const item of merged) {
      if (item.seq > initialSeq) rebuilt = foldIncidentEvent(rebuilt, item);
    }
    set({
      snapshot: rebuilt,
      events: merged,
      closed: rebuilt.status === 'closed',
    });
  },

  applyEvents(evs) {
    for (const ev of [...evs].sort((a, b) => a.seq - b.seq)) {
      get().applyEvent(ev);
    }
  },

  applyTelemetry(env) {
    set((s) => {
      const prevDevice = s.telemetry[env.deviceId] ?? {};
      return {
        telemetry: {
          ...s.telemetry,
          [env.deviceId]: {
            ...prevDevice,
            [env.attribute]: { payload: env.payload, receivedAt: env.receivedAt },
          },
        },
      };
    });
  },

  setAvailableDevices(devices) {
    set({ availableDroneIds: devices.map((d) => d.id) });
  },

  selectDrone(droneId) {
    set({ selectedDroneId: droneId });
  },

  setVideoFrameTime(droneId, ts) {
    set((s) => ({
      videoFrameUpdatedAt: { ...s.videoFrameUpdatedAt, [droneId]: ts },
    }));
  },

  markClosed(reviewerToken) {
    set((s) => ({
      closed: true,
      reviewerToken: reviewerToken ?? s.reviewerToken,
      snapshot: s.snapshot ? { ...s.snapshot, status: 'closed' } : null,
    }));
  },

  reset() {
    set({
      snapshot: null,
      events: [],
      token: null,
      role: null,
      actorId: null,
      connected: false,
      reconnecting: false,
      closed: false,
      reviewerToken: null,
      telemetry: {},
      availableDroneIds: [],
      selectedDroneId: null,
      videoFrameUpdatedAt: {},
    });
  },
}));
