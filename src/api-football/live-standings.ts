import type { ApiFootballStanding } from './client.js';

export type TableFixture = {
  id: number; kickoff: string; status: string;
  homeId: number; awayId: number; home: number | null; away: number | null;
};

/** Reconcile a provider table against a verified chronological fixture snapshot.
 * Only apply results if the snapshot exactly explains every team's played record.
 * Unknown or inconsistent data is rejected instead of guessed.
 */
export function projectPremierLeagueTable(rows: ApiFootballStanding[], fixtures: TableFixture[]): { standings: ApiFootballStanding[]; provisional: boolean } | null {
  if (rows.length !== 20 || new Set(rows.map(r => r.teamId)).size !== 20) return null;
  const clubs = new Map(rows.map(r => [r.teamId, { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0 }]));
  const results = fixtures.filter(f => ['FT'].includes(f.status) && f.home !== null && f.away !== null)
    .sort((a,b) => a.kickoff.localeCompare(b.kickoff) || a.id-b.id);
  const valid = (f: TableFixture) => clubs.has(f.homeId) && clubs.has(f.awayId) && f.homeId !== f.awayId && Number.isInteger(f.home) && Number.isInteger(f.away) && f.home! >= 0 && f.away! >= 0;
  const accumulate = (f: TableFixture) => {
    const h=clubs.get(f.homeId)!, a=clubs.get(f.awayId)!;
    h.played++; a.played++; h.goalsFor+=f.home!; h.goalsAgainst+=f.away!; a.goalsFor+=f.away!; a.goalsAgainst+=f.home!;
    if(f.home! > f.away!) {h.won++; a.lost++;} else if(f.home! < f.away!) {h.lost++; a.won++;} else {h.drawn++; a.drawn++;}
  };
  const matches = () => rows.every(r => {const t=clubs.get(r.teamId)!; return r.played===t.played && r.won===t.won && r.drawn===t.drawn && r.lost===t.lost && r.goalsFor===t.goalsFor && r.goalsAgainst===t.goalsAgainst;});
  let cutoff = matches() ? 0 : -1;
  for(let i=0;i<results.length && cutoff<0;i++) {if (!valid(results[i]!)) return null; accumulate(results[i]!); if(matches()) cutoff=i+1;}
  if(cutoff<0) return null;
  const pending = [...results.slice(cutoff), ...fixtures.filter(f => ['1H','HT','2H'].includes(f.status))];
  if (!pending.length) return { standings: rows.map(r => ({...r})), provisional: false };
  if (new Set(pending.map(f=>f.id)).size !== pending.length || pending.some(f=>!valid(f))) return null;
  const projected=new Map(rows.map(r=>[r.teamId,{...r}]));
  for(const f of pending) {
    const h=projected.get(f.homeId)!, a=projected.get(f.awayId)!;
    h.played++; a.played++; h.goalsFor+=f.home!; h.goalsAgainst+=f.away!; a.goalsFor+=f.away!; a.goalsAgainst+=f.home!;
    h.goalDifference=h.goalsFor-h.goalsAgainst; a.goalDifference=a.goalsFor-a.goalsAgainst;
    if(f.home!>f.away!) {h.won++;h.points+=3;a.lost++;} else if(f.home!<f.away!) {a.won++;a.points+=3;h.lost++;} else {h.drawn++;a.drawn++;h.points++;a.points++;}
  }
  return { standings: [...projected.values()].sort((a,b)=>b.points-a.points || b.goalDifference-a.goalDifference || b.goalsFor-a.goalsFor || a.rank-b.rank).map((r,i)=>({...r,rank:i+1})), provisional: true };
}
