import { Suspense, lazy, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { DEVICES_TOPIC } from '@cockpit/protocol';
import type { CreateIncidentResponse, DeviceInfo } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { config } from '../config';
import { useDeviceSubscriptions } from '../hooks/useDeviceSubscriptions';
import { socketClient } from '../socket/socket-client';
import { useIncidentStore } from '../store/incident.store';
import { useTelemetryStore } from '../store/telemetry.store';
import { AlertToasts } from '../components/AlertToasts';
import { DeviceList } from '../components/DeviceList';
import { SocketBadge } from '../components/SocketBadge';
import { TelemetryPanel } from '../components/TelemetryPanel';
import { VideoTile } from '../components/VideoTile';

const CesiumMap = lazy(() => import('../components/CesiumMap').then((m) => ({ default: m.CesiumMap })));

export function CockpitPage() {
  const navigate = useNavigate();
  const devices = useTelemetryStore((s) => s.devices);
  const data = useTelemetryStore((s) => s.data);
  const setDevices = useTelemetryStore((s) => s.setDevices);
  const initIncidentSession = useIncidentStore((s) => s.initSession);

  const handleStartIncident = async () => {
    const droneIds = devices.filter((d) => d.type === 'drone').map((d) => d.id);
    const firstPos = droneIds.map((id) => data[id]?.global_position?.position).find(Boolean);
    const location = firstPos
      ? { latitude: firstPos.latitude, longitude: firstPos.longitude }
      : { latitude: 18.5204, longitude: 73.8567 };
    const res = await apiFetch<CreateIncidentResponse>('/api/incidents', {
      method: 'POST',
      body: { title: 'Live Incident Response', location, droneIds, ownerName: 'Ops Lead' },
    });
    sessionStorage.setItem(
      `incident_session_${res.incident.id}`,
      JSON.stringify({ token: res.ownerToken, role: 'owner', actorId: res.incident.ownerId }),
    );
    initIncidentSession({
      snapshot: res.incident,
      token: res.ownerToken,
      role: 'owner',
      actorId: res.incident.ownerId,
    });
    navigate(`/incident/${res.incident.id}`, { state: { inviteUrlFragment: res.inviteUrlFragment } });
  };

  useEffect(() => {
    socketClient.connect(config.apiUrl, config.orgId);
    const unsubscribe = socketClient.subscribe(DEVICES_TOPIC, (payload) => {
      if (Array.isArray(payload)) setDevices(payload as DeviceInfo[]);
    });
    apiFetch<{ devices: DeviceInfo[] }>('/api/devices')
      .then((res) => {
        if (useTelemetryStore.getState().devices.length === 0) setDevices(res.devices);
      })
      .catch(() => undefined);
    return () => {
      unsubscribe();
      socketClient.disconnect();
    };
  }, [setDevices]);

  useDeviceSubscriptions(devices, config.orgId);

  return (
    <div className="cockpit">
      <header className="cockpit-top">
        <div className="brand">FlytBase Cockpit</div>
        <div className="top-right">
          <button
            type="button"
            className="btn-primary"
            onClick={handleStartIncident}
            data-testid="start-incident-btn"
          >
            Start Incident
          </button>
          <SocketBadge />
          <a className="dashboard-link" href={`${config.apiUrl}/dashboard`} target="_blank" rel="noreferrer">
            Control panel →
          </a>
        </div>
      </header>
      <aside className="cockpit-left">
        <DeviceList />
        <TelemetryPanel />
      </aside>
      <main className="cockpit-map">
        <Suspense fallback={<div className="map-loading">Loading map…</div>}>
          <CesiumMap />
        </Suspense>
        <VideoTile />
      </main>
      <AlertToasts />
    </div>
  );
}
