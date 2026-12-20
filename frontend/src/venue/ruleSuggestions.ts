import type { ConstraintKind, ConstraintStrength } from "@/types/contracts";
import type { VenueModel, VenueTable } from "@/venue/adapter";

export interface RuleDraftInput {
  kind: ConstraintKind;
  parties: string[];
  strength: ConstraintStrength;
  weight: number;
  tableId: string | null;
  minComfort: number | null;
  label: string;
  sourceText: string;
}

export interface RuleSuggestion {
  draft: RuleDraftInput | null;
  hint: string;
}

const GENERIC_NAME_WORDS = new Set([
  "family",
  "families",
  "guest",
  "guests",
  "group",
  "late",
  "the",
  "and",
  "ji",
  "uncle",
  "aunty",
  "aunt",
  "cousins",
  "side",
  "bride",
  "groom",
]);

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]s\b/gi, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function nameTokens(name: string): string[] {
  return normalize(name)
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !GENERIC_NAME_WORDS.has(token));
}

export function partyAlias(name: string): string {
  const displayTokens = name
    .replace(/['’]s\b/gi, "")
    .split(/\s+/)
    .map((token) => token.replace(/[^A-Za-z0-9]/g, ""))
    .filter(Boolean);
  const meaningful = displayTokens.filter(
    (token) => token.length >= 3 && !GENERIC_NAME_WORDS.has(token.toLowerCase()),
  );
  return meaningful[0] ?? displayTokens[0] ?? name;
}

function joinNames(names: string[]): string {
  if (names.length === 0) return "a family";
  if (names.length === 1) return names[0] ?? "a family";
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names[0]} + ${names.length - 1} more`;
}

function findTables(rawText: string, tables: VenueTable[]): VenueTable[] {
  const matched: VenueTable[] = [];
  const patterned = rawText.match(/(?:\bT\s*-?\s*(\d{1,2})\b|\btable\s*(?:no\.?|number)?\s*(\d{1,2})\b)/gi) ?? [];
  for (const match of patterned) {
    const digits = match.match(/\d{1,2}/)?.[0];
    if (!digits) continue;
    const id = `T${digits.padStart(2, "0")}`;
    const table = tables.find((item) => item.id.toUpperCase() === id);
    if (table && !matched.includes(table)) matched.push(table);
  }
  return matched;
}

function matchParties(rawText: string, model: VenueModel) {
  const normalizedText = ` ${normalize(rawText)} `;
  const idPattern = /\bP\s*(\d{1,3})\b/gi;
  const idMatches = new Set<string>();
  for (const match of rawText.matchAll(idPattern)) {
    const digits = match[1] ?? "";
    for (const candidate of [
      `P${digits}`,
      `P${digits.padStart(2, "0")}`,
      `P${digits.padStart(3, "0")}`,
    ]) {
      if (model.parties.some((party) => party.id.toUpperCase() === candidate)) {
        idMatches.add(candidate);
      }
    }
  }
  return model.parties.filter((party) => {
    if (idMatches.has(party.id)) return true;
    return nameTokens(party.name).some((token) => normalizedText.includes(` ${token} `));
  });
}

function tableReference(table: VenueTable): string {
  return table.id.toUpperCase() === `T${table.id.replace(/\D/g, "").padStart(2, "0")}` ? table.id : table.label;
}

export function parseRuleSuggestion(rawText: string, model: VenueModel): RuleSuggestion {
  const text = rawText.trim();
  if (!text) {
    return {
      draft: null,
      hint: "Type a short rule idea, or choose a suggestion below.",
    };
  }

  const matchedParties = matchParties(text, model);
  const matchedTables = findTables(text, model.tables);
  const names = matchedParties.map((party) => party.name);
  const normalized = normalize(text);

  if (/\b(alag|separate|apart|different|door|dur)\b/.test(normalized) || /alag/.test(text.toLowerCase())) {
    return {
      draft: {
        kind: "separate",
        parties: matchedParties.map((party) => party.id),
        strength: "hard",
        weight: 10,
        tableId: null,
        minComfort: null,
        label: `Keep ${joinNames(names)} apart`,
        sourceText: text,
      },
      hint:
        matchedParties.length >= 2
          ? "Draft ready. Review both families and save when it looks right."
          : "Matched fewer than two families. Add another family in the editor before saving.",
    };
  }

  const hasExplicitLock = /\b(lock|locked|pin|fix|reserve)\b/.test(normalized);
  if (hasExplicitLock && matchedTables.length > 0) {
    const table = matchedTables[0] ?? null;
    return {
      draft: {
        kind: "lock_table",
        parties: matchedParties.slice(0, 1).map((party) => party.id),
        strength: "hard",
        weight: 10,
        tableId: table?.id ?? null,
        minComfort: null,
        label: table
          ? `Lock ${joinNames(names)} to ${tableReference(table)}`
          : `Lock ${joinNames(names)} to a table`,
        sourceText: text,
      },
      hint:
        table && matchedParties.length === 1
          ? "Draft ready. Confirm the family and locked table."
          : "Choose one family and a table in the editor before saving.",
    };
  }

  if (/\b(heater|heaters|warm|garam|paas|cosy|cozy|near)\b/.test(normalized)) {
    return {
      draft: {
        kind: "prefer_warm",
        parties: matchedParties.map((party) => party.id),
        strength: "soft",
        weight: 10,
        tableId: null,
        minComfort: null,
        label: `Prefer warm seating for ${joinNames(names)}`,
        sourceText: text,
      },
      hint:
        matchedParties.length > 0
          ? "Draft ready. This stays a soft warmth preference."
          : "Choose at least one family in the editor before saving.",
    };
  }

  const comfortMatch = text.match(/(?:comfort|min(?:imum)?)\D{0,24}(\d{1,3})/i);
  if (comfortMatch?.[1] || /\b(min(?:imum)?\s*comfort|comfort\s*(?:>=|at least|above|over))\b/i.test(text)) {
    const value = comfortMatch?.[1] ? Number(comfortMatch[1]) : 70;
    return {
      draft: {
        kind: "min_comfort",
        parties: matchedParties.map((party) => party.id),
        strength: "hard",
        weight: 10,
        tableId: null,
        minComfort: Math.min(100, Math.max(0, value)),
        label: `Comfort ≥ ${Math.min(100, Math.max(0, value))} for ${joinNames(names)}`,
        sourceText: text,
      },
      hint:
        matchedParties.length === 1
          ? "Draft ready. Confirm the comfort threshold before saving."
          : "Choose exactly one family in the editor before saving.",
    };
  }

  if (/\b(lock|locked|pin|fix|reserve)\b/.test(normalized) || matchedTables.length > 0) {
    const table = matchedTables[0] ?? null;
    return {
      draft: {
        kind: "lock_table",
        parties: matchedParties.slice(0, 1).map((party) => party.id),
        strength: "hard",
        weight: 10,
        tableId: table?.id ?? null,
        minComfort: null,
        label: table
          ? `Lock ${joinNames(names)} to ${tableReference(table)}`
          : `Lock ${joinNames(names)} to a table`,
        sourceText: text,
      },
      hint:
        table && matchedParties.length === 1
          ? "Draft ready. Confirm the family and locked table."
          : "Choose one family and a table in the editor before saving.",
    };
  }

  return {
    draft: null,
    hint: "Try “Mehta aur Kapoor alag”, “Gupta ji heater ke paas”, “Lock Table T08”, or “Comfort at least 70 for Gupta”.",
  };
}

export function quickRulePrompts(model: VenueModel): string[] {
  const prompts: string[] = [];
  const aliases = model.parties
    .map((party) => ({ party, alias: partyAlias(party.name) }))
    .filter((item) => item.alias.length >= 2);
  const firstTwo = aliases.slice(0, 2);
  if (firstTwo.length === 2) {
    prompts.push(`${firstTwo[0]?.alias} aur ${firstTwo[1]?.alias} alag`);
  }
  const warmParty =
    aliases.find((item) => item.party.tags.includes("elder")) ?? aliases[0];
  if (warmParty) {
    prompts.push(`${warmParty.alias} ji heater ke paas`);
  }
  const lockTable =
    model.tables.find((table) => table.id.toUpperCase() === "T08") ??
    model.tables[Math.min(7, model.tables.length - 1)];
  if (lockTable) {
    prompts.push(`Lock Table ${lockTable.id}`);
  }
  return prompts;
}
