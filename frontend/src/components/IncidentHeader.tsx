import { useEffect, useState } from 'react';
import type { FreshnessState } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { useIncidentStore } from '../store/incident.store';
import { FreshnessIndicator } from './FreshnessIndicator';

interface Props {
  inviteUrlFragment?: string | null;
}

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m % 60)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

export function IncidentHeader({ inviteUrlFragment }: Props) {
  const snapshot = useIncidentStore((s) => s.snapshot);
  const role = useIncidentStore((s) => s.role);
  const token = useIncidentStore((s) => s.token);
  const connected = useIncidentStore((s) => s.connected);
  const reviewerToken = useIncidentStore((s) => s.reviewerToken);
  const markClosed = useIncidentStore((s) => s.markClosed);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!snapshot || snapshot.status === 'closed') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [snapshot]);

  if (!snapshot) return null;

  const endMs = snapshot.closedAt ?? now;
  const elapsed = formatDuration(endMs - snapshot.createdAt);
  const socketFreshness: FreshnessState =
    snapshot.status === 'closed' ? 'Unavailable' : connected ? 'Live' : 'Disconnected';

  const handleCopyInvite = () => {
    if (!inviteUrlFragment) return;
    const url = `${window.location.origin}${inviteUrlFragment}`;
    void navigator.clipboard?.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleClose = async () => {
    if (!token || role !== 'owner') return;
    const res = await apiFetch<{ reviewerToken: string }>(`/api/incidents/${snapshot.id}/close`, {
      method: 'POST',
      token,
    });
    markClosed(res.reviewerToken);
  };

  return (
    <header className="incident-header" data-testid="incident-header">
      <div className="incident-header-left">
        <strong data-testid="incident-title">{snapshot.title}</strong>
        <span
          className={`pill ${snapshot.status === 'active' ? 'pill-in_flight' : 'pill-standby'}`}
          data-testid="incident-status"
        >
          {snapshot.status}
        </span>
        <span className="muted" data-testid="incident-duration">
          {elapsed}
        </span>
        <FreshnessIndicator state={socketFreshness} signal="socket" label="Socket" />
      </div>
      <div className="incident-header-actions">
        {inviteUrlFragment && snapshot.status === 'active' && (
          <button type="button" className="btn-secondary" onClick={handleCopyInvite} data-testid="copy-invite-btn">
            {copied ? 'Copied!' : 'Copy Invite Link'}
          </button>
        )}
        {role === 'owner' && snapshot.status === 'active' && (
          <button type="button" className="btn-danger" onClick={handleClose} data-testid="close-incident-btn">
            Close Incident
          </button>
        )}
        {reviewerToken && (
          <a
            className="btn-secondary"
            href={`/review/${snapshot.id}#${reviewerToken}`}
            data-testid="reviewer-link"
          >
            Open Read-Only Review
          </a>
        )}
      </div>
    </header>
  );
}
