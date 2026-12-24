import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { requireAuth, requireRole } from '../../middleware/auth.middleware.js';
import { getChatHandler, postChatHandler } from '../chat/chat.controller.js';
import { getLeaderboardHandler } from '../leaderboard/leaderboard.controller.js';
import {
  createPredictionHandler,
  getMyPredictionsHandler,
} from '../predictions/predictions.controller.js';
import { simulateHandler } from '../simulator/simulator.controller.js';
import {
  getMatchBallsHandler,
  getMatchHandler,
  listMatchesHandler,
} from './matches.controller.js';

export const matchesRouter = Router();

matchesRouter.get('/', listMatchesHandler);
matchesRouter.get('/:id', getMatchHandler);
matchesRouter.get('/:id/balls', getMatchBallsHandler);
matchesRouter.get('/:id/leaderboard', getLeaderboardHandler);
matchesRouter.get('/:id/chat', getChatHandler);
matchesRouter.post('/:id/chat', requireAuth, postChatHandler);
matchesRouter.get('/:id/predictions/me', requireAuth, getMyPredictionsHandler);
matchesRouter.post('/:id/predictions', requireAuth, createPredictionHandler);
matchesRouter.post('/:id/simulate', requireAuth, requireRole(UserRole.admin), simulateHandler);
