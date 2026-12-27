import { env } from '../config/env.js';

export interface ModerationResult {
  allowed: boolean;
  reason: string | null;
}

const GEMINI_ENDPOINT =
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent`;

const DEV_BLOCKLIST = /\b(fuck|shit|bitch|asshole|bastard|idiot|stupid|scam|slut|whore|rape|kill yourself|kys|moron|retard|loser)\b/i;

// Cooldown after 429/403 so a free-tier quota limit stops hammering Gemini.
const GEMINI_COOLDOWN_MS = 10 * 60 * 1000;
let geminiCooldownUntil = 0;

function isGeminiInCooldown(): boolean {
  return Date.now() < geminiCooldownUntil;
}

function tripGeminiCooldown(status: number) {
  if (status === 429 || status === 403 || status === 401) {
    geminiCooldownUntil = Date.now() + GEMINI_COOLDOWN_MS;
    console.warn(`Gemini cooldown active for ${GEMINI_COOLDOWN_MS / 60000}m after HTTP ${status}`);
  }
}

function fallbackModeration(text: string): ModerationResult {
  if (/(https?:\/\/|www\.)/i.test(text)) {
    return { allowed: false, reason: 'Links are not allowed in chat.' };
  }
  if (/(.)\1{7,}/.test(text)) {
    return { allowed: false, reason: 'Spam messages are not allowed.' };
  }
  if (DEV_BLOCKLIST.test(text)) {
    return { allowed: false, reason: 'Message contains inappropriate language.' };
  }
  return { allowed: true, reason: null };
}

export async function moderateChatMessage(text: string): Promise<ModerationResult> {
  if (
    !env.GEMINI_API_KEY ||
    env.GEMINI_API_KEY === 'your-gemini-api-key-here' ||
    isGeminiInCooldown()
  ) {
    return fallbackModeration(text);
  }

  const prompt = [
    'You are a strict chat moderator for a live cricket fan chat.',
    'Classify whether the following message is safe or contains abuse, hate speech, harassment, profanity, or spam.',
    'Respond ONLY with valid JSON in this exact format: {"allowed": true, "reason": null} or {"allowed": false, "reason": "short reason"}.',
    `Message: ${JSON.stringify(text)}`,
  ].join('\n');

  try {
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
      const errBody = await response.text().catch(() => '');
      console.error('Gemini moderation error:', response.status, errBody);
      tripGeminiCooldown(response.status);
      return fallbackModeration(text);
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };

    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error('Empty moderation response');
    }

    const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(cleaned) as ModerationResult;
    return {
      allowed: Boolean(parsed.allowed),
      reason: parsed.reason ?? null,
    };
  } catch (err) {
    console.warn('Using fallback moderation:', err instanceof Error ? err.message : err);
    return fallbackModeration(text);
  }
}

export interface MatchFacts {
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  overs: string;
  currentRunRate: number | string;
  status: string;
  recentBalls: string[];
}

const REFUSAL_MSG =
  "I don't have enough verified match data to answer that question.";

function fallbackMatchAnswer(question: string, facts: MatchFacts): string {
  const q = question.toLowerCase();
  if (/run rate|pace|crr/.test(q)) {
    return `${facts.battingTeam} are scoring at ${facts.currentRunRate} runs per over after ${facts.overs} overs.`;
  }
  if (/over|recap|ball|last/.test(q)) {
    return facts.recentBalls.length
      ? `Recent deliveries: ${facts.recentBalls.join(', ')}.`
      : 'No deliveries have been bowled yet.';
  }
  if (/score|runs|wicket|status|who is batting|who's batting|winning|match/.test(q)) {
    return `${facts.battingTeam} are ${facts.totalRuns}/${facts.wickets} against ${facts.bowlingTeam} (${facts.overs} ov, CRR ${facts.currentRunRate}).`;
  }
  return REFUSAL_MSG;
}

export async function answerMatchQuestion(
  question: string,
  facts: MatchFacts,
): Promise<string> {
  if (
    !env.GEMINI_API_KEY ||
    env.GEMINI_API_KEY === 'your-gemini-api-key-here' ||
    isGeminiInCooldown()
  ) {
    return fallbackMatchAnswer(question, facts);
  }

  const prompt = [
    'You are Krikbuzz Live AI, a concise cricket match assistant.',
    'Answer the user question ONLY using the verified match facts below. Never invent any player names, scores, or statistics.',
    `If the question cannot be answered strictly from the Match Facts below, reply exactly: "${REFUSAL_MSG}"`,
    `Match Facts: ${JSON.stringify(facts)}`,
    `Question: ${question}`,
  ].join('\n');

  try {
    const response = await fetch(
      `${GEMINI_ENDPOINT}?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2 },
        }),
      },
    );

    if (!response.ok) {
      tripGeminiCooldown(response.status);
      throw new Error(`Gemini Q&A error (${response.status})`);
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return text || fallbackMatchAnswer(question, facts);
  } catch {
    return fallbackMatchAnswer(question, facts);
  }
}

export async function generateBallCommentaryWithGemini(input: {
  battingTeam: string;
  bowlingTeam: string;
  innings: number;
  over: number;
  ball: number;
  runs: number;
  isWicket: boolean;
  extraType: string | null;
  totalRuns: number;
  wickets: number;
  fallback: string;
}): Promise<string> {
  if (
    env.GEMINI_COMMENTARY_MODE === 'off' ||
    !env.GEMINI_API_KEY ||
    env.GEMINI_API_KEY === 'your-gemini-api-key-here' ||
    isGeminiInCooldown()
  ) {
    return input.fallback;
  }
  if (
    env.GEMINI_COMMENTARY_MODE === 'highlights' &&
    !input.isWicket &&
    input.runs < 4
  ) {
    return input.fallback;
  }

  const prompt = [
    'You are a live cricket TV commentator. Write ONE punchy, realistic 1-sentence commentary line for this delivery.',
    `Match: ${input.battingTeam} vs ${input.bowlingTeam}, Innings ${input.innings}, Over ${input.over}.${input.ball}, Score ${input.totalRuns}/${input.wickets}.`,
    `Delivery: ${input.isWicket ? 'WICKET!' : input.extraType ? input.extraType : `${input.runs} runs`}.`,
  ].join('\n');

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);
    const response = await fetch(
      `${GEMINI_ENDPOINT}?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.7, maxOutputTokens: 60 },
        }),
      },
    );
    clearTimeout(timeout);

    if (!response.ok) {
      tripGeminiCooldown(response.status);
      return input.fallback;
    }
    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || input.fallback;
  } catch {
    return input.fallback;
  }
}
