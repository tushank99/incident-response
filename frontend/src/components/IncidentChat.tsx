import { useState } from 'react';
import { apiFetch } from '../api/client';
import { useIncidentStore } from '../store/incident.store';

export function IncidentChat() {
  const snapshot = useIncidentStore((s) => s.snapshot);
  const token = useIncidentStore((s) => s.token);
  const actorId = useIncidentStore((s) => s.actorId);
  const role = useIncidentStore((s) => s.role);
  const [text, setText] = useState('');
  const [recipientId, setRecipientId] = useState<string>('');
  const [obsText, setObsText] = useState('');
  const [sending, setSending] = useState(false);

  if (!snapshot) return null;
  const readOnly = snapshot.status === 'closed' || role === 'reviewer';

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || !token || sending) return;
    setSending(true);
    try {
      await apiFetch(`/api/incidents/${snapshot.id}/messages`, {
        method: 'POST',
        token,
        body: {
          text: text.trim(),
          recipientId: recipientId || null,
          clientEventId: crypto.randomUUID(),
        },
      });
      setText('');
    } finally {
      setSending(false);
    }
  };

  const handleAck = async (messageId: string) => {
    if (!token || readOnly) return;
    await apiFetch(`/api/incidents/${snapshot.id}/messages/${messageId}/ack`, {
      method: 'POST',
      token,
    });
  };

  const handleObservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!obsText.trim() || !token || sending) return;
    setSending(true);
    try {
      const me = snapshot.participants.find((p) => p.id === actorId);
      const lat = me?.location?.latitude ?? snapshot.location.latitude;
      const lon = me?.location?.longitude ?? snapshot.location.longitude;
      await apiFetch(`/api/incidents/${snapshot.id}/observations`, {
        method: 'POST',
        token,
        body: {
          text: obsText.trim(),
          latitude: lat,
          longitude: lon,
          clientEventId: crypto.randomUUID(),
        },
      });
      setObsText('');
    } finally {
      setSending(false);
    }
  };

  const visibleMessages = snapshot.messages.filter(
    (m) => m.recipientId === null || m.recipientId === actorId || m.senderId === actorId || role === 'reviewer',
  );

  return (
    <section className="panel" data-testid="incident-chat-panel">
      <h2 className="panel-title">Chat & Observations</h2>
      <div className="chat-messages" data-testid="chat-messages">
        {visibleMessages.map((m) => {
          const isDm = m.recipientId !== null;
          const acked = actorId ? m.ackedBy.includes(actorId) : false;
          return (
            <div key={m.id} className="chat-msg" data-testid={`chat-msg-${m.id}`}>
              <div className="chat-msg-head">
                <strong>{m.senderName}</strong>
                {isDm && <span className="pill">DM</span>}
                <span className="muted" style={{ fontSize: 11 }}>
                  {new Date(m.createdAt).toLocaleTimeString()}
                </span>
              </div>
              <div>{m.body}</div>
              <div className="chat-msg-foot">
                <span className="muted" style={{ fontSize: 11 }} data-testid={`msg-acks-${m.id}`}>
                  Acks: {m.ackedBy.length}
                </span>
                {!readOnly && m.senderId !== actorId && !acked && (
                  <button
                    type="button"
                    className="btn-link"
                    data-testid={`ack-btn-${m.id}`}
                    onClick={() => handleAck(m.id)}
                  >
                    Acknowledge
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {!readOnly && (
        <>
          <form onSubmit={handleSend} className="chat-form" data-testid="chat-form">
            <select
              value={recipientId}
              onChange={(e) => setRecipientId(e.target.value)}
              data-testid="chat-recipient"
            >
              <option value="">Everyone (Broadcast)</option>
              {snapshot.participants
                .filter((p) => p.id !== actorId && !p.leftAt)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    DM: {p.displayName}
                  </option>
                ))}
            </select>
            <div className="chat-input-row">
              <input
                type="text"
                placeholder="Message..."
                value={text}
                onChange={(e) => setText(e.target.value)}
                data-testid="chat-input"
              />
              <button type="submit" disabled={sending} data-testid="chat-send-btn">
                Send
              </button>
            </div>
          </form>

          <form onSubmit={handleObservation} className="obs-form" data-testid="observation-form">
            <div className="chat-input-row">
              <input
                type="text"
                placeholder="Share field observation..."
                value={obsText}
                onChange={(e) => setObsText(e.target.value)}
                data-testid="observation-input"
              />
              <button type="submit" disabled={sending} data-testid="observation-send-btn">
                Share Obs
              </button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
