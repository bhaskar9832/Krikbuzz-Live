import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  createPrediction,
  getUserPredictions,
  PredictionError,
} from './predictions.service.js';

const createPredictionSchema = z.object({
  innings: z.coerce.number().int().min(1).max(2),
  over: z.coerce.number().int().min(0),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

export async function createPredictionHandler(req: Request, res: Response) {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const parsed = createPredictionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors });
    return;
  }

  try {
    const prediction = await createPrediction({
      userId: req.user.userId,
      matchId: String(req.params.id),
      innings: parsed.data.innings,
      over: parsed.data.over,
      bucket: parsed.data.bucket,
    });
    res.status(201).json({ prediction });
  } catch (err) {
    if (err instanceof PredictionError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    throw err;
  }
}

export async function getMyPredictionsHandler(req: Request, res: Response) {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const predictions = await getUserPredictions(req.user.userId, String(req.params.id));
  res.status(200).json({ predictions });
}
