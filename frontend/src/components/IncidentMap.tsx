import { useEffect, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import {
  evaluateFreshness,
  type AttitudePayload,
  type ContextSnapshot,
  type GlobalPositionPayload,
  type IncidentSnapshot,
} from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { config } from '../config';
import { computeIncidentDigest, useIncidentStore } from '../store/incident.store';

interface Props {
  snapshotOverride?: IncidentSnapshot | null;
  readOnly?: boolean;
}

declare global {
  interface Window {
    __INCIDENT_QA__?: {
      getEntities: () => Array<{
        id: string;
        kind: 'drone' | 'participant' | 'annotation';
        lon: number;
        lat: number;
        freshness?: string;
      }>;
      getDigest: () => ReturnType<typeof computeIncidentDigest> | null;
    };
  }
}

function captureNearestContextSnapshot(snap: IncidentSnapshot): ContextSnapshot | undefined {
  const { telemetry, selectedDroneId } = useIncidentStore.getState();
  const droneId = selectedDroneId ?? snap.droneIds[0];
  if (!droneId) return undefined;
  const pos = telemetry[droneId]?.global_position?.payload as GlobalPositionPayload | undefined;
  const att = telemetry[droneId]?.attitude?.payload as AttitudePayload | undefined;
  if (!pos) return undefined;
  let frameDataUrl: string | undefined;
  const videoEl = document.querySelector<HTMLVideoElement>('[data-testid="incident-video-player"]');
  if (videoEl && videoEl.videoWidth > 0) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = 135;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
        frameDataUrl = canvas.toDataURL('image/jpeg', 0.6);
      }
    } catch {
      // Ignore tainted canvas
    }
  }
  return {
    droneId,
    latitude: pos.position.latitude,
    longitude: pos.position.longitude,
    height: pos.position.height,
    heading: att?.yaw ?? 0,
    capturedAt: Date.now(),
    frameDataUrl,
  };
}

export function IncidentMap({ snapshotOverride, readOnly = false }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const storeSnap = useIncidentStore((s) => s.snapshot);
  const snapshot = snapshotOverride ?? storeSnap;
  const telemetry = useIncidentStore((s) => s.telemetry);
  const token = useIncidentStore((s) => s.token);
  const connected = useIncidentStore((s) => s.connected);
  const availableDroneIds = useIncidentStore((s) => s.availableDroneIds);

  const [mode, setMode] = useState<'pan' | 'point' | 'zone'>('pan');
  const [markerLabel, setMarkerLabel] = useState('Hazard');
  const [zonePoints, setZonePoints] = useState<Array<[number, number]>>([]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const imagery =
      config.mapTiles === 'osm'
        ? new Cesium.UrlTemplateImageryProvider({ url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png' })
        : new Cesium.UrlTemplateImageryProvider({
            url: 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
            subdomains: ['0', '1', '2', '3'],
          });

    const viewer = new Cesium.Viewer(el, {
      animation: false,
      timeline: false,
      homeButton: false,
      infoBox: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      baseLayerPicker: false,
      geocoder: false,
      selectionIndicator: false,
      requestRenderMode: true,
      baseLayer: new Cesium.ImageryLayer(imagery),
    });
    viewerRef.current = viewer;

    if (snapshot) {
      viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(snapshot.location.longitude, snapshot.location.latitude, 1200),
      });
    }

    return () => {
      viewerRef.current = null;
      if (!viewer.isDestroyed()) viewer.destroy();
    };
  }, []);

  // Click handler for placing point markers or polygon vertices
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || readOnly || mode === 'pan' || !snapshot || !token) return;
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction(async (click: { position: Cesium.Cartesian2 }) => {
      const cartesian = viewer.camera.pickEllipsoid(click.position, viewer.scene.globe.ellipsoid);
      if (!cartesian) return;
      const carto = Cesium.Cartographic.fromCartesian(cartesian);
      const lon = Cesium.Math.toDegrees(carto.longitude);
      const lat = Cesium.Math.toDegrees(carto.latitude);

      if (mode === 'point') {
        await apiFetch(`/api/incidents/${snapshot.id}/annotations`, {
          method: 'POST',
          token,
          body: {
            kind: 'point',
            label: markerLabel || 'Marker',
            geometry: { type: 'Point', coordinates: [lon, lat] },
            contextSnapshot: captureNearestContextSnapshot(snapshot),
            clientEventId: crypto.randomUUID(),
          },
        });
        setMode('pan');
      } else if (mode === 'zone') {
        setZonePoints((prev) => [...prev, [lon, lat]]);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    return () => handler.destroy();
  }, [mode, markerLabel, snapshot, token, readOnly]);

  const finishZone = async () => {
    if (!snapshot || !token || zonePoints.length < 3) return;
    const ring = [...zonePoints, zonePoints[0]];
    await apiFetch(`/api/incidents/${snapshot.id}/annotations`, {
      method: 'POST',
      token,
      body: {
        kind: 'zone',
        label: markerLabel || 'Zone',
        geometry: { type: 'Polygon', coordinates: [ring] },
        contextSnapshot: captureNearestContextSnapshot(snapshot),
        clientEventId: crypto.randomUUID(),
      },
    });
    setZonePoints([]);
    setMode('pan');
  };

  // Sync entities to Cesium + guarded QA hook
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !snapshot) return;
    const now = Date.now();
    const qaEntities: Array<{
      id: string;
      kind: 'drone' | 'participant' | 'annotation';
      lon: number;
      lat: number;
      freshness?: string;
    }> = [];

    viewer.entities.removeAll();

    for (const droneId of snapshot.droneIds) {
      const posEntry = telemetry[droneId]?.global_position;
      const pos = posEntry?.payload as GlobalPositionPayload | undefined;
      if (!pos) continue;
      const freshness = evaluateFreshness({
        kind: 'position',
        nowMs: now,
        lastUpdatedAtMs: posEntry?.receivedAt ?? null,
        sourceConnected: true,
        viewerConnected: connected,
        available: availableDroneIds.includes(droneId),
      });
      const lon = pos.position.longitude;
      const lat = pos.position.latitude;
      viewer.entities.add({
        id: `drone:${droneId}`,
        position: Cesium.Cartesian3.fromDegrees(lon, lat, pos.position.elevation),
        point: { pixelSize: 12, color: Cesium.Color.CYAN, outlineColor: Cesium.Color.BLACK, outlineWidth: 2 },
        label: { text: droneId, font: '12px sans-serif', pixelOffset: new Cesium.Cartesian2(0, -18) },
      });
      qaEntities.push({ id: droneId, kind: 'drone', lon, lat, freshness });
    }

    for (const p of snapshot.participants) {
      if (!p.location || p.leftAt) continue;
      // M4: Swap lat/lon for participant marker
      const lon = config.mutation === 'm4' ? p.location.latitude : p.location.longitude;
      const lat = config.mutation === 'm4' ? p.location.longitude : p.location.latitude;
      const freshness = evaluateFreshness({
        kind: 'participant_location',
        nowMs: now,
        lastUpdatedAtMs: p.location.updatedAt,
        sourceConnected: p.connected,
        viewerConnected: connected,
        available: true,
      });
      viewer.entities.add({
        id: `part:${p.id}`,
        position: Cesium.Cartesian3.fromDegrees(lon, lat, 2),
        point: { pixelSize: 10, color: Cesium.Color.LIMEGREEN, outlineColor: Cesium.Color.BLACK, outlineWidth: 1 },
        label: { text: p.displayName, font: '11px sans-serif', pixelOffset: new Cesium.Cartesian2(0, -16) },
      });
      qaEntities.push({ id: p.id, kind: 'participant', lon, lat, freshness });
    }

    for (const ann of snapshot.annotations) {
      if (ann.geometry.type === 'Point') {
        const [lon, lat] = ann.geometry.coordinates;
        viewer.entities.add({
          id: `ann:${ann.id}`,
          position: Cesium.Cartesian3.fromDegrees(lon, lat, 2),
          point: { pixelSize: 11, color: Cesium.Color.ORANGE, outlineColor: Cesium.Color.BLACK, outlineWidth: 2 },
          label: { text: ann.label, font: '12px sans-serif', pixelOffset: new Cesium.Cartesian2(0, -16) },
        });
        qaEntities.push({ id: ann.id, kind: 'annotation', lon, lat });
      } else if (ann.geometry.type === 'Polygon') {
        const ring = ann.geometry.coordinates[0] ?? [];
        const flat = ring.flatMap(([lon, lat]) => [lon, lat]);
        if (flat.length >= 6) {
          viewer.entities.add({
            id: `ann:${ann.id}`,
            polygon: {
              hierarchy: Cesium.Cartesian3.fromDegreesArray(flat),
              material: Cesium.Color.RED.withAlpha(0.28),
              outline: true,
              outlineColor: Cesium.Color.RED,
            },
          });
          qaEntities.push({ id: ann.id, kind: 'annotation', lon: ring[0][0], lat: ring[0][1] });
        }
      }
    }

    viewer.scene.requestRender();

    if (config.qaHook) {
      window.__INCIDENT_QA__ = {
        getEntities: () => qaEntities,
        getDigest: () => computeIncidentDigest(snapshot),
      };
    } else {
      delete window.__INCIDENT_QA__;
    }
  }, [snapshot, telemetry, connected, availableDroneIds]);

  return (
    <div className="incident-map-wrap" style={{ position: 'relative', width: '100%', height: '100%' }}>
      {!readOnly && snapshot?.status === 'active' && (
        <div className="map-toolbar" data-testid="map-toolbar">
          <input
            type="text"
            value={markerLabel}
            onChange={(e) => setMarkerLabel(e.target.value)}
            placeholder="Label"
            style={{ width: 110 }}
            data-testid="map-marker-label"
          />
          <button
            type="button"
            className={mode === 'point' ? 'active' : ''}
            onClick={() => setMode(mode === 'point' ? 'pan' : 'point')}
            data-testid="map-mode-point"
          >
            {mode === 'point' ? 'Click map…' : 'Drop Marker'}
          </button>
          <button
            type="button"
            className={mode === 'zone' ? 'active' : ''}
            onClick={() => {
              setZonePoints([]);
              setMode(mode === 'zone' ? 'pan' : 'zone');
            }}
            data-testid="map-mode-zone"
          >
            Draw Zone
          </button>
          {mode === 'zone' && zonePoints.length >= 3 && (
            <button type="button" onClick={finishZone} data-testid="map-finish-zone">
              Finish Zone ({zonePoints.length})
            </button>
          )}
        </div>
      )}
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} data-testid="incident-map" />
    </div>
  );
}
