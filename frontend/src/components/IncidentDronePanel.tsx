import { useEffect, useRef, useState } from 'react';
import {
  evaluateFreshness,
  type BatteryPayload,
  type FreshnessState,
  type HeartbeatPayload,
  type VideoPayload,
} from '@cockpit/protocol';
import { config } from '../config';
import { useIncidentStore } from '../store/incident.store';
import { FreshnessIndicator } from './FreshnessIndicator';
import { playWhep, type WhepState } from './whep';

function flattenFields(obj: unknown, prefix = ''): Array<{ key: string; value: string }> {
  if (obj === null || obj === undefined) return [];
  if (typeof obj !== 'object') {
    return [{ key: prefix, value: typeof obj === 'number' ? Number(obj.toFixed(3)).toString() : String(obj) }];
  }
  const rows: Array<{ key: string; value: string }> = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const nextKey = prefix ? `${prefix}.${k}` : k;
    rows.push(...flattenFields(v, nextKey));
  }
  return rows;
}

export function IncidentDronePanel() {
  const snapshot = useIncidentStore((s) => s.snapshot);
  const telemetry = useIncidentStore((s) => s.telemetry);
  const selectedDroneId = useIncidentStore((s) => s.selectedDroneId);
  const selectDrone = useIncidentStore((s) => s.selectDrone);
  const availableDroneIds = useIncidentStore((s) => s.availableDroneIds);
  const socketConnected = useIncidentStore((s) => s.connected);
  const setVideoFrameTime = useIncidentStore((s) => s.setVideoFrameTime);
  const videoFrameUpdatedAt = useIncidentStore((s) => s.videoFrameUpdatedAt);

  const videoRef = useRef<HTMLVideoElement>(null);
  const [whepState, setWhepState] = useState<WhepState>('connecting');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  const droneIds = snapshot?.droneIds ?? [];
  const activeDroneId = selectedDroneId ?? droneIds[0] ?? null;

  // M2: Telemetry for another drone shown under selected drone
  const telemetrySourceId =
    config.mutation === 'm2' && activeDroneId && droneIds.length > 1
      ? droneIds.find((id) => id !== activeDroneId) ?? activeDroneId
      : activeDroneId;

  const droneTelemetry = telemetrySourceId ? telemetry[telemetrySourceId] ?? {} : {};
  const videoEntry = activeDroneId ? telemetry[activeDroneId]?.video : undefined;
  const videoPayload = videoEntry?.payload as VideoPayload | undefined;
  const videoEnabled = videoPayload?.enabled === true && !!videoPayload.url;

  useEffect(() => {
    const el = videoRef.current;
    if (!videoEnabled || !el || !videoPayload?.url) return;
    return playWhep(videoPayload.url, el, setWhepState);
  }, [videoEnabled, videoPayload?.url]);

  // Real decoded frame progression tracking (requestVideoFrameCallback + totalVideoFrames fallback)
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !activeDroneId || !videoEnabled) return;
    let cancelled = false;
    let lastFrames = -1;

    const tick = () => {
      if (cancelled) return;
      const q = (el as HTMLVideoElement & { getVideoPlaybackQuality?: () => { totalVideoFrames: number } }).getVideoPlaybackQuality?.();
      const frames = q?.totalVideoFrames ?? 0;
      if (frames > lastFrames && frames > 0) {
        lastFrames = frames;
        setVideoFrameTime(activeDroneId, Date.now());
      }
    };

    const interval = setInterval(tick, 400);
    const rvfc = (el as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }).requestVideoFrameCallback;
    let handle: number | null = null;
    if (typeof rvfc === 'function') {
      const onFrame = () => {
        if (cancelled) return;
        setVideoFrameTime(activeDroneId, Date.now());
        handle = rvfc.call(el, onFrame);
      };
      handle = rvfc.call(el, onFrame);
    }

    return () => {
      cancelled = true;
      clearInterval(interval);
      const cancelRvfc = (el as HTMLVideoElement & { cancelVideoFrameCallback?: (id: number) => void }).cancelVideoFrameCallback;
      if (handle !== null && typeof cancelRvfc === 'function') {
        cancelRvfc.call(el, handle);
      }
    };
  }, [activeDroneId, videoEnabled, setVideoFrameTime]);

  if (!snapshot || droneIds.length === 0) {
    return (
      <section className="panel" data-testid="incident-drone-panel">
        <h2 className="panel-title">Drones</h2>
        <div className="muted">No drones attached to this incident.</div>
      </section>
    );
  }

  const isAvailable = activeDroneId ? availableDroneIds.includes(activeDroneId) : false;
  const hb = droneTelemetry.heartbeat?.payload as HeartbeatPayload | undefined;
  const sourceConnected = hb ? hb.connected !== false : true;

  const latestTelemetryAt = Math.max(
    0,
    ...Object.values(droneTelemetry).map((e) => e.receivedAt),
  ) || null;
  const posReceivedAt = droneTelemetry.global_position?.receivedAt ?? null;
  const frameAt = activeDroneId ? videoFrameUpdatedAt[activeDroneId] ?? null : null;

  const telemetryFreshness = evaluateFreshness({
    kind: 'telemetry',
    nowMs: now,
    lastUpdatedAtMs: latestTelemetryAt,
    sourceConnected,
    viewerConnected: socketConnected,
    available: isAvailable,
  });

  const positionFreshness = evaluateFreshness({
    kind: 'position',
    nowMs: now,
    lastUpdatedAtMs: posReceivedAt,
    sourceConnected,
    viewerConnected: socketConnected,
    available: isAvailable,
  });

  let videoFreshness: FreshnessState = evaluateFreshness({
    kind: 'video',
    nowMs: now,
    lastUpdatedAtMs: frameAt,
    sourceConnected: sourceConnected && whepState === 'playing',
    viewerConnected: socketConnected,
    available: isAvailable && videoEnabled,
  });
  // M3: Frozen video still labelled Live while HTML player reports playing
  if (config.mutation === 'm3' && videoEnabled && whepState === 'playing') {
    videoFreshness = 'Live';
  }

  const battery = droneTelemetry.battery?.payload as BatteryPayload | undefined;
  const lowBattery = battery !== undefined && battery.percent < 25;

  const dynamicRows = Object.entries(droneTelemetry)
    .filter(([attr]) => attr !== 'video')
    .flatMap(([attr, entry]) => flattenFields(entry.payload, attr));

  return (
    <section className="panel" data-testid="incident-drone-panel">
      <div className="drone-tabs" role="tablist">
        {droneIds.map((id) => (
          <button
            key={id}
            type="button"
            className={`drone-tab ${id === activeDroneId ? 'active' : ''}`}
            data-testid={`drone-tab-${id}`}
            onClick={() => selectDrone(id)}
          >
            {id}
          </button>
        ))}
      </div>

      <div className="freshness-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '8px 0' }}>
        <FreshnessIndicator
          state={telemetryFreshness}
          signal="telemetry"
          label="Telemetry"
          ageMs={latestTelemetryAt ? now - latestTelemetryAt : null}
        />
        <FreshnessIndicator
          state={positionFreshness}
          signal="position"
          label="Pos"
          ageMs={posReceivedAt ? now - posReceivedAt : null}
        />
        <FreshnessIndicator
          state={videoFreshness}
          signal="video"
          label="Video"
          ageMs={frameAt ? now - frameAt : null}
        />
      </div>

      {lowBattery && (
        <div className="low-battery-banner" data-testid="low-battery-banner">
          Low battery warning: {battery.percent.toFixed(0)}% remaining
        </div>
      )}

      <div className="incident-video-box" style={{ marginBottom: 8 }}>
        <div className="video-header">
          <span data-testid="incident-video-drone">{activeDroneId}</span>
          <span className="muted" data-testid="incident-video-url">
            {videoPayload?.url ?? 'off'}
          </span>
        </div>
        {videoEnabled ? (
          <video
            ref={videoRef}
            data-testid="incident-video-player"
            data-drone-id={activeDroneId ?? ''}
            data-stream-url={videoPayload?.url ?? ''}
            data-whep-state={whepState}
            autoPlay
            muted
            playsInline
            className="video-player"
          />
        ) : (
          <div
            className="video-placeholder"
            data-testid="incident-video-player"
            data-drone-id={activeDroneId ?? ''}
            data-stream-url={videoPayload?.url ?? ''}
            data-whep-state="off"
          >
            Video unavailable
          </div>
        )}
      </div>

      <dl className="telemetry" data-testid="dynamic-telemetry-list">
        {dynamicRows.map((r) => (
          <div key={r.key} className="telemetry-row" data-testid={`telemetry-field-${r.key}`}>
            <dt>{r.key}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
