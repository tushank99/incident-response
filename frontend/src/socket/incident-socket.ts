import { io, type Socket } from 'socket.io-client';
import {
  INCIDENT_NAMESPACE,
  INCIDENT_SOCKET_EVENTS,
  type DeviceInfo,
  type IncidentEvent,
  type IncidentTelemetryEnvelope,
} from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { config } from '../config';
import { useIncidentStore } from '../store/incident.store';

let socket: Socket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

export function connectIncidentSocket(incidentId: string, token: string): () => void {
  disconnectIncidentSocket();
  const store = useIncidentStore;

  socket = io(`${config.apiUrl}${INCIDENT_NAMESPACE}`, {
    auth: { incidentId, token },
    reconnection: true,
    reconnectionDelay: 500,
    reconnectionDelayMax: 2000,
  });

  const syncMissedEvents = async () => {
    // M6: Skip recovery sync after reconnect
    if (config.mutation === 'm6') return;
    const seq = store.getState().snapshot?.seq ?? 0;
    try {
      const res = await apiFetch<{ events: IncidentEvent[] }>(
        `/api/incidents/${incidentId}/events?afterSeq=${seq}`,
        { token },
      );
      store.getState().applyEvents(res.events);
    } catch {
      // Ignore if incident was closed or token revoked
    }
  };

  socket.on('connect', () => {
    store.getState().setConnection(true, false);
    void syncMissedEvents();
  });

  socket.on('connect_error', () => {
    store.getState().setConnection(false, !store.getState().closed);
  });

  socket.on('disconnect', (reason) => {
    const isClosed = store.getState().closed;
    store.getState().setConnection(false, !isClosed);
    if (reason === 'io server disconnect' && !isClosed && !reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        socket?.connect();
      }, 1000);
    }
  });

  socket.on(INCIDENT_SOCKET_EVENTS.EVENT, (ev: IncidentEvent) => {
    store.getState().applyEvent(ev);
  });

  socket.on(INCIDENT_SOCKET_EVENTS.TELEMETRY, (env: IncidentTelemetryEnvelope) => {
    store.getState().applyTelemetry(env);
  });

  socket.on(INCIDENT_SOCKET_EVENTS.DEVICES, (devices: DeviceInfo[]) => {
    store.getState().setAvailableDevices(devices);
  });

  socket.on(INCIDENT_SOCKET_EVENTS.CLOSED, () => {
    store.getState().markClosed();
  });

  return disconnectIncidentSocket;
}

export function disconnectIncidentSocket(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
}
