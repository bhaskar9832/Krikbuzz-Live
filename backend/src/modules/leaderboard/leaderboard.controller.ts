import type { Request, Response } from 'express';
import { getMatchLeaderboard } from './leaderboard.service.js';

export async function getLeaderboardHandler(req: Request, res: Response) {
  const leaderboard = await getMatchLeaderboard(String(req.params.id));
  res.status(200).json({ leaderboard });
}
