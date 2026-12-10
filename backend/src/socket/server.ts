import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import {
  CLIENT_EVENTS,
  DEVICES_TOPIC,
  DRONE_ATTRIBUTES,
  INCIDENT_NAMESPACE,
  INCIDENT_SOCKET_EVENTS,
  ORG_ID,
  SIM_EVENTS,
  parseTopic,
  topic,
} from '@cockpit/protocol';
import type {
  Command,
  CommandAck,
  DeviceInfo,
  IncidentEvent,
  IncidentTelemetryEnvelope,
  PublishMessage,
} from '@cockpit/protocol';
import type { RetainedStore } from './retained.js';
import type { FaultController } from '../control/faults.js';

export interface IncidentSocketHooks {
  verifySocketAuth: (incidentId: string, token: string | undefined) => {
    incidentId: string;
    role: 'owner' | 'participant' | 'reviewer';
    actorId: string;
    actorName: string;
  };
  onConnectionChange: (incidentId: string, actorId: string, actorName: string, connected: boolean) => void;
  activeIncidentsForDrone: (droneId: string) => string[];
  activeIncidentIds: () => string[];
  droneIdsForIncident: (incidentId: string) => string[];
  mutation?: string;
}

export interface SocketDeps {
  simSharedSecret: string;
  corsOrigin: string[];
  retained: RetainedStore;
  onCommand: (cmd: Command) => Promise<CommandAck>;
  onSimStatus: (connected: boolean) => void;
  /** Set after construction so the controller can kick sockets through the hub. */
  faults?: () => FaultController | undefined;
  incidents?: () => IncidentSocketHooks | undefined;
}

export interface SocketHub {
  io: Server;
  publish: (msg: PublishMessage) => void;
  kickClients: () => void;
  kickSimulator: () => void;
  emitIncidentEvent: (incidentId: string, event: IncidentEvent) => void;
  emitIncidentClosed: (incidentId: string) => void;
}

export function attachSocket(httpServer: HttpServer, deps: SocketDeps): SocketHub {
  const origin = deps.corsOrigin.includes('*') ? '*' : deps.corsOrigin;
  const io = new Server(httpServer, { cors: { origin } });

  const faults = () => deps.faults?.();

  const publish = (msg: PublishMessage) => {
    const f = faults();
    if (f?.shouldDrop(msg.topic)) return;
    if (!msg.topic.endsWith('/alerts')) deps.retained.set(msg.topic, msg.payload);
    const parsed = parseTopic(msg.topic);
    const incHooks = deps.incidents?.();
    const emit = () => {
      io.of('/').to(msg.topic).emit(msg.topic, msg.payload);
      if (msg.topic === DEVICES_TOPIC && Array.isArray(msg.payload) && incHooks) {
        const allDevices = msg.payload as DeviceInfo[];
        for (const incId of incHooks.activeIncidentIds()) {
          const allowed = new Set(incHooks.droneIdsForIncident(incId));
          const filtered = allDevices.filter((d) => allowed.has(d.id));
          io.of(INCIDENT_NAMESPACE).to(`incident:${incId}`).emit(INCIDENT_SOCKET_EVENTS.DEVICES, filtered);
        }
      }
      if (parsed && incHooks) {
        const incidentIds = incHooks.activeIncidentsForDrone(parsed.deviceId);
        if (incidentIds.length > 0) {
          const envelope: IncidentTelemetryEnvelope = {
            deviceId: parsed.deviceId,
            attribute: parsed.attribute,
            payload: msg.payload,
            receivedAt: Date.now(),
          };
          for (const incId of incidentIds) {
            io.of(INCIDENT_NAMESPACE).to(`incident:${incId}`).emit(INCIDENT_SOCKET_EVENTS.TELEMETRY, envelope);
          }
        }
      }
    };
    const delay = f?.delayFor() ?? 0;
    if (delay > 0) setTimeout(emit, delay);
    else emit();
  };

  io.of('/').use((_socket, next) => {
    if (faults()?.socketRefused()) return next(new Error('unavailable'));
    next();
  });

  io.of('/').on('connection', (socket) => {
    socket.on(CLIENT_EVENTS.SUBSCRIBE, ({ topic }: { topic: string }) => {
      if (typeof topic !== 'string') return;
      socket.join(topic);
      const last = deps.retained.get(topic);
      if (last !== undefined) socket.emit(topic, last);
    });

    socket.on(CLIENT_EVENTS.UNSUBSCRIBE, ({ topic }: { topic: string }) => {
      if (typeof topic === 'string') socket.leave(topic);
    });

    socket.on(CLIENT_EVENTS.COMMAND, async (cmd: Command, ack?: (a: CommandAck) => void) => {
      const reply = (a: CommandAck) => ack?.(a);
      if (!cmd || typeof cmd.deviceId !== 'string' || typeof cmd.type !== 'string') {
        return reply({ ok: false, error: 'invalid command' });
      }
      reply(await deps.onCommand(cmd));
    });
  });

  const sim = io.of('/sim');
  sim.use((socket, next) => {
    if (socket.handshake.auth?.secret !== deps.simSharedSecret) return next(new Error('unauthorized'));
    if (faults()?.simRefused()) return next(new Error('unavailable'));
    next();
  });
  sim.on('connection', (socket) => {
    deps.onSimStatus(true);
    socket.on(SIM_EVENTS.PUBLISH, (msg: PublishMessage) => {
      if (msg && typeof msg.topic === 'string') publish(msg);
    });
    socket.on('disconnect', () => deps.onSimStatus(sim.sockets.size > 0));
  });

  const incNs = io.of(INCIDENT_NAMESPACE);
  incNs.use((socket, next) => {
    if (faults()?.socketRefused()) return next(new Error('unavailable'));
    const hooks = deps.incidents?.();
    if (!hooks) return next(new Error('incidents not ready'));
    const { incidentId, token } = (socket.handshake.auth ?? {}) as { incidentId?: string; token?: string };
    if (!incidentId || !token) return next(new Error('unauthorized'));
    try {
      const authCtx = hooks.verifySocketAuth(incidentId, token);
      socket.data.authCtx = authCtx;
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });
  incNs.on('connection', (socket) => {
    const authCtx = socket.data.authCtx as {
      incidentId: string;
      role: 'owner' | 'participant' | 'reviewer';
      actorId: string;
      actorName: string;
    };
    socket.join(`incident:${authCtx.incidentId}`);
    if (authCtx.role === 'participant' || authCtx.role === 'owner') {
      deps.incidents?.()?.onConnectionChange(authCtx.incidentId, authCtx.actorId, authCtx.actorName, true);
    }
    // Replay retained telemetry for all drones attached to this incident (including 'video' which is on-change)
    const droneIds = deps.incidents?.()?.droneIdsForIncident(authCtx.incidentId) ?? [];
    const now = Date.now();
    for (const droneId of droneIds) {
      for (const attr of DRONE_ATTRIBUTES) {
        if (attr === 'alerts') continue;
        const val = deps.retained.get(topic(ORG_ID, droneId, attr));
        if (val !== undefined) {
          socket.emit(INCIDENT_SOCKET_EVENTS.TELEMETRY, {
            deviceId: droneId,
            attribute: attr,
            payload: val,
            receivedAt: now,
          });
        }
      }
    }
    socket.on('disconnect', () => {
      if (authCtx.role === 'participant' || authCtx.role === 'owner') {
        deps.incidents?.()?.onConnectionChange(authCtx.incidentId, authCtx.actorId, authCtx.actorName, false);
      }
    });
  });

  const emitIncidentEvent = (incidentId: string, event: IncidentEvent) => {
    const f = faults();
    const emit = () => {
      incNs.to(`incident:${incidentId}`).emit(INCIDENT_SOCKET_EVENTS.EVENT, event);
      // M5: Annotation broadcast emitted twice
      if (deps.incidents?.()?.mutation === 'm5' && event.type === 'annotation.created') {
        incNs.to(`incident:${incidentId}`).emit(INCIDENT_SOCKET_EVENTS.EVENT, event);
      }
    };
    const delay = f?.delayFor() ?? 0;
    if (delay > 0) setTimeout(emit, delay);
    else emit();
  };

  const emitIncidentClosed = (incidentId: string) => {
    incNs.to(`incident:${incidentId}`).emit(INCIDENT_SOCKET_EVENTS.CLOSED, { incidentId });
    for (const [, sock] of incNs.sockets) {
      const ctx = sock.data.authCtx as { incidentId: string; role: string } | undefined;
      if (ctx?.incidentId === incidentId && ctx.role === 'participant') {
        sock.disconnect(true);
      }
    }
  };

  return {
    io,
    publish,
    kickClients: () => {
      io.of('/').disconnectSockets(true);
      incNs.disconnectSockets(true);
    },
    kickSimulator: () => sim.disconnectSockets(true),
    emitIncidentEvent,
    emitIncidentClosed,
  };
}
