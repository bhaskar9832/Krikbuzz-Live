import type { Request, Response } from 'express';
import { z } from 'zod';
import { getBallsSince, getMatchById, listMatches } from './matches.service.js';

const sinceQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
});

export async function listMatchesHandler(_req: Request, res: Response) {
  const matches = await listMatches();
  res.status(200).json({ matches });
}

export async function getMatchHandler(req: Request, res: Response) {
  const match = await getMatchById(String(req.params.id));
  if (!match) {
    res.status(404).json({ error: 'Match not found' });
    return;
  }
  res.status(200).json({ match });
}

export async function getMatchBallsHandler(req: Request, res: Response) {
  const parsed = sinceQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid since query parameter' });
    return;
  }

  const balls = await getBallsSince(String(req.params.id), parsed.data.since);
  res.status(200).json({ balls });
}
