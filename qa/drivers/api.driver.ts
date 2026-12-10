import type {
  CloseIncidentResponse,
  CreateIncidentRequest,
  CreateIncidentResponse,
  IncidentEvent,
  IncidentSnapshot,
  JoinIncidentRequest,
  JoinIncidentResponse,
  SimSnapshot,
} from '@cockpit/protocol';

export const API_URL = process.env.API_URL ?? 'http://localhost:4000';

export async function apiJson<T>(path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers['authorization'] = `Bearer ${opts.token}`;
  const res = await fetch(`${API_URL}${path}`, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

export async function resetSimulatorAndFaults(): Promise<void> {
  await apiJson('/api/control/fault', { method: 'DELETE' });
  await apiJson('/api/control/sim', { method: 'POST', body: { action: 'reset' } });
  await apiJson('/api/control/sim', { method: 'POST', body: { action: 'start' } });
  await apiJson('/api/control/video', { method: 'POST', body: { action: 'start' } });
}

export async function getControlState(): Promise<SimSnapshot> {
  const { data } = await apiJson<SimSnapshot>('/api/control/state');
  return data;
}

export async function injectFault(body: { kind: string; deviceId?: string; seconds?: number; value?: number }): Promise<void> {
  await apiJson('/api/control/fault', { method: 'POST', body });
}

export async function clearFaults(): Promise<void> {
  await apiJson('/api/control/fault', { method: 'DELETE' });
}

export async function createIncident(req: CreateIncidentRequest): Promise<CreateIncidentResponse> {
  const { status, data } = await apiJson<CreateIncidentResponse>('/api/incidents', { method: 'POST', body: req });
  if (status !== 201) throw new Error(`createIncident failed: ${status}`);
  return data;
}

export async function joinIncident(incidentId: string, req: JoinIncidentRequest): Promise<JoinIncidentResponse> {
  const { status, data } = await apiJson<JoinIncidentResponse>(`/api/incidents/${incidentId}/join`, {
    method: 'POST',
    body: req,
  });
  if (status !== 200) throw new Error(`joinIncident failed: ${status}`);
  return data;
}

export async function closeIncident(incidentId: string, ownerToken: string): Promise<CloseIncidentResponse> {
  const { status, data } = await apiJson<CloseIncidentResponse>(`/api/incidents/${incidentId}/close`, {
    method: 'POST',
    token: ownerToken,
  });
  if (status !== 200) throw new Error(`closeIncident failed: ${status}`);
  return data;
}

export async function getIncidentSnapshot(incidentId: string, token: string): Promise<IncidentSnapshot> {
  const { status, data } = await apiJson<IncidentSnapshot>(`/api/incidents/${incidentId}`, { token });
  if (status !== 200) throw new Error(`getIncidentSnapshot failed: ${status}`);
  return data;
}

export async function getIncidentEvents(incidentId: string, token: string, afterSeq = 0): Promise<IncidentEvent[]> {
  const { status, data } = await apiJson<{ events: IncidentEvent[] }>(
    `/api/incidents/${incidentId}/events?afterSeq=${afterSeq}`,
    { token },
  );
  if (status !== 200) throw new Error(`getIncidentEvents failed: ${status}`);
  return data.events;
}
