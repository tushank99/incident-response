export const ORG_ID = 'flytbase';

export type FlightStatus = 'standby' | 'taking_off' | 'in_flight' | 'landing';

export type DroneAttribute =
  | 'heartbeat'
  | 'global_position'
  | 'attitude'
  | 'battery'
  | 'flight_status'
  | 'alerts'
  | 'video';

export type DockAttribute = 'heartbeat' | 'dock';

export type TelemetryAttribute = DroneAttribute | DockAttribute;

export const DRONE_ATTRIBUTES: DroneAttribute[] = [
  'heartbeat',
  'global_position',
  'attitude',
  'battery',
  'flight_status',
  'alerts',
  'video',
];

export const DOCK_ATTRIBUTES: DockAttribute[] = ['heartbeat', 'dock'];

export function topic(orgId: string, deviceId: string, attribute: TelemetryAttribute): string {
  return `${orgId}/${deviceId}/telemetry/${attribute}`;
}

export interface ParsedTopic {
  orgId: string;
  deviceId: string;
  attribute: TelemetryAttribute;
}

export function parseTopic(t: string): ParsedTopic | null {
  const parts = t.split('/');
  if (parts.length !== 4 || parts[2] !== 'telemetry') return null;
  return { orgId: parts[0], deviceId: parts[1], attribute: parts[3] as TelemetryAttribute };
}

export interface HeartbeatPayload {
  connected: boolean;
  system_time: number;
  device_heartbeat_timestamp: number;
}

export interface GlobalPositionPayload {
  position: {
    latitude: number;
    longitude: number;
    height: number;
    elevation: number;
    gps_satellites: number;
  };
  speed: { horizontal: number; vertical: number };
  home_position: { latitude: number; longitude: number; distance: number };
  timestamp: number;
}

export interface AttitudePayload {
  roll: number;
  pitch: number;
  yaw: number;
}

export interface BatteryPayload {
  percent: number;
  voltage: number;
  temperature: number;
  remaining_flight_time: number;
}

export interface FlightStatusPayload {
  flight_status: FlightStatus;
  mode: 'auto' | 'manual';
  in_air: boolean;
  armed: boolean;
}

export interface AlertPayload {
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  timestamp: number;
}

export interface VideoPayload {
  enabled: boolean;
  url: string | null;
}

export type DockStatus = 'closed' | 'opening' | 'open' | 'closing';

export interface DockPayload {
  status: DockStatus;
  dock_location: { latitude: number; longitude: number; altitude: number };
  weather: {
    temperature: number;
    humidity: number;
    rainfall: number;
    wind: { speed: number; direction: number };
  };
}

export type CommandType = 'takeoff' | 'land';

export interface Command {
  deviceId: string;
  type: CommandType;
}

export interface CommandAck {
  ok: boolean;
  error?: string;
}

export interface SimControl {
  action: 'start' | 'stop' | 'reset';
  speed?: number;
}

export interface VideoControl {
  action: 'start' | 'stop';
  deviceId?: string;
}

export interface DeviceInfo {
  id: string;
  type: 'drone' | 'dock';
  name: string;
  dockId?: string;
  droneId?: string;
}

export interface DroneSnapshot {
  id: string;
  status: FlightStatus;
  latitude: number;
  longitude: number;
  height: number;
  heading: number;
  battery: number;
}

export interface SimSnapshot {
  running: boolean;
  speed: number;
  tick: number;
  drones: Record<string, DroneSnapshot>;
}

export const DEVICES_TOPIC = 'devices';

export interface AddDroneRequest {
  name?: string;
  latitude?: number;
  longitude?: number;
}

export interface PublishMessage {
  topic: string;
  payload: unknown;
}

export const CLIENT_EVENTS = {
  SUBSCRIBE: 'Subscribe',
  UNSUBSCRIBE: 'Unsubscribe',
  COMMAND: 'command',
} as const;

export const SIM_EVENTS = {
  PUBLISH: 'publish',
} as const;

export type FaultKind =
  | 'socket-kick'
  | 'socket-refuse'
  | 'socket-delay'
  | 'socket-drop'
  | 'sim-offline'
  | 'video-freeze'
  | 'video-stutter'
  | 'video-degrade'
  | 'video-flicker';

export const FAULT_KINDS: FaultKind[] = [
  'socket-kick',
  'socket-refuse',
  'socket-delay',
  'socket-drop',
  'sim-offline',
  'video-freeze',
  'video-stutter',
  'video-degrade',
  'video-flicker',
];

export interface FaultRequest {
  kind: FaultKind;
  /** Video faults only: one drone, or every drone when omitted. */
  deviceId?: string;
  /** How long the fault stays active. Omitted = until cleared (kick is instantaneous). */
  seconds?: number;
  /** socket-delay: milliseconds; socket-drop: percent 0..100; video-flicker: restart period in seconds. */
  value?: number;
}

export interface ActiveFault {
  kind: FaultKind;
  deviceId?: string;
  /** Epoch ms when it clears itself, or null when it stays until cleared. */
  until: number | null;
  value?: number;
}

/* ============================================================================
 * Live Incident Response — Shared Contract
 * ============================================================================ */

export type FreshnessState =
  | 'Live'
  | 'Delayed'
  | 'Stale'
  | 'Disconnected'
  | 'Unavailable';

export type FreshnessSignalKind =
  | 'telemetry'
  | 'position'
  | 'participant_location'
  | 'video'
  | 'socket';

export interface FreshnessThreshold {
  expectedIntervalMs: number;
  liveMaxAgeMs: number;
  delayedMaxAgeMs: number;
}

export const FRESHNESS_POLICY: Record<
  Exclude<FreshnessSignalKind, 'socket'>,
  FreshnessThreshold
> = {
  // heartbeat / battery / flight_status: 1 Hz (1000 ms)
  telemetry: { expectedIntervalMs: 1000, liveMaxAgeMs: 2500, delayedMaxAgeMs: 6000 },
  // global_position / attitude: 2 Hz (500 ms)
  position: { expectedIntervalMs: 500, liveMaxAgeMs: 1500, delayedMaxAgeMs: 4000 },
  // participant location updates (browser geolocation / mock updates)
  participant_location: { expectedIntervalMs: 5000, liveMaxAgeMs: 12000, delayedMaxAgeMs: 30000 },
  // video decoded frame progression
  video: { expectedIntervalMs: 1000, liveMaxAgeMs: 2000, delayedMaxAgeMs: 4500 },
};

export interface FreshnessInput {
  kind: FreshnessSignalKind;
  nowMs: number;
  lastUpdatedAtMs: number | null;
  sourceConnected: boolean;
  viewerConnected: boolean;
  available: boolean;
}

/**
 * Pure, centralized freshness state evaluator shared by frontend, backend, and QA.
 */
export function evaluateFreshness(input: FreshnessInput): FreshnessState {
  if (!input.available) return 'Unavailable';
  if (!input.viewerConnected || !input.sourceConnected) return 'Disconnected';
  if (input.kind === 'socket') return 'Live';
  if (input.lastUpdatedAtMs === null) return 'Unavailable';
  const ageMs = Math.max(0, input.nowMs - input.lastUpdatedAtMs);
  const policy = FRESHNESS_POLICY[input.kind];
  if (ageMs <= policy.liveMaxAgeMs) return 'Live';
  if (ageMs <= policy.delayedMaxAgeMs) return 'Delayed';
  return 'Stale';
}

export type IncidentStatus = 'active' | 'closed';

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export type IncidentGeometry =
  | { type: 'Point'; coordinates: [number, number] }
  | { type: 'Polygon'; coordinates: [number, number][][] };

export interface IncidentParticipant {
  id: string;
  incidentId: string;
  displayName: string;
  roleLabel: string;
  joinedAt: number;
  leftAt: number | null;
  connected: boolean;
  lastSeenAt: number;
  location: (GeoPoint & { updatedAt: number }) | null;
}

export interface ContextSnapshot {
  droneId: string;
  latitude: number;
  longitude: number;
  height: number;
  heading: number;
  capturedAt: number;
  frameDataUrl?: string;
}

export interface IncidentAnnotation {
  id: string;
  incidentId: string;
  authorId: string;
  authorName: string;
  kind: 'point' | 'zone' | 'staging';
  label: string;
  geometry: IncidentGeometry;
  contextSnapshot?: ContextSnapshot;
  createdAt: number;
}

export interface IncidentMessage {
  id: string;
  incidentId: string;
  senderId: string;
  senderName: string;
  recipientId: string | null; // null = broadcast to all
  body: string;
  ackedBy: string[];
  createdAt: number;
}

export interface IncidentObservation {
  id: string;
  incidentId: string;
  authorId: string;
  authorName: string;
  text: string;
  latitude: number;
  longitude: number;
  contextSnapshot?: ContextSnapshot;
  createdAt: number;
}

export type IncidentEventType =
  | 'incident.created'
  | 'incident.closed'
  | 'participant.joined'
  | 'participant.left'
  | 'participant.connected'
  | 'participant.disconnected'
  | 'participant.location'
  | 'annotation.created'
  | 'message.sent'
  | 'message.acked'
  | 'observation.created'
  | 'drone.alert'
  | 'drone.removed';

export interface IncidentEvent<T = Record<string, unknown>> {
  incidentId: string;
  seq: number;
  clientEventId?: string;
  type: IncidentEventType;
  actorId: string;
  actorName: string;
  payload: T;
  createdAt: number;
}

export interface IncidentSnapshot {
  id: string;
  title: string;
  status: IncidentStatus;
  location: GeoPoint;
  droneIds: string[];
  ownerId: string;
  createdAt: number;
  closedAt: number | null;
  seq: number;
  participants: IncidentParticipant[];
  annotations: IncidentAnnotation[];
  messages: IncidentMessage[];
  observations: IncidentObservation[];
}

export interface CreateIncidentRequest {
  title: string;
  location: GeoPoint;
  droneIds: string[];
  ownerName?: string;
}

export interface CreateIncidentResponse {
  incident: IncidentSnapshot;
  ownerToken: string;
  inviteToken: string;
  inviteUrlFragment: string;
}

export interface JoinIncidentRequest {
  inviteToken: string;
  displayName: string;
  roleLabel?: string;
  clientEventId: string;
}

export interface JoinIncidentResponse {
  participant: IncidentParticipant;
  sessionToken: string;
  snapshot: IncidentSnapshot;
}

export interface CloseIncidentResponse {
  incident: IncidentSnapshot;
  reviewerToken: string;
}

export const INCIDENT_NAMESPACE = '/incident';

export const INCIDENT_SOCKET_EVENTS = {
  EVENT: 'incident:event',
  TELEMETRY: 'incident:telemetry',
  DEVICES: 'incident:devices',
  CLOSED: 'incident:closed',
} as const;

export interface IncidentTelemetryEnvelope {
  deviceId: string;
  attribute: TelemetryAttribute;
  payload: unknown;
  receivedAt: number;
}
