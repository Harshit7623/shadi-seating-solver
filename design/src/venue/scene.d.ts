import type { WeddingTable } from './seating';
export interface VenueApi {
 setView(view:string):void; setMood(mood:string):void; setSelection(id:string):void;
 setRule(id:string|null):void; setHalos(show:boolean):void; setLabels(mode:string):void;
 setCandidate(plan:{newTable:string;moves:{from:string;to:string}[]}|null):void; setFocus(ids:string[]|null):void;
 updateTables(tables:WeddingTable[]):void; zoom(factor:number):void; dispose():void;
}
export function createVenue(container:HTMLElement, labelsLayer:HTMLElement, onSelect:(id:string)=>void):VenueApi;
