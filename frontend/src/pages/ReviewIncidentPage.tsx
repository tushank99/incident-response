import { Suspense, lazy, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { IncidentEvent, IncidentSnapshot } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { IncidentTimeline } from '../components/IncidentTimeline';
import { buildSnapshotAtSeq, computeIncidentDigest } from '../store/incident.store';

const IncidentMap = lazy(() => import('../components/IncidentMap').then((m) => ({ default: m.IncidentMap })));

declare global {
  interface Window {
    __REVIEW_QA__?: {
      getDigestAtSeq: (seq: number) => ReturnType<typeof computeIncidentDigest> | null;
    };
  }
}

export function ReviewIncidentPage() {
  const { id } = useParams<{ id: string }>();
  const reviewerToken = typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : '';
  const [snapshot, setSnapshot] = useState<IncidentSnapshot | null>(null);
  const [events, setEvents] = useState<IncidentEvent[]>([]);
  const [scrubSeq, setScrubSeq] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id || !reviewerToken) {
      setError('Missing reviewer token.');
      return;
    }
    const load = async () => {
      try {
        const [snap, evRes] = await Promise.all([
          apiFetch<IncidentSnapshot>(`/api/incidents/${id}`, { token: reviewerToken }),
          apiFetch<{ events: IncidentEvent[] }>(`/api/incidents/${id}/events`, { token: reviewerToken }),
        ]);
        setSnapshot(snap);
        setEvents(evRes.events);
        setScrubSeq(snap.seq);
        window.__REVIEW_QA__ = {
          getDigestAtSeq: (seq: number) => {
            const s = buildSnapshotAtSeq(evRes.events, seq);
            return s ? computeIncidentDigest(s) : null;
          },
        };
      } catch (err) {
        setError((err as Error).message);
      }
    };
    void load();
  }, [id, reviewerToken]);

  if (error) {
    return (
      <div className="join-page" data-testid="review-error">
        <div className="join-card">
          <h2>Review Unavailable</h2>
          <p>{error}</p>
        </div>
      </div>
    );
  }

  if (!snapshot) return <div className="map-loading">Loading review…</div>;

  const activeSnap = scrubSeq ? buildSnapshotAtSeq(events, scrubSeq) ?? snapshot : snapshot;
  const noMap =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('nomap') === '1';

  return (
    <div className="incident-workspace" data-testid="review-page">
      <header className="incident-header">
        <div className="incident-header-left">
          <strong data-testid="review-title">{snapshot.title} (Read-Only Review)</strong>
          <span className="pill pill-standby" data-testid="review-status">
            {snapshot.status}
          </span>
        </div>
      </header>
      <div className="incident-body">
        <main className="incident-col-center mobile-show">
          {noMap ? (
            <div className="map-loading">Map disabled (?nomap=1)</div>
          ) : (
            <Suspense fallback={<div className="map-loading">Loading map…</div>}>
              <IncidentMap snapshotOverride={activeSnap} readOnly />
            </Suspense>
          )}
        </main>
        <aside className="incident-col-right mobile-show">
          <IncidentTimeline
            snapshot={activeSnap}
            events={events}
            scrubSeq={scrubSeq}
            onScrubSeq={setScrubSeq}
          />
        </aside>
      </div>
    </div>
  );
}
