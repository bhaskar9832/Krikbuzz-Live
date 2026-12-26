import type { FormatConfig } from './formats.config.js';
import type { DismissalType, ProposedDelivery } from './rules.engine.js';

export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export interface SimulationContext {
  format: FormatConfig;
  overNumber: number; // 0-indexed
  wickets: number;
  totalRuns: number;
  target: number | null;
  legalBalls: number;
}

function getPhase(ctx: SimulationContext): 'powerplay' | 'middle' | 'death' {
  const currentOver1 = ctx.overNumber + 1;
  const inPowerplay = ctx.format.powerplays.some(
    (p) => currentOver1 >= p.startOver && currentOver1 <= p.endOver && p.maxFieldersOutside <= 2,
  );
  if (inPowerplay) return 'powerplay';
  if (
    ctx.format.maxOversPerInnings !== null &&
    currentOver1 >= Math.max(1, ctx.format.maxOversPerInnings - 4)
  ) {
    return 'death';
  }
  return 'middle';
}

export function generateSituationAwareDelivery(
  ctx: SimulationContext,
  rng: () => number = Math.random,
): ProposedDelivery {
  const phase = getPhase(ctx);
  let boundaryBoost = 0;
  let wicketBoost = 0;

  if (phase === 'powerplay') {
    boundaryBoost = 0.04;
  } else if (phase === 'death') {
    boundaryBoost = 0.08;
    wicketBoost = 0.03;
  }

  // Chase pressure adjustment
  if (ctx.target !== null && ctx.format.maxOversPerInnings !== null) {
    const ballsLeft = Math.max(
      1,
      ctx.format.maxOversPerInnings * ctx.format.ballsPerOver - ctx.legalBalls,
    );
    const runsNeeded = Math.max(0, ctx.target - ctx.totalRuns);
    const rrr = (runsNeeded * ctx.format.ballsPerOver) / ballsLeft;
    if (rrr > 10) {
      boundaryBoost += 0.05;
      wicketBoost += 0.02;
    } else if (rrr < 6) {
      boundaryBoost -= 0.03;
      wicketBoost -= 0.01;
    }
  }

  // Preserve wickets when 7+ down
  if (ctx.wickets >= 7) {
    boundaryBoost -= 0.04;
    wicketBoost += 0.01;
  }

  // Relative weights (normalized below so wickets can never be squeezed to 0%).
  const dotWeight = Math.max(0.14, 0.28 - boundaryBoost * 0.6);
  const singleWeight = 0.30;
  const doubleWeight = 0.10;
  const tripleWeight = 0.015;
  const fourWeight = Math.max(0.06, 0.12 + boundaryBoost * 0.7);
  const sixWeight = Math.max(0.03, 0.055 + boundaryBoost * 0.45);
  const wideWeight = 0.035;
  const noBallWeight = 0.015;
  const byeWeight = 0.015;
  const wicketWeight = Math.max(0.035, 0.05 + wicketBoost);

  const totalWeight =
    dotWeight +
    singleWeight +
    doubleWeight +
    tripleWeight +
    fourWeight +
    sixWeight +
    wideWeight +
    noBallWeight +
    byeWeight +
    wicketWeight;

  const roll = rng() * totalWeight;
  let cursor = dotWeight;
  if (roll < cursor) {
    return { batsmanRuns: 0, extras: 0, extraType: null, isWicket: false, dismissalType: null };
  }
  cursor += singleWeight;
  if (roll < cursor) {
    return { batsmanRuns: 1, extras: 0, extraType: null, isWicket: false, dismissalType: null };
  }
  cursor += doubleWeight;
  if (roll < cursor) {
    return { batsmanRuns: 2, extras: 0, extraType: null, isWicket: false, dismissalType: null };
  }
  cursor += tripleWeight;
  if (roll < cursor) {
    return { batsmanRuns: 3, extras: 0, extraType: null, isWicket: false, dismissalType: null };
  }
  cursor += fourWeight;
  if (roll < cursor) {
    return { batsmanRuns: 4, extras: 0, extraType: null, isWicket: false, dismissalType: null };
  }
  cursor += sixWeight;
  if (roll < cursor) {
    return { batsmanRuns: 6, extras: 0, extraType: null, isWicket: false, dismissalType: null };
  }
  cursor += wideWeight;
  if (roll < cursor) {
    return { batsmanRuns: 0, extras: 1, extraType: 'wide', isWicket: false, dismissalType: null };
  }
  cursor += noBallWeight;
  if (roll < cursor) {
    return { batsmanRuns: 0, extras: 1, extraType: 'no-ball', isWicket: false, dismissalType: null };
  }
  cursor += byeWeight;
  if (roll < cursor) {
    return { batsmanRuns: 0, extras: 1, extraType: 'leg-bye', isWicket: false, dismissalType: null };
  }
  const dismissals: DismissalType[] = ['caught', 'bowled', 'lbw', 'run_out', 'stumped'];
  const dismissalType = dismissals[Math.floor(rng() * dismissals.length)] ?? 'caught';
  return {
    batsmanRuns: 0,
    extras: 0,
    extraType: null,
    isWicket: true,
    dismissalType,
  };
}

export function buildDeliveryCommentary(
  delivery: ProposedDelivery,
  batterName: string,
  bowlerName: string,
): string {
  if (delivery.isWicket) {
    switch (delivery.dismissalType) {
      case 'bowled':
        return `Clean bowled! ${bowlerName} crashes through ${batterName}'s defences!`;
      case 'lbw':
        return `Huge appeal for LBW and the finger goes up! ${batterName} has to walk.`;
      case 'stumped':
        return `Beat in the flight and stumped! Sharp work behind the stumps.`;
      case 'run_out':
        return `Direct hit! ${batterName} is run out trying to steal a single.`;
      default:
        return `Caught! ${batterName} skies it and the fielder makes no mistake.`;
    }
  }
  if (delivery.extraType === 'wide') return `Wide down the leg side from ${bowlerName}.`;
  if (delivery.extraType === 'no-ball') return `No-ball! ${bowlerName} oversteps—free hit coming up.`;
  if (delivery.extraType === 'leg-bye') return `Off the pads for a leg-bye.`;
  if (delivery.batsmanRuns === 6) return `Pulled away into the stands! SIX by ${batterName}!`;
  if (delivery.batsmanRuns === 4) return `Beautiful cover drive by ${batterName}! FOUR!`;
  if (delivery.batsmanRuns === 2) return `Placed into the gap, ${batterName} pushes back for two.`;
  if (delivery.batsmanRuns === 1) return `A clever single into the leg side by ${batterName}.`;
  return `Good length from ${bowlerName}, ${batterName} defends solidly.`;
}
