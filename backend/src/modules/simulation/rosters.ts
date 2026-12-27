export interface TeamRoster {
  battingOrder: string[];
  bowlers: string[];
}

export const TEAM_ROSTERS: Record<string, TeamRoster> = {
  india: {
    battingOrder: [
      'R. Sharma',
      'Y. Jaiswal',
      'V. Kohli',
      'S. Yadav',
      'R. Pant',
      'H. Pandya',
      'R. Jadeja',
      'A. Patel',
      'J. Bumrah',
      'A. Singh',
      'K. Yadav',
    ],
    bowlers: ['J. Bumrah', 'A. Singh', 'H. Pandya', 'K. Yadav', 'A. Patel', 'R. Jadeja'],
  },
  australia: {
    battingOrder: [
      'T. Head',
      'M. Marsh',
      'S. Smith',
      'G. Maxwell',
      'J. Inglis',
      'M. Stoinis',
      'T. David',
      'P. Cummins',
      'M. Starc',
      'A. Zampa',
      'J. Hazlewood',
    ],
    bowlers: ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell', 'M. Stoinis'],
  },
};

export function getRosterForTeam(teamName: string): TeamRoster {
  const key = teamName.trim().toLowerCase();
  if (TEAM_ROSTERS[key]) return TEAM_ROSTERS[key];
  const prefix = teamName.trim().slice(0, 3).toUpperCase() || 'TM';
  const battingOrder = Array.from({ length: 11 }, (_, i) => `${prefix} Batter ${i + 1}`);
  const bowlers = Array.from({ length: 5 }, (_, i) => `${prefix} Bowler ${i + 1}`);
  return { battingOrder, bowlers };
}

export interface PersistedBallRow {
  seq: number;
  innings: number;
  overNumber: number;
  ballInOver: number;
  batterId: string;
  bowlerId: string;
  batsmanRuns: number;
  extras: number;
  extraType: string | null;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  dismissalType: string | null;
}

export interface BatterScoreRow {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  sr: string;
  dismissal: string;
  dismissedBy: string | null;
  isOut: boolean;
  onStrike: boolean;
}

export interface BowlerScoreRow {
  name: string;
  overs: string;
  legalBalls: number;
  maidens: number;
  runs: number;
  wickets: number;
  economy: string;
  dots: number;
  wides: number;
  noBalls: number;
  isCurrent: boolean;
}

export interface InningsScorecard {
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: string;
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  currentStriker: string | null;
  currentNonStriker: string | null;
  currentBowler: string | null;
  batters: BatterScoreRow[];
  yetToBat: string[];
  bowlers: BowlerScoreRow[];
  fallOfWickets: Array<{
    wicket: number;
    runs: number;
    over: string;
    batter: string;
    dismissal: string;
  }>;
}

const BOWLER_WICKET_TYPES = new Set([
  'bowled',
  'caught',
  'caught_and_bowled',
  'lbw',
  'stumped',
  'hit_wicket',
]);

function formatOvers(legalBalls: number): string {
  if (legalBalls <= 0) return '0.0';
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function formatDismissal(type: string | null, bowler: string | null): string {
  if (!type) return 'out';
  switch (type) {
    case 'bowled':
      return bowler ? `b ${bowler}` : 'bowled';
    case 'lbw':
      return bowler ? `lbw b ${bowler}` : 'lbw';
    case 'caught':
      return bowler ? `c fielder b ${bowler}` : 'caught';
    case 'caught_and_bowled':
      return bowler ? `c & b ${bowler}` : 'caught & bowled';
    case 'stumped':
      return bowler ? `st keeper b ${bowler}` : 'stumped';
    case 'hit_wicket':
      return bowler ? `hit wkt b ${bowler}` : 'hit wicket';
    case 'run_out':
      return 'run out';
    default:
      return type.replace(/_/g, ' ');
  }
}

export function getNextStrikerAndBowler(
  inningsBalls: PersistedBallRow[],
  battingTeam: string,
  bowlingTeam: string,
): { striker: string; nonStriker: string; bowler: string } {
  const batRoster = getRosterForTeam(battingTeam).battingOrder;
  const bowlRoster = getRosterForTeam(bowlingTeam).bowlers;

  let striker = batRoster[0];
  let nonStriker = batRoster[1];
  let nextIdx = 2;
  let legalCount = 0;

  for (const b of inningsBalls) {
    const isLegal = b.extraType !== 'wide' && b.extraType !== 'no-ball';
    if (isLegal) legalCount += 1;

    if (b.isWicket && b.dismissalType !== 'retired_hurt') {
      striker = batRoster[nextIdx] ?? `Batter ${nextIdx + 1}`;
      nextIdx += 1;
    }

    const runningRuns =
      b.extraType === 'wide'
        ? Math.max(0, b.extras - 1)
        : b.batsmanRuns + (b.extraType === 'bye' || b.extraType === 'leg-bye' ? b.extras : 0);
    if (runningRuns % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    if (isLegal && legalCount % 6 === 0) {
      [striker, nonStriker] = [nonStriker, striker];
    }
  }

  const completedOvers = Math.floor(legalCount / 6);
  const bowler = bowlRoster[completedOvers % bowlRoster.length];
  return { striker, nonStriker, bowler };
}

export function buildScorecardFromBalls(
  inningsBalls: PersistedBallRow[],
  inningsNumber: number,
  battingTeam: string,
  bowlingTeam: string,
  isCurrentInnings: boolean,
): InningsScorecard {
  const batRoster = getRosterForTeam(battingTeam).battingOrder;
  const bowlRoster = getRosterForTeam(bowlingTeam).bowlers;

  const battersMap = new Map<string, BatterScoreRow>();
  const ensureBatter = (name: string): BatterScoreRow => {
    let row = battersMap.get(name);
    if (!row) {
      row = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        sr: '0.0',
        dismissal: 'not out',
        dismissedBy: null,
        isOut: false,
        onStrike: false,
      };
      battersMap.set(name, row);
    }
    return row;
  };

  const bowlersMap = new Map<string, BowlerScoreRow>();
  const ensureBowler = (name: string): BowlerScoreRow => {
    let row = bowlersMap.get(name);
    if (!row) {
      row = {
        name,
        overs: '0.0',
        legalBalls: 0,
        maidens: 0,
        runs: 0,
        wickets: 0,
        economy: '0.00',
        dots: 0,
        wides: 0,
        noBalls: 0,
        isCurrent: false,
      };
      bowlersMap.set(name, row);
    }
    return row;
  };

  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  let wides = 0;
  let noBalls = 0;
  let byes = 0;
  let legByes = 0;
  let currentOverBowlerRuns = 0;
  const fallOfWickets: InningsScorecard['fallOfWickets'] = [];

  for (const b of inningsBalls) {
    const isLegal = b.extraType !== 'wide' && b.extraType !== 'no-ball';
    const batterName = b.batterId || batRoster[0];
    const bowlerName = b.bowlerId || bowlRoster[0];
    const batter = ensureBatter(batterName);
    const bowler = ensureBowler(bowlerName);

    totalRuns += b.totalRuns;
    if (b.extraType === 'wide') {
      wides += b.extras;
      bowler.wides += 1;
    } else if (b.extraType === 'no-ball') {
      noBalls += b.extras;
      bowler.noBalls += 1;
    } else if (b.extraType === 'bye') {
      byes += b.extras;
    } else if (b.extraType === 'leg-bye') {
      legByes += b.extras;
    }

    if (b.extraType !== 'wide') {
      batter.balls += 1;
    }
    batter.runs += b.batsmanRuns;
    if (b.batsmanRuns === 4) batter.fours += 1;
    if (b.batsmanRuns === 6) batter.sixes += 1;
    batter.sr = batter.balls > 0 ? ((batter.runs * 100) / batter.balls).toFixed(1) : '0.0';

    const bowlerCharged =
      b.extraType === 'bye' || b.extraType === 'leg-bye' ? b.batsmanRuns : b.totalRuns;
    bowler.runs += bowlerCharged;
    currentOverBowlerRuns += bowlerCharged;

    if (isLegal) {
      legalBalls += 1;
      bowler.legalBalls += 1;
      if (bowlerCharged === 0 && !b.isWicket) bowler.dots += 1;
      if (legalBalls % 6 === 0) {
        if (currentOverBowlerRuns === 0) bowler.maidens += 1;
        currentOverBowlerRuns = 0;
      }
    }

    if (b.isWicket && b.dismissalType !== 'retired_hurt') {
      wickets += 1;
      batter.isOut = true;
      batter.dismissedBy = BOWLER_WICKET_TYPES.has(b.dismissalType || '') ? bowlerName : null;
      batter.dismissal = formatDismissal(b.dismissalType, bowlerName);
      if (BOWLER_WICKET_TYPES.has(b.dismissalType || '')) {
        bowler.wickets += 1;
      }
      fallOfWickets.push({
        wicket: wickets,
        runs: totalRuns,
        over: formatOvers(legalBalls),
        batter: batterName,
        dismissal: batter.dismissal,
      });
    }

    bowler.overs = formatOvers(bowler.legalBalls);
    bowler.economy =
      bowler.legalBalls > 0 ? ((bowler.runs * 6) / bowler.legalBalls).toFixed(2) : '0.00';
  }

  const next = getNextStrikerAndBowler(inningsBalls, battingTeam, bowlingTeam);
  if (isCurrentInnings && wickets < 10) {
    ensureBatter(next.striker).onStrike = true;
    ensureBatter(next.nonStriker);
    ensureBowler(next.bowler).isCurrent = true;
  }

  const batters = Array.from(battersMap.values());
  const yetToBat = batRoster.filter((name) => !battersMap.has(name));
  const bowlers = Array.from(bowlersMap.values());

  return {
    inningsNumber,
    battingTeam,
    bowlingTeam,
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: legalBalls > 0 ? ((totalRuns * 6) / legalBalls).toFixed(2) : '0.00',
    extras: {
      total: wides + noBalls + byes + legByes,
      wides,
      noBalls,
      byes,
      legByes,
    },
    currentStriker: isCurrentInnings && wickets < 10 ? next.striker : null,
    currentNonStriker: isCurrentInnings && wickets < 10 ? next.nonStriker : null,
    currentBowler: isCurrentInnings && wickets < 10 ? next.bowler : null,
    batters,
    yetToBat,
    bowlers,
    fallOfWickets,
  };
}
