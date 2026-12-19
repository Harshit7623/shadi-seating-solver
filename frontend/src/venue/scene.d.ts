import type { RuleView, VenueEntrance, VenueHeater, VenueTable } from "./adapter";

export interface CandidateScenePlan {
  addedTables: string[];
  movedTables: string[];
  moves: { from: string; to: string }[];
}

export interface VenueConfig {
  tables: VenueTable[];
  heaters: VenueHeater[];
  entrances: VenueEntrance[];
  constraints: RuleView[];
  planVersion?: number | null;
  selectedTableId?: string | null;
  onFailure?: (reason: string) => void;
}

export interface VenueApi {
  setView(view: string): void;
  setMood(mood: string): void;
  setSelection(id: string): void;
  setRule(id: string | null): void;
  setHalos(show: boolean): void;
  setLabels(mode: string): void;
  setCandidate(plan: CandidateScenePlan | null): void;
  setFocus(ids: string[] | null): void;
  setConstraints(constraints: RuleView[]): void;
  updateTables(tables: VenueTable[]): void;
  zoom(factor: number): void;
  resetCamera(presetKey?: string): void;
  focusTable(id: string): boolean;
  focusTables(ids: string[]): boolean;
  dispose(): void;
}

export function createVenue(
  container: HTMLElement,
  labelsLayer: HTMLElement,
  onSelect: (id: string) => void,
  config: VenueConfig,
): VenueApi;
