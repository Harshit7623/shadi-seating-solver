import type { PlanDiff } from "@/types/contracts";
import type { CandidateScenePlan } from "@/venue/scene";

export function candidateScenePlan(diff: PlanDiff | null): CandidateScenePlan | null {
  if (!diff) return null;
  const addedTables = Array.from(new Set(diff.added_parties.map((party) => party.table_id)));
  const movedTables = Array.from(
    new Set(diff.moved_parties.flatMap((party) => [party.from_table, party.to_table])),
  );
  const moves = diff.moved_parties.map((party) => ({
    from: party.from_table,
    to: party.to_table,
  }));
  if (addedTables.length === 0 && movedTables.length === 0) return null;
  return { addedTables, movedTables, moves };
}
