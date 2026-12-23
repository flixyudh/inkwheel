import type { GameConfig } from '@inkwheel/config';
import type { League } from '@inkwheel/proto';

export const LEAGUES: League[] = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'master', 'legend'];
/** Season-end reset (GDD league table). */
export const RESET_TO: Record<League, { league: League; division: number }> = {
  bronze: { league: 'bronze', division: 3 },
  silver: { league: 'bronze', division: 1 },
  gold: { league: 'silver', division: 2 },
  platinum: { league: 'gold', division: 3 },
  diamond: { league: 'platinum', division: 3 },
  master: { league: 'diamond', division: 2 },
  legend: { league: 'diamond', division: 1 },
};

export interface LeaguePos {
  league: League;
  division: number;
  lp: number;
}

/** A single number for ordering positions (higher is better). */
export function leagueScore(p: LeaguePos): number {
  const li = LEAGUES.indexOf(p.league === 'legend' ? 'master' : p.league);
  if (li >= 5) return 5 * 300 + p.lp;
  return li * 300 + (3 - p.division) * 100 + p.lp;
}

/**
 * Applies an LP change with promotion, demotion and the floor rules:
 * Bronze never loses LP from placings, and LP never drops below 0 within Bronze III.
 */
export function applyLp(pos: LeaguePos, delta: number, cfg: GameConfig, opts: { protect: number; fromLeave: boolean }): { pos: LeaguePos; promoted: boolean; demoted: boolean } {
  const per = cfg.leagues.lpPerDivision;
  let { league, division, lp } = pos;
  if (league === 'bronze' && delta < 0 && !opts.fromLeave) delta = 0;
  if (league === 'master' || league === 'legend') {
    lp = lp + delta;
    if (lp < 0) {
      if (opts.protect > 0) lp = 0;
      else return { pos: { league: 'diamond', division: 1, lp: per + lp }, promoted: false, demoted: true };
    }
    return { pos: { league, division: 1, lp }, promoted: false, demoted: false };
  }
  lp += delta;
  let promoted = false;
  let demoted = false;
  while (lp >= per) {
    lp -= per;
    if (division > 1) division--;
    else {
      const next: League = LEAGUES[LEAGUES.indexOf(league) + 1]!;
      league = next === 'legend' ? 'master' : next;
      division = league === 'master' ? 1 : 3;
      if (league === 'master') {
        promoted = true;
        break;
      }
    }
    promoted = true;
  }
  while (lp < 0) {
    if (league === 'bronze' && division === 3) {
      lp = 0;
      break;
    }
    if (opts.protect > 0) {
      lp = 0;
      break;
    }
    if (division < 3) {
      division++;
      lp += per;
    } else {
      const prev: League = LEAGUES[LEAGUES.indexOf(league) - 1]!;
      league = prev;
      division = 1;
      lp += per;
    }
    demoted = true;
  }
  return { pos: { league, division, lp }, promoted, demoted };
}

/** LP for a finishing place, with the Ranked leave rule (8th place plus the leave penalty). */
export function lpForResult(cfg: GameConfig, place: number, leftRace: boolean, league: League): number {
  const table = cfg.leagues.lpByPlace;
  if (leftRace) {
    if (league === 'bronze') return -cfg.race.leavePenaltyLp;
    return (table[7] ?? -18) - cfg.race.leavePenaltyLp;
  }
  return table[place - 1] ?? 0;
}
