import { useEffect, useRef, useState } from 'react';
import { Armchair, ArrowDownToLine, ArrowLeft, ArrowRight, Check, CircleHelp, Flame, Flower2, Focus, Grip, Heart, Layers3, LoaderCircle, LockKeyhole, MapPin, Minus, MousePointer2, Plus, RotateCcw, Search, ShieldCheck, SlidersHorizontal, Snowflake, Sparkles, Sun, TriangleAlert, Users, Wind, Accessibility, X } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { buildInitialTables, canSeat, makeCsv, seatParty, type Party } from './seating';
import { CHAOS_CAPS, proposeCandidate, type Candidate } from './candidate';
import type { VenueApi } from './scene';

const TOTAL_SEATS = 440;
const DEFAULT_CAP = 20;
const capName = (cap: number) => (Number.isFinite(cap) ? String(cap) : 'Unlimited');

const rules = [
 {id:'c-keep-apart',icon:Users,title:'Keep families apart',detail:'Verma & Sharma · T04, T27',type:'Hard'},
 {id:'c-dadi',icon:Flame,title:'A warm seat for Dadi',detail:'Warm & accessible · T02',type:'Hard'},
 {id:'c-locked',icon:LockKeyhole,title:'Locked tables',detail:'T01 & T04 stay exactly as they are',type:'Hard'},
 {id:'c-elderly',icon:Heart,title:'Elderly warmth priority',detail:'Prefer tables near the heaters',type:'Soft'},
 {id:'c-wheelchair',icon:Accessibility,title:'Wheelchair access',detail:'8 tables with accessible seating',type:'Hard'},
];

export default function WeddingPlanner() {
 const container=useRef<HTMLDivElement>(null), labels=useRef<HTMLDivElement>(null), api=useRef<VenueApi|null>(null);
 const [tables,setTables]=useState(buildInitialTables), [selected,setSelected]=useState('T02'), [ready,setReady]=useState(false), [error,setError]=useState(false);
 const [view,setView]=useState('glasshouse'), [mood,setMood]=useState('morning'), [halos,setHalos]=useState(true), [labelMode,setLabelMode]=useState('minimal');
 const [rule,setRule]=useState<string|null>(null), [tab,setTab]=useState('constraints'), [query,setQuery]=useState(''), [waiting,setWaiting]=useState<Party[]>([]);
 const [dialog,setDialog]=useState(false), [name,setName]=useState(''), [size,setSize]=useState(1), [notice,setNotice]=useState(''), [help,setHelp]=useState(false);
 // Candidate review: the late party being placed, the chosen chaos cap and the latest proposal.
 const [review,setReview]=useState<Party|null>(null), [cap,setCap]=useState<number>(DEFAULT_CAP), [result,setResult]=useState<Candidate|null>(null);
 const [solving,setSolving]=useState(false), [run,setRun]=useState(0);
 const latest=useRef({tables,review,cap}); latest.current={tables,review,cap};

 useEffect(()=>{let cancelled=false; import('./scene.js').then(({createVenue})=>{if(cancelled||!container.current||!labels.current)return; try {api.current=createVenue(container.current,labels.current,setSelected);setReady(true);}catch(e){console.error(e);setError(true);}});return()=>{cancelled=true;api.current?.dispose();api.current=null;};},[]);
 useEffect(()=>{api.current?.setSelection(selected);},[selected]);
 useEffect(()=>{api.current?.updateTables(tables);},[tables]);
 useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(''),4500);return()=>clearTimeout(timer);},[notice]);
 // Each run keeps the current plan on screen while the next proposal is prepared.
 useEffect(()=>{if(!run)return;setSolving(true);const timer=setTimeout(()=>{const {tables:t,review:p,cap:c}=latest.current;if(p){const next=proposeCandidate(t,p,c);setResult(next);if(next.feasible)setSelected(next.newTable);}setSolving(false);},650);return()=>clearTimeout(timer);},[run]);
 useEffect(()=>{api.current?.setCandidate(review&&result?.feasible?{newTable:result.newTable,moves:result.moves.map(m=>({from:m.from,to:m.to}))}:null);},[review,result]);

 const table=tables.find(t=>t.id===selected)??tables[0]!;
 const seated=tables.reduce((s,t)=>s+t.seated,0), unassigned=waiting.reduce((s,p)=>s+p.size,0);
 const comfort=(tables.reduce((s,t)=>s+t.comfort*t.seated,0)/seated).toFixed(1);
 const changeView=(value:string)=>{setView(value);api.current?.setView(value);};
 const changeRule=(id:string|null)=>{const next=rule===id?null:id;setRule(next);api.current?.setRule(next);};
 const toggleHalos=()=>{setHalos(!halos);api.current?.setHalos(!halos);};
 const exportPlan=()=>{const blob=new Blob([makeCsv(tables,waiting)],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='shaadi-seating-plan.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);setNotice('Your seating plan has been exported.');};
 const startReview=(party:Party)=>{setRule(null);api.current?.setRule(null);setResult(null);setCap(DEFAULT_CAP);setReview(party);setRun(r=>r+1);};
 const closeReview=()=>{setReview(null);setResult(null);api.current?.setFocus(null);};
 const addParty=(e:React.FormEvent)=>{e.preventDefault();if(!name.trim()||!Number.isInteger(size)||size<1||size>12)return;const party:Party={name:name.trim(),size,tag:'Late RSVP',wc:0};setWaiting(p=>[...p,party]);setDialog(false);setName('');setSize(1);startReview(party);};
 const changeCap=(next:number)=>{if(next===cap)return;setCap(next);api.current?.setFocus(null);setRun(r=>r+1);};
 const acceptPlan=()=>{if(!review||!result?.feasible||solving)return;setTables(result.tables);setWaiting(p=>p.filter(x=>x!==review));setSelected(result.newTable);setNotice(`Plan accepted. ${seated+review.size} of ${TOTAL_SEATS} guests are seated.`);closeReview();};
 const discardPlan=()=>{closeReview();setTab('guests');setNotice('Candidate discarded. Your seating plan is unchanged.');};
 const focusTables=(ids:string[])=>{api.current?.setFocus(ids);const first=ids[0];if(first)setSelected(first);};
 const assign=(index:number)=>{const party=waiting[index];if(!party||!canSeat(table,party.size))return;setTables(t=>seatParty(t,selected,party));setWaiting(p=>p.filter((_,i)=>i!==index));setNotice(`${party.name} seated at ${selected}.`);};
 const reset=()=>{closeReview();setTables(buildInitialTables());setWaiting([]);setSelected('T02');setRule(null);api.current?.setRule(null);changeView('glasshouse');setNotice('The example plan has been restored.');};
 const suggestedCap=result&&!result.feasible&&result.minMoves!==null?CHAOS_CAPS.find(c=>c>=(result.minMoves??0)):undefined;
 const proposedHere=review&&result?.feasible&&result.newTable===selected;

 return <div className="planner">
  <header className="topbar">
   <div className="brand"><div className="brand-mark"><Flower2 size={24}/></div><div><strong>shaadi<span>.</span></strong><small>EVERY GUEST. A PERFECT PLACE.</small></div></div>
   <div className="topbar-title"><h1>A place for everyone.</h1><p>A winter wedding · seating workspace</p></div>
   <div className="header-actions"><span className="demo-pill"><span/>Demo workspace</span><button className="button secondary" onClick={exportPlan} aria-label="Export plan"><ArrowDownToLine size={15}/><span className="button-text">Export plan</span></button><button className="button primary" onClick={()=>setDialog(true)}><Plus size={16}/>Add RSVP</button><button className="icon-button" aria-label="Show venue help" onClick={()=>setHelp(true)}><CircleHelp size={19}/></button><div className="avatar">H</div></div>
  </header>
  <div className="workspace">
   <aside className="sidebar">
    {review?<div className="candidate-panel" aria-label="Candidate plan review">
      <div className="candidate-head"><span className="eyebrow">CANDIDATE PLAN</span><span className={'status-pill '+(solving||!result?'busy':result.feasible?'ok':'blocked')}>{solving||!result?'Preparing':result.feasible?'Ready to review':'No room'}</span></div>
      <h2>+{review.size} {review.name}</h2>
      <p className="sidebar-description">A late RSVP. Nothing changes in your plan until you accept.</p>
      <div className="cap-block">
       <div className="cap-label"><b>Chaos cap</b><span>{Number.isFinite(cap)?`Move up to ${cap} guests`:'No limit on moves'}</span></div>
       <div className="cap-pills" role="group" aria-label="Chaos cap">{CHAOS_CAPS.map(c=><button key={capName(c)} aria-pressed={cap===c} className={cap===c?'active':''} onClick={()=>changeCap(c)}>{capName(c)}</button>)}</div>
       <small>The most existing guests who may change tables.</small>
      </div>
      {!result?<div className="candidate-wait"><LoaderCircle size={16} className="spin"/>Looking for the gentlest arrangement…</div>:result.feasible?<div className={'candidate-body'+(solving?' stale':'')}>
       <div className="budget"><div><b>{result.movedGuests}{Number.isFinite(result.cap)?` of ${result.cap}`:''} guests moved</b><span>Avg. comfort {result.comfort}</span></div>{Number.isFinite(result.cap)&&<div className="comfort-track"><span style={{width:`${Math.min(100,result.movedGuests/result.cap*100)}%`}}/></div>}</div>
       <div className="diff-section"><div className="eyebrow">ADDED PARTY</div><button className="diff-row added" onClick={()=>focusTables([result.newTable])}><span className="diff-count">+{review.size}</span><div><b>{review.name}</b><small>Seated together at {result.newTable}</small></div><ArrowRight size={12}/></button></div>
       <div className="diff-section"><div className="eyebrow">MOVED EXISTING FAMILIES · {result.movedGuests} {result.movedGuests===1?'GUEST':'GUESTS'}</div>{result.moves.length===0?<p className="diff-empty">No one has to move. There is room as it is.</p>:result.moves.map((m,i)=><button className="diff-row" key={i} onClick={()=>focusTables([m.to,m.from])}><span className="diff-count">{m.party.size}</span><div><b>{m.party.name}</b><small>{m.from} <ArrowRight size={9}/> {m.to}</small></div><ArrowRight size={12}/></button>)}</div>
      </div>:<div className={'infeasible-card'+(solving?' stale':'')} role="alert"><TriangleAlert size={16}/><b>{result.minMoves===null?'This party cannot sit together':result.cap===0?'No room without moving guests':`A cap of ${capName(result.cap)} is too tight`}</b><p>{result.minMoves===null?`No arrangement seats ${review.size} guests at one table while keeping every rule. Try a smaller party.`:`No table has ${review.size} open seats together. The gentlest arrangement moves ${result.minMoves} existing guests${suggestedCap!==undefined?`, so raise the chaos cap to ${capName(suggestedCap)}`:''}.`}</p></div>}
      <div className="candidate-actions"><button className="button secondary" onClick={discardPlan}><X size={14}/>Discard</button><button className="button primary" onClick={acceptPlan} disabled={solving||!result?.feasible}><Check size={14}/>Accept plan</button></div>
      <p className="candidate-foot">Example solver running in your browser. Locked tables, wheelchair seating and keep-apart families never move.</p>
     </div>:<>
    <div className="sidebar-tabs"><button className={tab==='constraints'?'active':''} onClick={()=>setTab('constraints')}><SlidersHorizontal size={14}/>Rules</button><button className={tab==='guests'?'active':''} onClick={()=>setTab('guests')}><Users size={14}/>Guests{unassigned>0&&<span>{unassigned}</span>}</button></div>
    {tab==='constraints'?<><div className="section-title"><h2>Made to feel right</h2><span>5 rules</span></div><p className="sidebar-description">Thoughtful details for a comfortable celebration. Select a rule to see it in 3D.</p><div className="rule-list">{rules.map(r=><button key={r.id} className={'rule-card '+(rule===r.id?'chosen':'')} onClick={()=>changeRule(r.id)} aria-pressed={rule===r.id}><div className="rule-icon"><r.icon size={18}/></div><div className="rule-content"><b>{r.title}</b><small>{r.detail}</small><span className={'rule-type '+r.type.toLowerCase()}><span/>{r.type} constraint</span></div><Check size={12} className="rule-check"/></button>)}</div><div className="winter-note"><Snowflake size={22}/><h3>Warmth is a love language.</h3><p>Amber pools mark the heaters. Frost-blue arrows mark the draught from the lawn door.</p><button onClick={toggleHalos}>{halos?'Hide':'Show'} thermal zones<ArrowRight size={14}/></button></div></>:<><div className="section-title"><h2>Your guest list</h2><span>{seated+unassigned}</span></div><label className="search-field"><Search size={15}/><input aria-label="Search families or tables" placeholder="Search families or tables" value={query} onChange={e=>setQuery(e.target.value)}/></label>{waiting.length>0&&<div className="waiting-list"><div className="eyebrow">AWAITING A SEAT · {unassigned}</div>{waiting.map((p,i)=><div className="waiting-card" key={i}><b>{p.name}</b><small>{p.size} {p.size===1?'guest':'guests'} · Late RSVP</small><button className="button primary" onClick={()=>startReview(p)}><Sparkles size={12}/>Find a seat</button><button className="button secondary" disabled={!canSeat(table,p.size)} onClick={()=>assign(i)}>Seat at {selected}<ArrowRight size={12}/></button>{!canSeat(table,p.size)&&<small>{table.locked?'This table is locked.':`${selected} does not have ${p.size} open ${p.size===1?'seat':'seats'}.`}</small>}</div>)}</div>}<div className="guest-list">{tables.filter(t=>(t.id+' '+t.parties.map(p=>p.name).join(' ')).toLowerCase().includes(query.toLowerCase())).map(t=><button key={t.id} onClick={()=>setSelected(t.id)} className={selected===t.id?'active':''}><span>{t.id}</span><div><b>{t.parties[0]?.name}</b><small>{t.seated} guests · {t.zone} zone</small></div><ArrowRight size={12}/></button>)}</div></>}
    <div className="sidebar-footer"><ShieldCheck size={16}/><span>Thoughtfully arranged.<small>Example data · session-only changes</small></span></div></>}
   </aside>
   <main className="venue-workspace">
     <div className="venue-toolbar"><div className="venue-title"><Layers3 size={17}/><b>Winter pavilion</b><span className="tiny-pill">LIVE 3D</span><span className="venue-meta"><MapPin size={11}/>Garden terrace · 40 tables · {TOTAL_SEATS} seats</span></div><div className="mood-toggle">{[{id:'morning',icon:Sun,label:'Daylight'},{id:'dusk',icon:Sparkles,label:'Golden dusk'}].map(m=><button key={m.id} className={mood===m.id?'active':''} aria-pressed={mood===m.id} onClick={()=>{setMood(m.id);api.current?.setMood(m.id);}}><m.icon size={13}/>{m.label}</button>)}</div></div>
    <div className="venue-stage">
     <div className="canvas-host" ref={container} data-testid="venue-canvas"/><div className="labels-layer" ref={labels}/>
     {!ready&&!error&&<div className="scene-loading"><Flower2 size={32}/><p>Preparing your winter pavilion…</p></div>}
     {error&&<div className="scene-loading"><p>3D needs WebGL enabled in your browser.</p><button className="button secondary" onClick={()=>window.location.reload()}>Try again</button></div>}
     <div className="view-controls">{[{id:'glasshouse',label:'3D view',icon:Layers3},{id:'top',label:'Top view',icon:Grip},{id:'mandap',label:'Mandap',icon:Flower2}].map(v=><button key={v.id} className={view===v.id?'active':''} aria-pressed={view===v.id} onClick={()=>changeView(v.id)}><v.icon size={14}/>{v.label}</button>)}</div>
     {solving&&<div className="solving-pill" role="status"><LoaderCircle size={14} className="spin"/>Preparing a candidate plan…</div>}
     <div className="zoom-controls"><button aria-label="Zoom in" onClick={()=>api.current?.zoom(.9)}><Plus size={17}/></button><button aria-label="Zoom out" onClick={()=>api.current?.zoom(1.1)}><Minus size={17}/></button><span/><button aria-label="Reset camera" onClick={()=>changeView('glasshouse')}><Focus size={17}/></button></div>
     <div className="scene-hint"><MousePointer2 size={13}/><span>Drag to explore<span className="hint-divider">·</span>Scroll to zoom<span className="hint-divider">·</span>Click a table</span></div>
     <section className="table-inspector" aria-label="Selected table details"><div className="inspector-top"><span className="eyebrow">A CLOSER LOOK</span><div className="table-navigation"><button aria-label="Previous table" onClick={()=>setSelected(tables[(tables.findIndex(t=>t.id===selected)+39)%40]!.id)}><ArrowLeft size={13}/></button><button aria-label="Next table" onClick={()=>setSelected(tables[(tables.findIndex(t=>t.id===selected)+1)%40]!.id)}><ArrowRight size={13}/></button></div></div><div className="table-title"><h3>Table {selected}</h3><span className={'zone-tag '+table.zone.toLowerCase()}>{table.zone==='Warm'?<Flame size={11}/>:table.zone==='Draught'?<Wind size={11}/>:<Sun size={11}/>} {table.zone} zone</span></div><div className="seat-summary"><b>{table.seated}<span> / {table.capacity}</span></b><span>guests seated</span>{table.locked&&<LockKeyhole size={14}/>}</div><div className="seat-dots">{Array.from({length:table.capacity},(_,i)=><Armchair size={15} className={i<table.seated?'occupied':'empty'} key={i}/>)}</div>{proposedHere&&<div className="proposed-note"><Sparkles size={12}/>Proposed seat for {review.name} (+{review.size})</div>}<div className="party-list">{table.parties.map((p,i)=><div key={i}><span className={'party-avatar tone-'+i}>{p.name.split(' ').slice(0,2).map(s=>s[0]).join('')}</span><div><b>{p.name}</b><small>{p.tag}</small></div><span>{p.size}</span></div>)}</div><div className="table-comfort"><div><Flame size={13}/><span>Winter comfort</span><b>{table.comfort}<small>/100</small></b></div><div className="comfort-track"><span style={{width:`${table.comfort}%`}}/></div></div>{table.accessible&&<div className="accessible-note"><Accessibility size={13}/>Wheelchair-friendly · {table.wheelchairCapacity} spaces</div>}</section>
     <div className="thermal-legend"><span><i className="warm-dot"/>Warm zone</span><span><i className="cold-dot"/>Draught</span><span><i className="access-dot"/>Accessible</span></div>
    </div>
    <div className="venue-bottom"><div className="display-controls"><button aria-pressed={halos} onClick={toggleHalos}><Flame size={13}/><span>Thermal zones</span><i className={halos?'toggle on':'toggle'}/></button><span className="divider"/><button onClick={()=>{const next=labelMode==='minimal'?'compact':labelMode==='compact'?'off':'minimal';setLabelMode(next);api.current?.setLabels(next);}}><Layers3 size={13}/>Table tags: {labelMode==='compact'?'Detailed':labelMode==='minimal'?'Compact':'Off'}</button></div><button className="reset-button" onClick={reset}><RotateCcw size={13}/>Reset demo</button></div>
    <div className="plan-summary"><div className="summary-intro"><span className="summary-icon"><ShieldCheck size={22}/></span><div><b>Your seating, at a glance.</b><small>Every little detail, in one place.</small></div></div><div className="summary-stat"><span>GUESTS SEATED</span><b>{seated}<small> / {TOTAL_SEATS}</small></b><div className="mini-track"><i style={{width:`${seated/TOTAL_SEATS*100}%`}}/></div></div><div className="summary-stat"><span>OPEN SEATS</span><b>{TOTAL_SEATS-seated}<small> available</small></b></div><div className="summary-stat"><span>AVG. COMFORT</span><b>{comfort}<small> / 100</small></b></div><div className="summary-stat"><span>UNASSIGNED</span><b>{unassigned}<small> guests</small></b></div></div>
   </main>
  </div>
  <footer className="page-footer"><span><Flower2 size={12}/>Made for togetherness.</span><span>WINTER HACKS <i/> A 3D seating experience</span></footer>
  {notice&&<div className="notice" role="status"><Check size={16}/>{notice}<button aria-label="Dismiss notification" onClick={()=>setNotice('')}><X size={13}/></button></div>}
  <Dialog open={dialog} onOpenChange={setDialog}><DialogContent className="rsvp-dialog"><DialogTitle>Add a little more joy.</DialogTitle><DialogDescription>Add a late RSVP and review a candidate plan that seats the whole party together.</DialogDescription><form onSubmit={addParty}><label>Family or guest name<input aria-label="Family or guest name" value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Gupta family" required maxLength={80}/></label><label>Number of guests<input aria-label="Number of guests" type="number" min={1} max={12} value={size} onChange={e=>setSize(Number(e.target.value))} required/></label><div className="form-note">This demo keeps changes only until you refresh. Export your plan to keep a copy.</div><button className="button primary" type="submit"><Plus size={15}/>Review candidate plan</button></form></DialogContent></Dialog>
  <Dialog open={help} onOpenChange={setHelp}><DialogContent><DialogTitle>Make yourself at home.</DialogTitle><DialogDescription>Explore your wedding venue in three dimensions.</DialogDescription><div className="help-content"><p><b>Explore:</b> drag to orbit, scroll or pinch to zoom, and right-drag to pan.</p><p><b>Inspect:</b> click any table tag to see families, available seats, and winter comfort.</p><p><b>Late RSVPs:</b> add an RSVP to review a candidate plan. The chaos cap limits how many existing guests may move; accept it or discard it.</p><p><b>Rules:</b> select a rule to highlight its tables. Candidate plans come from an example solver in your browser, not a connected optimization service.</p></div></DialogContent></Dialog>
 </div>;
}
