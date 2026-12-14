export type Sport = "nba";

export type ScoringRules = Record<string, number>;

export interface StatLine {
  min: number;
  pts: number;
  fgm: number;
  fga: number;
  tpm: number;
  tpa: number;
  ftm: number;
  fta: number;
  reb: number;
  ast: number;
  to: number;
  stl: number;
  blk: number;
  oreb: number;
  dreb: number;
  pf: number;
  plusMinus: number;
}

export interface PlayerDTO {
  id: string;
  name: string;
  teamAbbr: string | null;
  teamId: string | null;
  position: string;
  headshot: string | null;
  injured: boolean;
  active: boolean;
  waiverUntil?: string | null;
}

export interface PlayerSearchRow {
  id: string;
  name: string;
  teamAbbr: string | null;
  teamId: string | null;
  position: string;
  rawPosition: string;
  headshot: string | null;
  injured: boolean;
  active: boolean;
  weekPoints: number;
  gamesPlayed: number;
  ownedByTeamId: string | null;
  ownedByTeamName: string | null;
  isMine: boolean;
  waiverUntil: string | null;
}

export interface PlayerSearchResult {
  players: PlayerSearchRow[];
  total: number;
  offset: number;
  limit: number;
  availableCount: number;
  totalCount: number;
}

export interface RosterPlayerDTO extends PlayerDTO {
  slot: string;
  todayPoints: number;
  weekPoints: number;
  gamePoints: number;
  locked: boolean;
}

export interface LeaderboardRow {
  teamId: string;
  name: string;
  owner: string;
  points: number;
  rank: number;
}

export interface StandingsRow {
  teamId: string;
  name: string;
  owner: string;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
}

export interface MatchupDTO {
  id: string;
  period: number;
  homeTeamId: string;
  awayTeamId: string;
  homeName: string;
  awayName: string;
  homeScore: number;
  awayScore: number;
  status: "UPCOMING" | "LIVE" | "FINAL";
}

export interface TeamSummary {
  id: string;
  name: string;
  owner: string;
  isMe: boolean;
  draftSlot: number | null;
  wins: number;
  losses: number;
  pointsFor: number;
}

export interface LeagueDTO {
  id: string;
  name: string;
  inviteCode: string;
  commissionerId: string;
  teamCount: number;
  scoring: ScoringRules;
  rosterSlots: string[];
  faabBudget: number;
  waiverHours: number;
  tradeVetoHours: number;
  faabRemaining: number;
  draftStatus: "SETUP" | "SCHEDULED" | "LIVE" | "COMPLETE";
  draftStartsAt: string | null;
  currentPick: number;
  myTeamId: string | null;
  isCommissioner: boolean;
  weekPoints: number;
  teams: TeamSummary[];
}

export interface DraftPickDTO {
  pickNumber: number;
  round: number;
  teamId: string;
  teamName: string;
  playerId: string;
  playerName: string;
  playerPosition: string;
  playerTeam: string | null;
  auto: boolean;
}

export interface DraftState {
  leagueId: string;
  status: "SETUP" | "SCHEDULED" | "LIVE" | "COMPLETE";
  teamCount: number;
  rounds: number;
  currentPick: number;
  totalPicks: number;
  onTheClockTeamId: string | null;
  onTheClockTeamName: string | null;
  pickOrder: string[];
  picks: DraftPickDTO[];
  myTeamId: string | null;
}

export interface LeagueUpdate {
  leagueId: string;
  period: number;
  teams: LeaderboardRow[];
  matchups: MatchupDTO[];
  updatedAt: string;
}

export interface GameScore {
  eventId: string;
  name: string;
  shortName: string;
  state: "pre" | "in" | "post";
  detail: string;
  period: number;
  clock: string;
  home: { abbr: string; name: string; score: number; logo: string | null };
  away: { abbr: string; name: string; score: number; logo: string | null };
}

export interface WsEvent {
  room: string;
  type: "league:update" | "draft:update" | "games:update" | "toast";
  payload: unknown;
}

export type ClaimStatus = "PENDING" | "WON" | "LOST" | "CANCELLED";

export type TradeStatus =
  | "PENDING"
  | "ACCEPTED"
  | "REJECTED"
  | "CANCELLED"
  | "VETOED"
  | "EXECUTED"
  | "EXPIRED"
  | "FAILED";

export interface WaiverPlayerDTO {
  id: string;
  name: string;
  teamAbbr: string | null;
  position: string;
  headshot: string | null;
  injured: boolean;
  weekPoints: number;
  gamesPlayed: number;
  waiverUntil: string;
}

export interface WaiverClaimDTO {
  id: string;
  teamId: string;
  teamName: string;
  playerId: string;
  playerName: string;
  playerTeam: string | null;
  playerPosition: string;
  headshot: string | null;
  bid: number;
  dropPlayerId: string | null;
  dropPlayerName: string | null;
  status: ClaimStatus;
  createdAt: string;
  processedAt: string | null;
  mine: boolean;
}

export interface WaiverBoard {
  leagueId: string;
  faabBudget: number;
  faabRemaining: number;
  waiverHours: number;
  myTeamId: string | null;
  onWaivers: WaiverPlayerDTO[];
  myClaims: WaiverClaimDTO[];
  recent: WaiverClaimDTO[];
}

export interface TradeItemDTO {
  playerId: string;
  playerName: string;
  playerPosition: string;
  playerTeam: string | null;
  headshot: string | null;
  fromTeamId: string;
  toTeamId: string;
}

export interface TradeDTO {
  id: string;
  leagueId: string;
  status: TradeStatus;
  message: string | null;
  createdAt: string;
  expiresAt: string;
  executeAt: string | null;
  resolvedAt: string | null;
  proposingTeamId: string;
  proposingTeamName: string;
  receivingTeamId: string;
  receivingTeamName: string;
  items: TradeItemDTO[];
  mine: boolean;
  incoming: boolean;
  canAccept: boolean;
  canCancel: boolean;
  canVeto: boolean;
}
