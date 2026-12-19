import type { Party, WeddingTable } from './seating';

/** Most existing guests a candidate plan may move to other tables. */
export const CHAOS_CAPS = [0, 10, 20, 50, Infinity] as const;

export interface Move { party: Party; from: string; to: string; }
export type Candidate =
  | { feasible: false; cap: number; minMoves: number | null }
  | { feasible: true; cap: number; newTable: string; moves: Move[]; movedGuests: number; tables: WeddingTable[]; comfort: number };

interface Draft { tables: WeddingTable[]; moves: Move[]; cost: number; }

const open = (t: WeddingTable) => t.capacity - t.seated;
const distance = (a: WeddingTable, b: WeddingTable) => Math.hypot(a.x - b.x, a.z - b.z);
const isElderly = (p: Party) => /elderly/i.test(p.tag);
/** Parties bound by a hard rule stay where they are: locked tables, wheelchair seating, keep-apart families. */
const isMovable = (t: WeddingTable, p: Party) => !t.locked && p.wc === 0 && !/keep apart|locked/i.test(p.tag);
/** Elderly guests never move to a colder table. */
const canReceive = (dest: WeddingTable, p: Party, src: WeddingTable) =>
  !dest.locked && open(dest) >= p.size && (!isElderly(p) || dest.comfort >= src.comfort);

function applyMove(tables: WeddingTable[], p: Party, from: string, to: string): WeddingTable[] {
  return tables.map((t) => {
    if (t.id === from) return { ...t, seated: t.seated - p.size, parties: t.parties.filter((x) => x !== p) };
    if (t.id === to) return { ...t, seated: t.seated + p.size, parties: [...t.parties, p] };
    return t;
  });
}

function subsets<T>(items: T[]): T[][] {
  const list = items.slice(0, 10);
  const out: T[][] = [];
  for (let mask = 1; mask < 1 << list.length; mask++) out.push(list.filter((_, i) => mask & (1 << i)));
  return out;
}
const guests = (ps: Party[]) => ps.reduce((s, p) => s + p.size, 0);
const byNearest = (tables: WeddingTable[], src: WeddingTable, exclude: Set<string>) =>
  tables.filter((t) => !exclude.has(t.id) && !t.locked).sort((a, b) => distance(a, src) - distance(b, src));

/** Move a party straight into the nearest table that already has room. */
function placeDirect(d: Draft, p: Party, fromId: string, exclude: Set<string>): Draft | null {
  const src = d.tables.find((t) => t.id === fromId);
  if (!src) return null;
  const dest = byNearest(d.tables, src, exclude).find((t) => canReceive(t, p, src));
  if (!dest) return null;
  return { tables: applyMove(d.tables, p, fromId, dest.id), moves: [...d.moves, { party: p, from: fromId, to: dest.id }], cost: d.cost + p.size };
}

/** Move a party into a table that first sends smaller parties onward to make room. */
function placeWithShed(d: Draft, p: Party, fromId: string, exclude: Set<string>): Draft | null {
  const src = d.tables.find((t) => t.id === fromId);
  if (!src) return null;
  let best: Draft | null = null;
  for (const dest of byNearest(d.tables, src, exclude)) {
    if (isElderly(p) && dest.comfort < src.comfort) continue;
    const need = p.size - open(dest);
    const inner = new Set([...exclude, dest.id]);
    for (const shed of subsets(dest.parties.filter((x) => isMovable(dest, x)))) {
      if (guests(shed) < need) continue;
      let draft: Draft | null = d;
      for (const s of shed) { draft = draft && placeDirect(draft, s, dest.id, inner); }
      if (!draft) continue;
      const done: Draft = { tables: applyMove(draft.tables, p, fromId, dest.id), moves: [...draft.moves, { party: p, from: fromId, to: dest.id }], cost: draft.cost + p.size };
      if (!best || done.cost < best.cost) best = done;
    }
  }
  return best;
}

/** The gentlest way to seat the whole party together at one given table. */
function planForTable(tables: WeddingTable[], party: Party, target: WeddingTable): Draft | null {
  if (target.locked || party.size > target.capacity) return null;
  const need = party.size - open(target);
  const start: Draft = { tables, moves: [], cost: 0 };
  if (need <= 0) return start;
  let best: Draft | null = null;
  const exclude = new Set([target.id]);
  for (const leaving of subsets(target.parties.filter((p) => isMovable(target, p)))) {
    if (guests(leaving) < need) continue;
    let draft: Draft | null = start;
    for (const p of [...leaving].sort((a, b) => b.size - a.size)) {
      if (!draft) break;
      draft = placeDirect(draft, p, target.id, exclude) ?? placeWithShed(draft, p, target.id, exclude);
    }
    if (draft && (!best || draft.cost < best.cost || (draft.cost === best.cost && draft.moves.length < best.moves.length))) best = draft;
  }
  return best;
}

/**
 * Example in-browser solver. Seats a late party together at the warmest table it can reach
 * while moving at most `cap` existing guests; ties go to the plan that moves fewer guests.
 * A remote solver can replace this function as long as it returns the same shape.
 */
export function proposeCandidate(tables: WeddingTable[], party: Party, cap: number): Candidate {
  const options = tables
    .map((target) => ({ target, draft: planForTable(tables, party, target) }))
    .filter((o): o is { target: WeddingTable; draft: Draft } => o.draft !== null);
  const within = options
    .filter((o) => o.draft.cost <= cap)
    .sort((a, b) => b.target.comfort - a.target.comfort || a.draft.cost - b.draft.cost || a.target.id.localeCompare(b.target.id));
  const pick = within[0];
  if (!pick) return { feasible: false, cap, minMoves: options.length ? Math.min(...options.map((o) => o.draft.cost)) : null };
  const next = pick.draft.tables.map((t) => (t.id === pick.target.id ? { ...t, seated: t.seated + party.size, parties: [...t.parties, party] } : t));
  const seated = next.reduce((s, t) => s + t.seated, 0);
  return {
    feasible: true, cap, newTable: pick.target.id, moves: pick.draft.moves, movedGuests: pick.draft.cost, tables: next,
    comfort: Math.round((next.reduce((s, t) => s + t.comfort * t.seated, 0) / seated) * 10) / 10,
  };
}
