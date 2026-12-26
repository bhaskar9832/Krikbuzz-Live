export type MatchFormat =
  | 'TEST'
  | 'FIRST_CLASS'
  | 'ODI'
  | 'LIST_A'
  | 'T20'
  | 'T20I'
  | 'T10'
  | 'THE_HUNDRED';

export interface PowerplayPhase {
  name: string;
  startOver: number; // 1-indexed
  endOver: number;   // 1-indexed
  maxFieldersOutside: number;
}

export interface FormatConfig {
  format: MatchFormat;
  ballsPerOver: number;
  maxOversPerInnings: number | null; // null = unlimited (Test / First-Class)
  maxInningsPerTeam: number;
  maxOversPerBowler: number | null;
  powerplays: PowerplayPhase[];
  freeHitOnNoBall: boolean;
  allowDeclarations: boolean;
  allowFollowOn: boolean;
  superOverSupported: boolean;
  redBall: boolean;
}

export const FORMAT_CONFIGS: Record<MatchFormat, FormatConfig> = {
  TEST: {
    format: 'TEST',
    ballsPerOver: 6,
    maxOversPerInnings: null,
    maxInningsPerTeam: 2,
    maxOversPerBowler: null,
    powerplays: [],
    freeHitOnNoBall: false,
    allowDeclarations: true,
    allowFollowOn: true,
    superOverSupported: false,
    redBall: true,
  },
  FIRST_CLASS: {
    format: 'FIRST_CLASS',
    ballsPerOver: 6,
    maxOversPerInnings: null,
    maxInningsPerTeam: 2,
    maxOversPerBowler: null,
    powerplays: [],
    freeHitOnNoBall: false,
    allowDeclarations: true,
    allowFollowOn: true,
    superOverSupported: false,
    redBall: true,
  },
  ODI: {
    format: 'ODI',
    ballsPerOver: 6,
    maxOversPerInnings: 50,
    maxInningsPerTeam: 1,
    maxOversPerBowler: 10,
    powerplays: [
      { name: 'Powerplay 1', startOver: 1, endOver: 10, maxFieldersOutside: 2 },
      { name: 'Powerplay 2', startOver: 11, endOver: 40, maxFieldersOutside: 4 },
      { name: 'Powerplay 3', startOver: 41, endOver: 50, maxFieldersOutside: 5 },
    ],
    freeHitOnNoBall: true,
    allowDeclarations: false,
    allowFollowOn: false,
    superOverSupported: true,
    redBall: false,
  },
  LIST_A: {
    format: 'LIST_A',
    ballsPerOver: 6,
    maxOversPerInnings: 50,
    maxInningsPerTeam: 1,
    maxOversPerBowler: 10,
    powerplays: [
      { name: 'Powerplay 1', startOver: 1, endOver: 10, maxFieldersOutside: 2 },
      { name: 'Powerplay 2', startOver: 11, endOver: 40, maxFieldersOutside: 4 },
      { name: 'Powerplay 3', startOver: 41, endOver: 50, maxFieldersOutside: 5 },
    ],
    freeHitOnNoBall: true,
    allowDeclarations: false,
    allowFollowOn: false,
    superOverSupported: false,
    redBall: false,
  },
  T20: {
    format: 'T20',
    ballsPerOver: 6,
    maxOversPerInnings: 20,
    maxInningsPerTeam: 1,
    maxOversPerBowler: 4,
    powerplays: [
      { name: 'Powerplay', startOver: 1, endOver: 6, maxFieldersOutside: 2 },
    ],
    freeHitOnNoBall: true,
    allowDeclarations: false,
    allowFollowOn: false,
    superOverSupported: true,
    redBall: false,
  },
  T20I: {
    format: 'T20I',
    ballsPerOver: 6,
    maxOversPerInnings: 20,
    maxInningsPerTeam: 1,
    maxOversPerBowler: 4,
    powerplays: [
      { name: 'Powerplay', startOver: 1, endOver: 6, maxFieldersOutside: 2 },
    ],
    freeHitOnNoBall: true,
    allowDeclarations: false,
    allowFollowOn: false,
    superOverSupported: true,
    redBall: false,
  },
  T10: {
    format: 'T10',
    ballsPerOver: 6,
    maxOversPerInnings: 10,
    maxInningsPerTeam: 1,
    maxOversPerBowler: 2,
    powerplays: [
      { name: 'Powerplay', startOver: 1, endOver: 2, maxFieldersOutside: 2 },
    ],
    freeHitOnNoBall: true,
    allowDeclarations: false,
    allowFollowOn: false,
    superOverSupported: true,
    redBall: false,
  },
  THE_HUNDRED: {
    format: 'THE_HUNDRED',
    ballsPerOver: 5, // 5-ball sets, 100 legal balls = 20 sets
    maxOversPerInnings: 20,
    maxInningsPerTeam: 1,
    maxOversPerBowler: 4, // 20 legal balls max
    powerplays: [
      { name: 'Powerplay', startOver: 1, endOver: 5, maxFieldersOutside: 2 },
    ],
    freeHitOnNoBall: true,
    allowDeclarations: false,
    allowFollowOn: false,
    superOverSupported: true,
    redBall: false,
  },
};

export function getFormatConfig(format: MatchFormat): FormatConfig {
  return FORMAT_CONFIGS[format];
}
