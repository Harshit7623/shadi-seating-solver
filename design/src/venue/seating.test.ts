import { describe, it, expect } from 'vitest';
import { buildInitialTables, canSeat, seatParty } from './seating';
import { proposeCandidate, CHAOS_CAPS } from './candidate';
describe('Seating controls',()=>{
 it('preserves the reference’s 40 tables and 440 seats',()=>{const t=buildInitialTables();expect(t).toHaveLength(40);expect(t.reduce((s,x)=>s+x.capacity,0)).toBe(440);expect(t.reduce((s,x)=>s+x.seated,0)).toBe(390);});
 it('never overfills a table',()=>{const t=buildInitialTables().find(x=>x.id==='T02')!;expect(canSeat(t,2)).toBe(false);expect(canSeat(t,1)).toBe(true);});
 it('keeps locked tables unchanged',()=>{const t=buildInitialTables();expect(seatParty(t,'T01',{name:'New guest',size:1,tag:'Family',wc:0})).toBe(t);});
 it('adds a whole party and updates its occupancy',()=>{const t=seatParty(buildInitialTables(),'T02',{name:'New guest',size:1,tag:'Family',wc:0});expect(t.find(x=>x.id==='T02')?.seated).toBe(12);expect(t.reduce((s,x)=>s+x.seated,0)).toBe(391);});
 const gupta={name:'Gupta family',size:6,tag:'Late RSVP',wc:0};
 it('cannot seat a party of six without moving anyone',()=>{const c=proposeCandidate(buildInitialTables(),gupta,0);expect(c.feasible).toBe(false);if(!c.feasible)expect(c.minMoves).toBeGreaterThan(0);});
 it('seats a single late guest without moving anyone',()=>{const c=proposeCandidate(buildInitialTables(),{...gupta,size:1},0);expect(c.feasible).toBe(true);if(c.feasible)expect(c.moves).toHaveLength(0);});
 it('never moves more existing guests than the chaos cap',()=>{const base=buildInitialTables();for(const cap of CHAOS_CAPS.slice(1)){const c=proposeCandidate(base,gupta,cap);expect(c.feasible).toBe(true);if(!c.feasible)continue;expect(c.movedGuests).toBeLessThanOrEqual(cap);expect(c.moves.reduce((s,m)=>s+m.party.size,0)).toBe(c.movedGuests);expect(c.tables.reduce((s,t)=>s+t.seated,0)).toBe(396);for(const t of c.tables){expect(t.seated).toBeLessThanOrEqual(t.capacity);expect(t.parties.reduce((s,p)=>s+p.size,0)).toBe(t.seated);}expect(c.tables.find(t=>t.id===c.newTable)?.parties).toContain(gupta);}});
 it('leaves locked tables, wheelchair parties and keep-apart families in place',()=>{const base=buildInitialTables();const c=proposeCandidate(base,gupta,Infinity);expect(c.feasible).toBe(true);if(!c.feasible)return;for(const id of ['T01','T04'])expect(c.tables.find(t=>t.id===id)).toEqual(base.find(t=>t.id===id));for(const m of c.moves){expect(m.party.wc).toBe(0);expect(m.party.tag).not.toMatch(/keep apart/i);}});
});
