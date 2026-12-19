export interface Party { name:string; size:number; tag:string; wc:number; }
export interface WeddingTable { id:string; row:number; col:number; x:number; z:number; capacity:number; seated:number; comfort:number; zone:string; accessible:boolean; wheelchairCapacity:number; locked:boolean; wheelchairUsed:number; parties:Party[]; }
    const ROWS = 5;
    const COLS = 8;
    const X_SPACING = 3.05;
    const Z_SPACING = 3.0;
    const AISLE_HALF_GAP = 1.05; // Clear royal runner aisle between col 3 and col 4
    const GRID_Z_START = -3.6;

    // 3 Sculpted Patio Heaters: two flanking upper warm zone + one lower-left
    const HEATER_POSITIONS = [
      {x:-13.8,z:-5.8},
      {x:13.8,z:-5.8},
      {x:-13.8,z:8.6},
    ];
    const ENTRANCE_POS = {x:13.8,z:9.6};

    const ACCESSIBLE_IDS = new Set(['T02', 'T07', 'T12', 'T13', 'T18', 'T21', 'T28', 'T33']);
    const LOCKED_IDS = new Set(['T01', 'T04']);

    const FAMILY_NAMES = [
      'Mehta Family', 'Kapoor Relatives', 'Agarwal Household', 'Joshi Couple',
      'Bansal Family', 'Malhotra Guests', 'Kulkarni Squad', 'Rastogi Family',
      'Khanna Relatives', 'Chopra Household', 'Sinha Family', 'Bhatia Guests',
      'Desai Family', 'Patel Cousins', 'Nair Friends', 'Iyer Family',
      'Bose Relatives', 'Chatterjee Guests', 'Tiwari Family', 'Dubey Household',
      'Mishra Relatives', 'Pandey Family', 'Saxena Guests', 'Srivastava Family',
      'Garg Household', 'Goel Relatives', 'Mittal Family', 'Singhal Guests',
      'Arora Family', 'Sethi Relatives', 'Tandon Household', 'Bajaj Family',
      'Oberoi Guests', 'Sood Family', 'Khosla Relatives', 'Nanda Family',
      'Chawla Guests', 'Gill Family', 'Sandhu Relatives', 'Bedi Household'
    ];

    const COUPLE_NAMES = [
      'Anand & Meera', 'Rohit & Sana', 'Vikram & Tara', 'Kabir & Ira', 'Arjun & Naina', 'Dev & Rhea',
      'Sameer & Pooja', 'Nikhil & Aditi', 'Karan & Simran', 'Rahul & Anjali', 'Varun & Isha', 'Aman & Kavya',
    ];

    export function buildInitialTables(): WeddingTable[] {
      const tables: WeddingTable[] = [];
      let idx = 0;

      // Exact 440 seats: 24 tables of 12 (288) + 12 tables of 10 (120) + 4 tables of 8 (32) = 440
      // Exact 390 initial guests: max 2 open seats per table so K=0 is genuinely infeasible for +6 Gupta Family
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          idx++;
          const id = `T${String(idx).padStart(2, '0')}`;
          const baseX = (c - 3.5) * X_SPACING;
          const x = baseX + (c < 4 ? -AISLE_HALF_GAP : AISLE_HALF_GAP);
          const z = GRID_Z_START + r * Z_SPACING;

          let capacity = 12;
          let seated = 11;
          if (idx <= 24) {
            capacity = 12;
            seated = idx <= 14 ? 11 : 10; // 14*11 + 10*10 = 254
          } else if (idx <= 36) {
            capacity = 10;
            seated = idx <= 32 ? 9 : 8;   // 8*9 + 4*8 = 104
          } else {
            capacity = 8;
            seated = 8;                    // 4*8 = 32 -> Total = 390!
          }

          const pos = {x,z};
          const dHeat = Math.min(...HEATER_POSITIONS.map((h) => Math.hypot(pos.x-h.x,pos.z-h.z)));
          const dDoor = Math.hypot(pos.x-ENTRANCE_POS.x,pos.z-ENTRANCE_POS.z);
          let comfort = Math.round(63 + Math.max(0, 36 - dHeat * 4.2) - Math.max(0, 44 - dDoor * 5.0));
          comfort = Math.max(24, Math.min(98, comfort));

          const zone = comfort >= 76 ? 'Warm' : comfort <= 42 ? 'Draught' : 'Neutral';
          const accessible = ACCESSIBLE_IDS.has(id);
          const wheelchairCapacity = accessible ? 2 : 0;
          const locked = LOCKED_IDS.has(id);

          const parties: Party[] = [];
          if (id === 'T02') {
            parties.push({ name: 'Dadi & Family', size: 6, tag: 'Elderly · Wheelchair', wc: 2 });
            parties.push({ name: 'Bua Ji Household', size: seated - 6, tag: 'Close Family', wc: 0 });
          } else if (id === 'T04') {
            parties.push({ name: 'Verma Uncle & Family', size: 5, tag: 'Keep Apart · Locked', wc: 0 });
            parties.push({ name: 'Groom Colleagues', size: seated - 5, tag: 'General', wc: 0 });
          } else if (id === 'T27') {
            parties.push({ name: 'Sharma Uncle & Family', size: 5, tag: 'Keep Apart', wc: 0 });
            parties.push({ name: 'Lucknow Relatives', size: seated - 5, tag: 'General', wc: 0 });
          } else if (id === 'T18') {
            parties.push({ name: 'Verma Cousins', size: 6, tag: 'Young Squad', wc: 0 });
            parties.push({ name: 'Shah Family', size: seated - 6, tag: 'Accessible', wc: 1 });
          } else if (id === 'T19') {
            parties.push({ name: 'College Friends', size: 6, tag: 'Bride Friends', wc: 0 });
            parties.push({ name: 'Rao Couple & Kids', size: seated - 6, tag: 'General', wc: 0 });
          } else if (id === 'T32') {
            parties.push({ name: 'Nani & Cousins', size: 5, tag: 'Elderly', wc: 0 });
            parties.push({ name: 'Office Team', size: seated - 5, tag: 'General', wc: 0 });
          } else {
            // Two in three tables also host a couple, so a late party can be absorbed by gentle moves.
            const couple = idx % 3 !== 0;
            const rest = couple ? seated - 2 : seated;
            const p1Size = Math.ceil(rest / 2);
            const p2Size = rest - p1Size;
            const n1 = FAMILY_NAMES[(idx * 3) % FAMILY_NAMES.length] ?? "Family";
            const n2 = FAMILY_NAMES[(idx * 3 + 17) % FAMILY_NAMES.length] ?? "Friends";
            parties.push({ name: n1, size: p1Size, tag: accessible ? 'Accessible' : (zone === 'Warm' ? 'Elderly' : 'General'), wc: accessible ? 1 : 0 });
            if (p2Size > 0) {
              parties.push({ name: n2, size: p2Size, tag: 'General', wc: 0 });
            }
            if (couple) parties.push({ name: COUPLE_NAMES[idx % COUPLE_NAMES.length] ?? 'Family friends', size: 2, tag: 'Couple', wc: 0 });
          }

          tables.push({
            id, row: r, col: c, x, z, capacity, seated, comfort, zone,
            accessible, wheelchairCapacity,
            wheelchairUsed: parties.reduce((s, p) => s + (p.wc || 0), 0),
            locked, parties,
          });
        }
      }
      return tables;
    }


export function canSeat(table: WeddingTable, size: number) { return Number.isInteger(size) && size > 0 && !table.locked && table.seated + size <= table.capacity; }
export function seatParty(tables: WeddingTable[], tableId:string, party:Party): WeddingTable[] {
  const table=tables.find(t=>t.id===tableId);
  if (!table || !canSeat(table,party.size)) return tables;
  return tables.map(t=>t.id===tableId ? {...t,seated:t.seated+party.size,parties:[...t.parties,party]} : t);
}
export function makeCsv(tables:WeddingTable[], waiting:Party[]) {
 const safe=(v:string|number)=> '"'+String(v).replace(/^[=+@-]/,"'").replaceAll('"','""')+'"';
 return ['Table,Party,Guests,Tag',...tables.flatMap(t=>t.parties.map(p=>[t.id,p.name,p.size,p.tag].map(safe).join(','))),...waiting.map(p=>['Unassigned',p.name,p.size,p.tag].map(safe).join(','))].join('\r\n');
}
