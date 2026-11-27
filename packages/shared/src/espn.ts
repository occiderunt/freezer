const SITE = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";
const UA = "freezer-fantasy/0.1 (+https://github.com/occiderunt/freezer)";

export interface EspnTeamRef {
  id: string;
  abbreviation: string;
  displayName: string;
  name: string;
  color?: string;
  logo?: string | null;
}

export interface EspnCompetitor {
  homeAway: "home" | "away";
  score?: string;
  winner?: boolean;
  team: EspnTeamRef;
}

export interface EspnStatus {
  clock: number;
  displayClock: string;
  period: number;
  type: {
    id: string;
    name: string;
    state: "pre" | "in" | "post";
    completed: boolean;
    description: string;
    detail: string;
    shortDetail: string;
  };
}

export interface EspnEvent {
  id: string;
  uid: string;
  date: string;
  name: string;
  shortName: string;
  status: EspnStatus;
  competitions: Array<{
    id: string;
    competitors: EspnCompetitor[];
    status: EspnStatus;
  }>;
}

export interface EspnAthleteStat {
  athlete: {
    id: string;
    displayName: string;
    shortName?: string;
    position?: { abbreviation?: string; name?: string };
    headshot?: { href?: string };
    jersey?: string;
  };
  active?: boolean;
  starter?: boolean;
  didNotPlay?: boolean;
  stats: string[];
}

export interface EspnBoxscoreTeam {
  team: EspnTeamRef;
  statistics: Array<{
    names: string[];
    keys: string[];
    labels: string[];
    descriptions: string[];
    athletes: EspnAthleteStat[];
  }>;
}

export interface EspnSummary {
  header?: { competitions?: Array<{ id: string; competitors?: EspnCompetitor[] }> };
  boxscore?: { players?: EspnBoxscoreTeam[] };
}

export interface EspnRosterAthlete {
  id: string;
  fullName: string;
  displayName: string;
  position?: { abbreviation?: string; displayName?: string };
  headshot?: { href?: string };
  injured?: boolean;
  injuries?: Array<{ status?: string }>;
  status?: { name?: string };
}

async function getJson<T>(url: string, timeoutMs = 12000): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { "user-agent": UA, accept: "application/json" },
      });
      if (!res.ok) throw new Error(`ESPN ${res.status} on ${url}`);
      return (await res.json()) as T;
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

const SLATE_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** ESPN date params follow the US Eastern slate date. */
export function slateDate(date: Date): string {
  return SLATE_FORMAT.format(date).replace(/-/g, "");
}

export async function fetchScoreboard(date?: Date): Promise<EspnEvent[]> {
  const url = date ? `${SITE}/scoreboard?dates=${slateDate(date)}` : `${SITE}/scoreboard`;
  const data = await getJson<{ events?: EspnEvent[] }>(url);
  return data.events ?? [];
}

export async function fetchSummary(eventId: string): Promise<EspnSummary> {
  return getJson<EspnSummary>(`${SITE}/summary?event=${encodeURIComponent(eventId)}`);
}

export async function fetchTeams(): Promise<EspnTeamRef[]> {
  const data = await getJson<{
    sports?: Array<{ leagues?: Array<{ teams?: Array<{ team: EspnTeamRef & { logos?: Array<{ href: string }> } }> }> }>;
  }>(`${SITE}/teams`);
  const teams = data.sports?.[0]?.leagues?.[0]?.teams ?? [];
  return teams.map(({ team }) => ({
    ...team,
    logo: team.logos?.[0]?.href ?? null,
  }));
}

export async function fetchRoster(teamId: string): Promise<EspnRosterAthlete[]> {
  const data = await getJson<{ athletes?: EspnRosterAthlete[] }>(`${SITE}/teams/${teamId}/roster`);
  return data.athletes ?? [];
}

export function eventState(event: EspnEvent): "pre" | "in" | "post" {
  return event.competitions?.[0]?.status?.type?.state ?? event.status?.type?.state ?? "pre";
}

export function eventIsLive(event: EspnEvent): boolean {
  return eventState(event) === "in";
}

export function eventIsFinished(event: EspnEvent): boolean {
  const status = event.competitions?.[0]?.status ?? event.status;
  return Boolean(status?.type?.completed) || status?.type?.state === "post";
}
