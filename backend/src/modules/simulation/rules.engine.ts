import type { FormatConfig } from './formats.config.js';

export type ExtraType = 'wide' | 'no-ball' | 'bye' | 'leg-bye' | null;

export type DismissalType =
  | 'bowled'
  | 'caught'
  | 'caught_and_bowled'
  | 'lbw'
  | 'stumped'
  | 'run_out'
  | 'hit_wicket'
  | 'obstructing_the_field'
  | 'hit_the_ball_twice'
  | 'retired_hurt'
  | 'retired_out'
  | 'timed_out'
  | null;

export type MatchLifecycleStatus =
  | 'SCHEDULED'
  | 'TOSS'
  | 'LIVE'
  | 'INNINGS_BREAK'
  | 'RAIN_DELAY'
  | 'SUSPENDED'
  | 'COMPLETED'
  | 'ABANDONED';

export interface BatterStats {
  playerId: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  dismissalType: DismissalType;
  dismissedBy: string | null;
  fielder: string | null;
  isOut: boolean;
}

export interface BowlerStats {
  playerId: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runsConceded: number;
  wickets: number;
  economy: number;
  dots: number;
  wides: number;
  noBalls: number;
}

export interface FallOfWicket {
  wicketNumber: number;
  runs: number;
  over: string;
  batterId: string;
  dismissalType: DismissalType;
}

export interface ProposedDelivery {
  batsmanRuns: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  dismissalType: DismissalType;
  fielderId?: string | null;
}

export interface InningsState {
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  extrasTotal: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  nextBatterIndex: number;
  freeHitNext: boolean;
  declared: boolean;
  completed: boolean;
  completionReason: 'all_out' | 'overs_completed' | 'target_achieved' | 'declared' | null;
  batters: Record<string, BatterStats>;
  bowlers: Record<string, BowlerStats>;
  fallOfWickets: FallOfWicket[];
  currentOverRuns: number;
}

const BOWLER_CREDITED_DISMISSALS = new Set<DismissalType>([
  'bowled',
  'caught',
  'caught_and_bowled',
  'lbw',
  'stumped',
  'hit_wicket',
]);

export function formatOversForConfig(legalBalls: number, ballsPerOver: number): string {
  if (legalBalls <= 0) return '0.0';
  const completed = Math.floor(legalBalls / ballsPerOver);
  const rem = legalBalls % ballsPerOver;
  return `${completed}.${rem}`;
}

export function calculateEconomy(runsConceded: number, legalBalls: number, ballsPerOver: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runsConceded * ballsPerOver) / legalBalls).toFixed(2));
}

export function calculateStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0) return 0;
  return Number(((runs * 100) / ballsFaced).toFixed(2));
}

export function isBowlerWicket(dismissalType: DismissalType): boolean {
  return BOWLER_CREDITED_DISMISSALS.has(dismissalType);
}

export function isLegalDelivery(extraType: ExtraType): boolean {
  return extraType !== 'wide' && extraType !== 'no-ball';
}

export function applyDelivery(
  state: InningsState,
  proposed: ProposedDelivery,
  config: FormatConfig,
  battingOrder: string[],
  nextBowlerId: string,
): {
  nextState: InningsState;
  isLegal: boolean;
  overNumber: number;
  ballInOver: number;
  totalDeliveryRuns: number;
  isOverComplete: boolean;
  effectiveWicket: boolean;
  effectiveDismissal: DismissalType;
} {
  if (state.completed) {
    throw new Error('Cannot apply delivery to a completed innings');
  }

  const legal = isLegalDelivery(proposed.extraType);
  const overNumber = Math.floor(state.legalBalls / config.ballsPerOver);
  const ballInOver = legal
    ? (state.legalBalls % config.ballsPerOver) + 1
    : state.legalBalls % config.ballsPerOver;

  // Free-hit protection: only run_out, retired_out, timed_out allowed on a free hit
  let effectiveWicket = proposed.isWicket;
  let effectiveDismissal = proposed.dismissalType;
  if (
    state.freeHitNext &&
    effectiveWicket &&
    effectiveDismissal !== 'run_out' &&
    effectiveDismissal !== 'retired_out' &&
    effectiveDismissal !== 'timed_out'
  ) {
    effectiveWicket = false;
    effectiveDismissal = null;
  }

  const totalDeliveryRuns = proposed.batsmanRuns + proposed.extras;
  const nextTotalRuns = state.totalRuns + totalDeliveryRuns;
  const nextExtrasTotal = state.extrasTotal + proposed.extras;
  const nextLegalBalls = legal ? state.legalBalls + 1 : state.legalBalls;
  const nextWickets =
    effectiveWicket && effectiveDismissal !== 'retired_hurt'
      ? Math.min(10, state.wickets + 1)
      : state.wickets;

  // Clone batter & bowler maps
  const batters: Record<string, BatterStats> = { ...state.batters };
  const striker = {
    ...(batters[state.strikerId] ?? {
      playerId: state.strikerId,
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      dismissalType: null,
      dismissedBy: null,
      fielder: null,
      isOut: false,
    }),
  };

  if (proposed.extraType !== 'wide') {
    striker.ballsFaced += 1;
  }
  striker.runs += proposed.batsmanRuns;
  if (proposed.batsmanRuns === 4) striker.fours += 1;
  if (proposed.batsmanRuns === 6) striker.sixes += 1;
  striker.strikeRate = calculateStrikeRate(striker.runs, striker.ballsFaced);

  if (effectiveWicket) {
    striker.isOut = effectiveDismissal !== 'retired_hurt';
    striker.dismissalType = effectiveDismissal;
    striker.dismissedBy = isBowlerWicket(effectiveDismissal) ? state.bowlerId : null;
    striker.fielder = proposed.fielderId ?? null;
  }
  batters[state.strikerId] = striker;

  const bowlers: Record<string, BowlerStats> = { ...state.bowlers };
  const bowler = {
    ...(bowlers[state.bowlerId] ?? {
      playerId: state.bowlerId,
      legalBalls: 0,
      overs: '0.0',
      maidens: 0,
      runsConceded: 0,
      wickets: 0,
      economy: 0,
      dots: 0,
      wides: 0,
      noBalls: 0,
    }),
  };

  if (legal) bowler.legalBalls += 1;
  if (proposed.extraType === 'wide') bowler.wides += 1;
  if (proposed.extraType === 'no-ball') bowler.noBalls += 1;

  // Byes & leg-byes are not charged to bowler
  const bowlerRuns =
    proposed.extraType === 'bye' || proposed.extraType === 'leg-bye'
      ? proposed.batsmanRuns
      : totalDeliveryRuns;
  bowler.runsConceded += bowlerRuns;
  if (legal && bowlerRuns === 0 && !effectiveWicket) bowler.dots += 1;
  if (effectiveWicket && isBowlerWicket(effectiveDismissal)) {
    bowler.wickets += 1;
  }

  const isOverComplete = legal && nextLegalBalls % config.ballsPerOver === 0;
  const nextOverRuns = state.currentOverRuns + bowlerRuns;
  if (isOverComplete && nextOverRuns === 0) {
    bowler.maidens += 1;
  }
  bowler.overs = formatOversForConfig(bowler.legalBalls, config.ballsPerOver);
  bowler.economy = calculateEconomy(bowler.runsConceded, bowler.legalBalls, config.ballsPerOver);
  bowlers[state.bowlerId] = bowler;

  // Fall of wickets
  const fallOfWickets = [...state.fallOfWickets];
  if (effectiveWicket && effectiveDismissal !== 'retired_hurt') {
    fallOfWickets.push({
      wicketNumber: nextWickets,
      runs: nextTotalRuns,
      over: formatOversForConfig(nextLegalBalls, config.ballsPerOver),
      batterId: state.strikerId,
      dismissalType: effectiveDismissal,
    });
  }

  // Strike rotation & next batter
  let strikerId = state.strikerId;
  let nonStrikerId = state.nonStrikerId;
  let nextBatterIndex = state.nextBatterIndex;

  if (effectiveWicket && nextWickets < 10) {
    const incoming = battingOrder[nextBatterIndex] ?? `batter-${nextBatterIndex + 1}`;
    nextBatterIndex += 1;
    strikerId = incoming;
  }

  // Odd runs rotate strike (for batsmanRuns + bye/leg-bye runs)
  const runningRuns =
    proposed.extraType === 'wide' ? Math.max(0, proposed.extras - 1) : proposed.batsmanRuns + (proposed.extraType === 'bye' || proposed.extraType === 'leg-bye' ? proposed.extras : 0);
  if (runningRuns % 2 === 1) {
    [strikerId, nonStrikerId] = [nonStrikerId, strikerId];
  }

  // End-of-over strike rotation
  if (isOverComplete) {
    [strikerId, nonStrikerId] = [nonStrikerId, strikerId];
  }

  // Check innings completion
  const maxLegalBalls =
    config.maxOversPerInnings !== null ? config.maxOversPerInnings * config.ballsPerOver : null;
  let completed = false;
  let completionReason: InningsState['completionReason'] = null;

  if (state.target !== null && nextTotalRuns >= state.target) {
    completed = true;
    completionReason = 'target_achieved';
  } else if (nextWickets >= 10) {
    completed = true;
    completionReason = 'all_out';
  } else if (maxLegalBalls !== null && nextLegalBalls >= maxLegalBalls) {
    completed = true;
    completionReason = 'overs_completed';
  }

  const nextState: InningsState = {
    ...state,
    totalRuns: nextTotalRuns,
    extrasTotal: nextExtrasTotal,
    wickets: nextWickets,
    legalBalls: nextLegalBalls,
    strikerId,
    nonStrikerId,
    bowlerId: isOverComplete ? nextBowlerId : state.bowlerId,
    nextBatterIndex,
    freeHitNext: config.freeHitOnNoBall && proposed.extraType === 'no-ball',
    completed,
    completionReason,
    batters,
    bowlers,
    fallOfWickets,
    currentOverRuns: isOverComplete ? 0 : nextOverRuns,
  };

  return {
    nextState,
    isLegal: legal,
    overNumber,
    ballInOver,
    totalDeliveryRuns,
    isOverComplete,
    effectiveWicket,
    effectiveDismissal,
  };
}

export function computeLimitedOversResult(
  firstInningsTeam: string,
  firstInningsRuns: number,
  secondInningsTeam: string,
  secondInningsRuns: number,
  secondInningsWickets: number,
): { winner: string | null; isTie: boolean; description: string } {
  if (secondInningsRuns > firstInningsRuns) {
    const wicketsRemaining = Math.max(1, 10 - secondInningsWickets);
    return {
      winner: secondInningsTeam,
      isTie: false,
      description: `${secondInningsTeam} won by ${wicketsRemaining} ${wicketsRemaining === 1 ? 'wicket' : 'wickets'}`,
    };
  }
  if (firstInningsRuns > secondInningsRuns) {
    const margin = firstInningsRuns - secondInningsRuns;
    return {
      winner: firstInningsTeam,
      isTie: false,
      description: `${firstInningsTeam} won by ${margin} ${margin === 1 ? 'run' : 'runs'}`,
    };
  }
  return {
    winner: null,
    isTie: true,
    description: 'Match tied',
  };
}
