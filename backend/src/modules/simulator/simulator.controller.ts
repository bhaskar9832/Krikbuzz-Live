import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  getSimulatorStatus,
  simulateNextBall,
  startSimulator,
  stopSimulator,
} from './simulator.service.js';

const simulateBodySchema = z.object({
  action: z.enum(['start', 'stop', 'step', 'status']).default('start'),
});

export async function simulateHandler(req: Request, res: Response) {
  const matchId = String(req.params.id);
  const parsed = simulateBodySchema.safeParse(req.body ?? {});

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid action. Use start, stop, step, or status.' });
    return;
  }

  const { action } = parsed.data;

  if (action === 'start') {
    res.status(200).json(startSimulator(matchId));
    return;
  }

  if (action === 'stop') {
    res.status(200).json(stopSimulator(matchId));
    return;
  }

  if (action === 'status') {
    res.status(200).json(getSimulatorStatus(matchId));
    return;
  }

  const result = await simulateNextBall(matchId);
  res.status(200).json({ simulated: Boolean(result), result });
}
