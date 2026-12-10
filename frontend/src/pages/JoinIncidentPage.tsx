import { useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { JoinIncidentResponse } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { useIncidentStore } from '../store/incident.store';

export function JoinIncidentPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const initSession = useIncidentStore((s) => s.initSession);

  const inviteToken = typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : '';
  const [displayName, setDisplayName] = useState('');
  const [roleLabel, setRoleLabel] = useState('Responder');
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Generated ONCE per join attempt so rapid double-clicks send the same clientEventId
  const clientEventIdRef = useRef<string>(crypto.randomUUID());

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !inviteToken) {
      setError('Invalid or missing invite link token.');
      return;
    }
    if (!displayName.trim()) {
      setError('Please enter your name.');
      return;
    }
    setJoining(true);
    setError(null);
    try {
      const res = await apiFetch<JoinIncidentResponse>(`/api/incidents/${id}/join`, {
        method: 'POST',
        body: {
          inviteToken,
          displayName: displayName.trim(),
          roleLabel: roleLabel.trim() || 'Responder',
          clientEventId: clientEventIdRef.current,
        },
      });
      sessionStorage.setItem(
        `incident_session_${id}`,
        JSON.stringify({ token: res.sessionToken, role: 'participant', actorId: res.participant.id }),
      );
      initSession({
        snapshot: res.snapshot,
        token: res.sessionToken,
        role: 'participant',
        actorId: res.participant.id,
      });
      navigate(`/incident/${id}${window.location.search}`);
    } catch (err) {
      setError((err as Error).message);
      setJoining(false);
    }
  };

  return (
    <div className="join-page" data-testid="join-page">
      <form className="join-card" onSubmit={handleJoin}>
        <h1>Join Live Incident</h1>
        <p className="muted">Incident: {id}</p>
        {error && (
          <div className="error-banner" data-testid="join-error">
            {error}
          </div>
        )}
        <label>
          Your Name
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="e.g. Chief Miller"
            data-testid="join-name-input"
            required
          />
        </label>
        <label>
          Role / Agency
          <input
            type="text"
            value={roleLabel}
            onChange={(e) => setRoleLabel(e.target.value)}
            placeholder="e.g. Fire Dept"
            data-testid="join-role-input"
          />
        </label>
        <button type="submit" disabled={joining} data-testid="join-submit-btn">
          {joining ? 'Joining…' : 'Join Incident'}
        </button>
      </form>
    </div>
  );
}
