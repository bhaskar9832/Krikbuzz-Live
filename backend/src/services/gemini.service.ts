import { env } from '../config/env.js';

export interface ModerationResult {
  allowed: boolean;
  reason: string | null;
}

const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';

export async function moderateChatMessage(text: string): Promise<ModerationResult> {
  if (!env.GEMINI_API_KEY || env.GEMINI_API_KEY === 'your-gemini-api-key-here') {
    throw new Error('Moderation provider is not configured');
  }

  const prompt = [
    'You are a strict chat moderator for a live cricket fan chat.',
    'Classify whether the following message is safe or contains abuse, hate speech, harassment, profanity, or spam.',
    'Respond ONLY with valid JSON in this exact format: {"allowed": true, "reason": null} or {"allowed": false, "reason": "short reason"}.',
    `Message: ${JSON.stringify(text)}`,
  ].join('\n');

  const response = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(env.GEMINI_API_KEY)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`Moderation provider error (${response.status})`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };

  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Empty moderation response');
  }

  const parsed = JSON.parse(rawText) as ModerationResult;
  return {
    allowed: Boolean(parsed.allowed),
    reason: parsed.reason ?? null,
  };
}
