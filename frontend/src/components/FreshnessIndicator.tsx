import type { FreshnessSignalKind, FreshnessState } from '@cockpit/protocol';

interface Props {
  state: FreshnessState;
  signal: FreshnessSignalKind;
  label?: string;
  ageMs?: number | null;
}

const COLORS: Record<FreshnessState, string> = {
  Live: '#16a34a',
  Delayed: '#d97706',
  Stale: '#dc2626',
  Disconnected: '#64748b',
  Unavailable: '#475569',
};

export function FreshnessIndicator({ state, signal, label, ageMs }: Props) {
  return (
    <span
      className={`freshness-badge freshness-${state.toLowerCase()}`}
      data-testid={`freshness-${signal}`}
      data-signal={signal}
      data-freshness={state}
      data-age-ms={ageMs ?? ''}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '2px 8px',
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 600,
        backgroundColor: `${COLORS[state]}22`,
        color: COLORS[state],
        border: `1px solid ${COLORS[state]}66`,
      }}
    >
      <span
        style={{
          width: 6,
          height: 6,
          borderRadius: '50%',
          backgroundColor: COLORS[state],
        }}
      />
      {label ? `${label}: ` : ''}
      {state}
    </span>
  );
}
