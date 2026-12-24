export type ExtraType = 'wide' | 'no-ball' | 'bye' | 'leg-bye' | null;

export interface MatchStateSnapshot {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  currentOver: number;
  currentRunRate: number;
}

export interface DeliveryInput {
  batsmanRuns: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
}

export interface DeliveryOutcome {
  isLegal: boolean;
  totalRuns: number;
  overNumber: number;
  ballInOver: number;
  nextState: MatchStateSnapshot;
}

/**
 * Formats legal balls into cricket overs notation (e.g., 0 -> "0.0", 3 -> "0.3", 6 -> "1.0", 9 -> "1.3").
 */
export function formatOvers(legalBalls: number): string {
  if (legalBalls <= 0) return '0.0';
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/**
 * Calculates current run rate = totalRuns / (legalBalls / 6), safely handling 0 legal balls.
 */
export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  const overs = legalBalls / 6;
  return Number((totalRuns / overs).toFixed(2));
}

/**
 * Applies a single delivery to the current match state following official cricket rules:
 * - Wides and no-balls do not increment legalBalls.
 * - Byes and leg-byes on legal deliveries do increment legalBalls.
 */
export function applyDeliveryToMatchState(
  state: MatchStateSnapshot,
  delivery: DeliveryInput
): DeliveryOutcome {
  const isLegal = delivery.extraType !== 'wide' && delivery.extraType !== 'no-ball';
  const totalRuns = delivery.batsmanRuns + delivery.extras;

  const nextLegalBalls = isLegal ? state.legalBalls + 1 : state.legalBalls;
  const nextTotalRuns = state.totalRuns + totalRuns;
  const nextWickets = delivery.isWicket ? Math.min(10, state.wickets + 1) : state.wickets;

  const overNumber = Math.floor(state.legalBalls / 6);
  const ballInOver = isLegal ? ((state.legalBalls % 6) + 1) : (state.legalBalls % 6);

  const nextCurrentOver = Math.floor(nextLegalBalls / 6);
  const nextRunRate = calculateRunRate(nextTotalRuns, nextLegalBalls);

  return {
    isLegal,
    totalRuns,
    overNumber,
    ballInOver,
    nextState: {
      totalRuns: nextTotalRuns,
      wickets: nextWickets,
      legalBalls: nextLegalBalls,
      currentOver: nextCurrentOver,
      currentRunRate: nextRunRate,
    },
  };
}
