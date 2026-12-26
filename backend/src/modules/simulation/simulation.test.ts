import test from 'node:test';
import assert from 'node:assert/strict';
import { getFormatConfig } from './formats.config.js';
import { createSeededRng, generateSituationAwareDelivery } from './delivery.generator.js';
import { classifyMatch } from '../../services/cricapi.service.js';
import {
  applyDelivery,
  computeLimitedOversResult,
  type InningsState,
} from './rules.engine.js';

function createInitialInnings(overrides: Partial<InningsState> = {}): InningsState {
  return {
    inningsNumber: 1,
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    totalRuns: 0,
    extrasTotal: 0,
    wickets: 0,
    legalBalls: 0,
    target: null,
    strikerId: 'bat-1',
    nonStrikerId: 'bat-2',
    bowlerId: 'bowl-1',
    nextBatterIndex: 2,
    freeHitNext: false,
    declared: false,
    completed: false,
    completionReason: null,
    batters: {},
    bowlers: {},
    fallOfWickets: [],
    currentOverRuns: 0,
    ...overrides,
  };
}

const battingOrder = [
  'bat-1', 'bat-2', 'bat-3', 'bat-4', 'bat-5',
  'bat-6', 'bat-7', 'bat-8', 'bat-9', 'bat-10', 'bat-11',
];

test('6 legal deliveries complete an over and rotate strike at end of over', () => {
  const config = getFormatConfig('T20I');
  let state = createInitialInnings();

  for (let i = 0; i < 6; i++) {
    const res = applyDelivery(
      state,
      { batsmanRuns: 0, extras: 0, extraType: null, isWicket: false, dismissalType: null },
      config,
      battingOrder,
      'bowl-2',
    );
    state = res.nextState;
    assert.equal(res.isOverComplete, i === 5);
  }

  assert.equal(state.legalBalls, 6);
  assert.equal(state.bowlers['bowl-1']?.maidens, 1);
  assert.equal(state.bowlerId, 'bowl-2');
  // End-of-over strike rotation
  assert.equal(state.strikerId, 'bat-2');
  assert.equal(state.nonStrikerId, 'bat-1');
});

test('wide and no-ball do not count as legal balls; bye counts as legal', () => {
  const config = getFormatConfig('T20I');
  let state = createInitialInnings();

  state = applyDelivery(
    state,
    { batsmanRuns: 0, extras: 1, extraType: 'wide', isWicket: false, dismissalType: null },
    config,
    battingOrder,
    'bowl-2',
  ).nextState;
  assert.equal(state.legalBalls, 0);
  assert.equal(state.totalRuns, 1);

  state = applyDelivery(
    state,
    { batsmanRuns: 0, extras: 1, extraType: 'no-ball', isWicket: false, dismissalType: null },
    config,
    battingOrder,
    'bowl-2',
  ).nextState;
  assert.equal(state.legalBalls, 0);
  assert.equal(state.freeHitNext, true);

  state = applyDelivery(
    state,
    { batsmanRuns: 0, extras: 1, extraType: 'bye', isWicket: false, dismissalType: null },
    config,
    battingOrder,
    'bowl-2',
  ).nextState;
  assert.equal(state.legalBalls, 1);
  assert.equal(state.totalRuns, 3);
});

test('run-out does not credit bowler with a wicket; bowled does', () => {
  const config = getFormatConfig('ODI');
  let state = createInitialInnings();

  state = applyDelivery(
    state,
    { batsmanRuns: 0, extras: 0, extraType: null, isWicket: true, dismissalType: 'run_out' },
    config,
    battingOrder,
    'bowl-2',
  ).nextState;
  assert.equal(state.wickets, 1);
  assert.equal(state.bowlers['bowl-1']?.wickets, 0);

  state = applyDelivery(
    state,
    { batsmanRuns: 0, extras: 0, extraType: null, isWicket: true, dismissalType: 'bowled' },
    config,
    battingOrder,
    'bowl-2',
  ).nextState;
  assert.equal(state.wickets, 2);
  assert.equal(state.bowlers['bowl-1']?.wickets, 1);
});

test('innings ends on all-out (10 wickets) and successful chase', () => {
  const config = getFormatConfig('T10');
  const allOutState = createInitialInnings({ wickets: 9 });
  const allOutRes = applyDelivery(
    allOutState,
    { batsmanRuns: 0, extras: 0, extraType: null, isWicket: true, dismissalType: 'bowled' },
    config,
    battingOrder,
    'bowl-2',
  );
  assert.equal(allOutRes.nextState.completed, true);
  assert.equal(allOutRes.nextState.completionReason, 'all_out');

  const chaseState = createInitialInnings({ inningsNumber: 2, totalRuns: 98, target: 100 });
  const chaseRes = applyDelivery(
    chaseState,
    { batsmanRuns: 4, extras: 0, extraType: null, isWicket: false, dismissalType: null },
    config,
    battingOrder,
    'bowl-2',
  );
  assert.equal(chaseRes.nextState.completed, true);
  assert.equal(chaseRes.nextState.completionReason, 'target_achieved');
});

test('The Hundred uses 5-ball sets and Test format has unlimited overs', () => {
  const hundred = getFormatConfig('THE_HUNDRED');
  assert.equal(hundred.ballsPerOver, 5);
  assert.equal(hundred.maxOversPerInnings, 20);

  const testCfg = getFormatConfig('TEST');
  assert.equal(testCfg.maxOversPerInnings, null);
  assert.equal(testCfg.allowDeclarations, true);
});

test('limited-overs result calculates runs, wickets, and ties', () => {
  assert.equal(
    computeLimitedOversResult('India', 180, 'Australia', 165, 8).description,
    'India won by 15 runs',
  );
  assert.equal(
    computeLimitedOversResult('India', 180, 'Australia', 181, 4).description,
    'Australia won by 6 wickets',
  );
  assert.equal(
    computeLimitedOversResult('India', 180, 'Australia', 180, 7).isTie,
    true,
  );
});

test('situation-aware generator produces realistic wickets in powerplay and death overs', () => {
  const config = getFormatConfig('T20I');
  const rng = createSeededRng(42);
  let deathWickets = 0;
  let ppWickets = 0;
  for (let i = 0; i < 500; i++) {
    if (
      generateSituationAwareDelivery(
        { format: config, overNumber: 18, wickets: 3, totalRuns: 155, target: null, legalBalls: 108 },
        rng,
      ).isWicket
    ) {
      deathWickets++;
    }
    if (
      generateSituationAwareDelivery(
        { format: config, overNumber: 2, wickets: 0, totalRuns: 18, target: null, legalBalls: 12 },
        rng,
      ).isWicket
    ) {
      ppWickets++;
    }
  }
  assert.ok(deathWickets >= 15, `expected death wickets >= 15, got ${deathWickets}`);
  assert.ok(ppWickets >= 10, `expected powerplay wickets >= 10, got ${ppWickets}`);
});

test('classifyMatch marks yesterday T20 as recent even if matchEnded is false', () => {
  const now = new Date('2026-12-27T00:05:00Z').getTime();

  const yesterdayT20 = classifyMatch(
    {
      id: 'mel-stars-1',
      name: 'Melbourne Stars vs Renegades',
      matchType: 't20',
      status: 'In Progress',
      venue: 'MCG',
      date: '2026-12-26',
      dateTimeGMT: '2026-12-26T08:15:00',
      teams: ['Melbourne Stars', 'Melbourne Renegades'],
      score: [{ r: 175, w: 6, o: 20, inning: 'Melbourne Stars Inning 1' }],
      matchStarted: true,
      matchEnded: false,
    },
    now,
  );
  assert.equal(yesterdayT20, 'recent');

  const ongoingToday = classifyMatch(
    {
      id: 'today-t20',
      name: 'India vs Australia',
      matchType: 't20',
      status: 'India opt to bat',
      venue: 'MCG',
      date: '2026-12-26',
      dateTimeGMT: '2026-12-26T22:00:00',
      teams: ['India', 'Australia'],
      matchStarted: true,
      matchEnded: false,
    },
    now,
  );
  assert.equal(ongoingToday, 'live');

  const tomorrowT20 = classifyMatch(
    {
      id: 'tomorrow-t20',
      name: 'England vs South Africa',
      matchType: 't20',
      status: 'Match not started',
      venue: 'Centurion',
      date: '2026-12-28',
      dateTimeGMT: '2026-12-28T10:00:00',
      teams: ['England', 'South Africa'],
      matchStarted: false,
      matchEnded: false,
    },
    now,
  );
  assert.equal(tomorrowT20, 'upcoming');
});
