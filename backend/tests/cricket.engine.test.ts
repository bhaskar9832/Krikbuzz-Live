import { describe, expect, it } from 'vitest';
import {
  applyDeliveryToMatchState,
  calculateRunRate,
  formatOvers,
  type MatchStateSnapshot,
} from '../src/modules/matches/cricket.engine.js';

describe('cricket.engine', () => {
  it('formats overs strictly from legal balls', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(3)).toBe('0.3');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(9)).toBe('1.3');
  });

  it('calculates run rate and handles zero legal balls safely', () => {
    expect(calculateRunRate(0, 0)).toBe(0);
    expect(calculateRunRate(10, 0)).toBe(0);
    expect(calculateRunRate(36, 24)).toBe(9);
    expect(calculateRunRate(156, 105)).toBe(8.91);
  });

  it('increments legalBalls on legal deliveries, byes, and leg-byes', () => {
    const initial: MatchStateSnapshot = {
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      currentOver: 0,
      currentRunRate: 0,
    };

    const four = applyDeliveryToMatchState(initial, {
      batsmanRuns: 4,
      extras: 0,
      extraType: null,
      isWicket: false,
    });
    expect(four.isLegal).toBe(true);
    expect(four.nextState.legalBalls).toBe(1);
    expect(four.nextState.totalRuns).toBe(4);
    expect(four.ballInOver).toBe(1);

    const bye = applyDeliveryToMatchState(four.nextState, {
      batsmanRuns: 0,
      extras: 1,
      extraType: 'bye',
      isWicket: false,
    });
    expect(bye.isLegal).toBe(true);
    expect(bye.nextState.legalBalls).toBe(2);
    expect(bye.nextState.totalRuns).toBe(5);
  });

  it('does not increment legalBalls on wides or no-balls', () => {
    const initial: MatchStateSnapshot = {
      totalRuns: 10,
      wickets: 1,
      legalBalls: 6,
      currentOver: 1,
      currentRunRate: 10,
    };

    const wide = applyDeliveryToMatchState(initial, {
      batsmanRuns: 0,
      extras: 1,
      extraType: 'wide',
      isWicket: false,
    });
    expect(wide.isLegal).toBe(false);
    expect(wide.nextState.legalBalls).toBe(6);
    expect(wide.nextState.totalRuns).toBe(11);

    const noBall = applyDeliveryToMatchState(wide.nextState, {
      batsmanRuns: 4,
      extras: 1,
      extraType: 'no-ball',
      isWicket: false,
    });
    expect(noBall.isLegal).toBe(false);
    expect(noBall.nextState.legalBalls).toBe(6);
    expect(noBall.nextState.totalRuns).toBe(16);
  });

  it('increments wickets on dismissal', () => {
    const initial: MatchStateSnapshot = {
      totalRuns: 20,
      wickets: 2,
      legalBalls: 12,
      currentOver: 2,
      currentRunRate: 10,
    };

    const wicket = applyDeliveryToMatchState(initial, {
      batsmanRuns: 0,
      extras: 0,
      extraType: null,
      isWicket: true,
    });
    expect(wicket.isLegal).toBe(true);
    expect(wicket.nextState.wickets).toBe(3);
    expect(wicket.nextState.legalBalls).toBe(13);
  });
});
