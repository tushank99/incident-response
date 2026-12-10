import { io, type Socket } from 'socket.io-client';
import {
  CLIENT_EVENTS,
  DRONE_ATTRIBUTES,
  INCIDENT_NAMESPACE,
  INCIDENT_SOCKET_EVENTS,
  ORG_ID,
  topic,
  type GlobalPositionPayload,
  type IncidentEvent,
} from '@cockpit/protocol';
import { API_URL } from './api.driver.js';

export interface TimestampedSample<T> {
  payload: T;
  receivedAt: number;
}

/**
 * Connects to the operator '/' namespace to obtain independent telemetry truth.
 * Never uses '/incident' for telemetry truth so '/incident' relay bugs cannot hide.
 */
export class TelemetryShadowClient {
  private socket: Socket | null = null;
  public positions = new Map<string, Array<TimestampedSample<GlobalPositionPayload>>>();
  public latest = new Map<string, Record<string, TimestampedSample<unknown>>>();

  connect(droneIds: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const s = io(API_URL, { auth: { 'org-id': ORG_ID }, transports: ['websocket'] });
      this.socket = s;
      s.on('connect', () => {
        for (const id of droneIds) {
          for (const attr of DRONE_ATTRIBUTES) {
            const t = topic(ORG_ID, id, attr);
            s.emit(CLIENT_EVENTS.SUBSCRIBE, { topic: t });
            s.on(t, (payload: unknown) => {
              const now = Date.now();
              const prev = this.latest.get(id) ?? {};
              prev[attr] = { payload, receivedAt: now };
              this.latest.set(id, prev);
              if (attr === 'global_position') {
                const list = this.positions.get(id) ?? [];
                list.push({ payload: payload as GlobalPositionPayload, receivedAt: now });
                if (list.length > 40) list.shift();
                this.positions.set(id, list);
              }
            });
          }
        }
        resolve();
      });
      s.on('connect_error', reject);
    });
  }

  disconnect(): void {
    this.socket?.disconnect();
    this.socket = null;
  }
}

/**
 * Connects to '/incident' solely to verify incident event broadcast delivery and seq ordering.
 */
export class IncidentShadowClient {
  private socket: Socket | null = null;
  public events: IncidentEvent[] = [];
  public telemetryCountByDrone = new Map<string, number>();

  connect(incidentId: string, token: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const s = io(`${API_URL}${INCIDENT_NAMESPACE}`, {
        auth: { incidentId, token },
        transports: ['websocket'],
      });
      this.socket = s;
      s.on('connect', () => resolve());
      s.on('connect_error', reject);
      s.on(INCIDENT_SOCKET_EVENTS.EVENT, (ev: IncidentEvent) => {
        this.events.push(ev);
      });
      s.on(INCIDENT_SOCKET_EVENTS.TELEMETRY, (env: { deviceId: string }) => {
        this.telemetryCountByDrone.set(env.deviceId, (this.telemetryCountByDrone.get(env.deviceId) ?? 0) + 1);
      });
    });
  }

  disconnect(): void {
    this.socket?.disconnect();
    this.socket = null;
  }
}
