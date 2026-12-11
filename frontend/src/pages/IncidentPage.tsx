import { Suspense, lazy, useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import type { IncidentEvent, IncidentSnapshot } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { config } from '../config';
import { IncidentChat } from '../components/IncidentChat';
import { IncidentDronePanel } from '../components/IncidentDronePanel';
import { IncidentHeader } from '../components/IncidentHeader';
import { IncidentTimeline } from '../components/IncidentTimeline';
import { ParticipantsPanel } from '../components/ParticipantsPanel';
import { connectIncidentSocket } from '../socket/incident-socket';
import { computeIncidentDigest, useIncidentStore } from '../store/incident.store';

const IncidentMap = lazy(() => import('../components/IncidentMap').then((m) => ({ default: m.IncidentMap })));

type MobileTab = 'map' | 'drones' | 'chat' | 'people' | 'history';

export function IncidentPage() {
  const { id } = useParams<{ id: string }>();
  const locState = useLocation().state as { inviteUrlFragment?: string } | null;
  const snapshot = useIncidentStore((s) => s.snapshot);
  const events = useIncidentStore((s) => s.events);
  const token = useIncidentStore((s) => s.token);
  const initSession = useIncidentStore((s) => s.initSession);

  const [mobileTab, setMobileTab] = useState<MobileTab>('map');
  const [error, setError] = useState<string | null>(null);
  const noMap =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('nomap') === '1';

  // Always expose digest helper immediately when ?qa=1 is active (independent of lazy Cesium mount)
  useEffect(() => {
    if (!config.qaHook || !snapshot) return;
    const prev = window.__INCIDENT_QA__;
    window.__INCIDENT_QA__ = {
      getEntities: prev?.getEntities ?? (() => []),
      getDigest: () => computeIncidentDigest(snapshot),
    };
  }, [snapshot]);

  useEffect(() => {
    if (!id) return;
    const saved = sessionStorage.getItem(`incident_session_${id}`);
    const parsed = saved
      ? (JSON.parse(saved) as { token: string; role: 'owner' | 'participant' | 'reviewer'; actorId: string })
      : null;

    const activeToken = token ?? parsed?.token;
    const activeRole = useIncidentStore.getState().role ?? parsed?.role ?? 'participant';
    const activeActorId = useIncidentStore.getState().actorId ?? parsed?.actorId ?? '';

    if (!activeToken) {
      setError('No active session token for this incident.');
      return;
    }

    let disconnect: (() => void) | undefined;
    const boot = async () => {
      try {
        const [snap, evRes] = await Promise.all([
          apiFetch<IncidentSnapshot>(`/api/incidents/${id}`, { token: activeToken }),
          apiFetch<{ events: IncidentEvent[] }>(`/api/incidents/${id}/events`, { token: activeToken }),
        ]);
        initSession({
          snapshot: snap,
          token: activeToken,
          role: activeRole,
          actorId: activeActorId,
          events: evRes.events,
        });
        if (snap.status === 'active') {
          disconnect = connectIncidentSocket(id, activeToken);
        }
      } catch (err) {
        setError((err as Error).message);
      }
    };
    void boot();

    return () => {
      disconnect?.();
    };
  }, [id, token, initSession]);

  // Share geolocation if browser supports it
  useEffect(() => {
    if (!id || !token || snapshot?.status !== 'active') return;
    if (!('geolocation' in navigator)) return;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        void apiFetch(`/api/incidents/${id}/location`, {
          method: 'PATCH',
          token,
          body: { latitude: pos.coords.latitude, longitude: pos.coords.longitude },
        }).catch(() => undefined);
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [id, token, snapshot?.status]);

  if (error) {
    return (
      <div className="join-page" data-testid="incident-error">
        <div className="join-card">
          <h2>Access Denied</h2>
          <p>{error}</p>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return <div className="map-loading">Loading incident…</div>;
  }

  return (
    <div className="incident-workspace" data-testid="incident-workspace" data-mobile-tab={mobileTab}>
      <IncidentHeader inviteUrlFragment={locState?.inviteUrlFragment} />

      <div className="incident-body">
        <aside className={`incident-col-left ${mobileTab === 'drones' || mobileTab === 'people' ? 'mobile-show' : ''}`}>
          <div className={mobileTab === 'people' ? 'mobile-only-block' : ''}>
            <ParticipantsPanel />
          </div>
          <div className={mobileTab === 'drones' ? 'mobile-only-block' : ''}>
            <IncidentDronePanel />
          </div>
        </aside>

        <main className={`incident-col-center ${mobileTab === 'map' ? 'mobile-show' : ''}`}>
          {noMap ? (
            <div className="map-loading" data-testid="incident-map-disabled">
              Map disabled (?nomap=1)
            </div>
          ) : (
            <Suspense fallback={<div className="map-loading">Loading map…</div>}>
              <IncidentMap />
            </Suspense>
          )}
        </main>

        <aside className={`incident-col-right ${mobileTab === 'chat' || mobileTab === 'history' ? 'mobile-show' : ''}`}>
          <div className={mobileTab === 'chat' ? 'mobile-only-block' : ''}>
            <IncidentChat />
          </div>
          <div className={mobileTab === 'history' ? 'mobile-only-block' : ''}>
            <IncidentTimeline snapshot={snapshot} events={events} />
          </div>
        </aside>
      </div>

      <nav className="mobile-tab-bar" data-testid="mobile-tab-bar">
        {(['map', 'drones', 'chat', 'people', 'history'] as MobileTab[]).map((t) => (
          <button
            key={t}
            type="button"
            className={mobileTab === t ? 'active' : ''}
            onClick={() => setMobileTab(t)}
            data-testid={`mobile-tab-${t}`}
          >
            {t}
          </button>
        ))}
      </nav>
    </div>
  );
}
