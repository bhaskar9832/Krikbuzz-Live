import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  ChatError,
  getRecentChatMessages,
  postChatMessage,
} from './chat.service.js';

const chatBodySchema = z.object({
  text: z.string().trim().min(1, 'Message cannot be empty').max(500, 'Message too long'),
});

export async function getChatHandler(req: Request, res: Response) {
  const messages = await getRecentChatMessages(String(req.params.id));
  res.status(200).json({ messages });
}

export async function postChatHandler(req: Request, res: Response) {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const parsed = chatBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten().fieldErrors });
    return;
  }

  try {
    const message = await postChatMessage({
      matchId: String(req.params.id),
      userId: req.user.userId,
      text: parsed.data.text,
    });
    res.status(201).json({ message });
  } catch (err) {
    if (err instanceof ChatError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    throw err;
  }
}
