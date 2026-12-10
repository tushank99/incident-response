import { Router, type Request, type Response } from 'express';
import { HttpError, type IncidentService } from './service.js';

function bearerToken(req: Request): string | undefined {
  const auth = req.get('authorization');
  if (!auth?.startsWith('Bearer ')) return undefined;
  return auth.slice(7).trim();
}

function handle(fn: (req: Request, res: Response) => void) {
  return (req: Request, res: Response) => {
    try {
      fn(req, res);
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  };
}

export function incidentsRouter(service: IncidentService): Router {
  const r = Router();

  r.post(
    '/',
    handle((req, res) => {
      const result = service.createIncident(req.body);
      res.status(201).json(result);
    }),
  );

  r.post(
    '/:id/join',
    handle((req, res) => {
      const result = service.joinIncident(req.params.id, req.body);
      res.status(200).json(result);
    }),
  );

  r.get(
    '/:id',
    handle((req, res) => {
      const snap = service.getSnapshot(req.params.id, bearerToken(req));
      res.json(snap);
    }),
  );

  r.get(
    '/:id/events',
    handle((req, res) => {
      const afterSeq = Number(req.query.afterSeq ?? 0) || 0;
      const events = service.getEvents(req.params.id, bearerToken(req), afterSeq);
      res.json({ events });
    }),
  );

  r.post(
    '/:id/leave',
    handle((req, res) => {
      service.leaveIncident(req.params.id, bearerToken(req));
      res.json({ ok: true });
    }),
  );

  r.post(
    '/:id/close',
    handle((req, res) => {
      const result = service.closeIncident(req.params.id, bearerToken(req));
      res.json(result);
    }),
  );

  r.patch(
    '/:id/location',
    handle((req, res) => {
      const { latitude, longitude } = req.body ?? {};
      const ev = service.updateLocation(req.params.id, bearerToken(req), latitude, longitude);
      res.json({ event: ev });
    }),
  );

  r.post(
    '/:id/messages',
    handle((req, res) => {
      const msg = service.sendMessage(req.params.id, bearerToken(req), req.body ?? {});
      res.status(201).json({ message: msg });
    }),
  );

  r.post(
    '/:id/messages/:messageId/ack',
    handle((req, res) => {
      service.ackMessage(req.params.id, bearerToken(req), req.params.messageId);
      res.json({ ok: true });
    }),
  );

  r.post(
    '/:id/annotations',
    handle((req, res) => {
      const annotation = service.createAnnotation(req.params.id, bearerToken(req), req.body ?? {});
      res.status(201).json({ annotation });
    }),
  );

  r.post(
    '/:id/observations',
    handle((req, res) => {
      const observation = service.createObservation(req.params.id, bearerToken(req), req.body ?? {});
      res.status(201).json({ observation });
    }),
  );

  return r;
}
