import type { ImportMode, PartyInput } from "@/types/contracts";
import { downloadCsv } from "@/venue/csv";

export const PARTY_CSV_HEADERS = [
  "party_name",
  "size",
  "wheelchair_count",
  "elderly",
  "draught_sensitive",
  "infant",
] as const;

export const PARTY_CSV_TEMPLATE_FILENAME = "shaadi-party-import-template.csv";

export interface ParsedPartyRow {
  row: number;
  name: string;
  size: number;
  wheelchair_count: number;
  elderly: boolean;
  draught_sensitive: boolean;
  infant: boolean;
  errors: string[];
  input: PartyInput | null;
}

export interface ParsedPartyCsv {
  rows: ParsedPartyRow[];
  families: number;
  guests: number;
  errors: string[];
  validParties: PartyInput[];
  valid: boolean;
}

function csvCell(value: string): string {
  const raw = String(value);
  const protectedValue = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (!/[",\r\n]/.test(protectedValue)) return protectedValue;
  return `"${protectedValue.replaceAll('"', '""')}"`;
}

export function buildPartyCsvTemplate(): string {
  const rows = [
    [...PARTY_CSV_HEADERS],
    ["Sharma Family", "4", "1", "true", "false", "false"],
    ["Iyer Family", "3", "0", "false", "true", "false"],
    ["Bose Family", "2", "0", "false", "false", "true"],
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

export function downloadPartyCsvTemplate(): void {
  downloadCsv(PARTY_CSV_TEMPLATE_FILENAME, buildPartyCsvTemplate());
}

export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  const pushCell = () => {
    row.push(cell);
    cell = "";
  };
  const pushRow = () => {
    pushCell();
    if (row.some((value) => value.trim().length > 0)) rows.push(row);
    row = [];
  };

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index] ?? "";
    if (inQuotes) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += character;
      }
      continue;
    }
    if (character === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (character === ",") {
      pushCell();
    } else if (character === "\n") {
      pushRow();
    } else if (character === "\r") {
      if (source[index + 1] === "\n") index += 1;
      pushRow();
    } else {
      cell += character;
    }
  }
  if (cell.length > 0 || row.length > 0) pushRow();
  return rows;
}

function parseBoolean(value: string): boolean | null {
  const normalized = value.trim().toLowerCase();
  if (normalized === "" || normalized === "false" || normalized === "0" || normalized === "no") {
    return false;
  }
  if (normalized === "true" || normalized === "1" || normalized === "yes") return true;
  return null;
}

function parseInteger(value: string): number | null {
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function parsePartyCsv(text: string): ParsedPartyCsv {
  const table = parseCsv(text);
  const headerRow = table[0];
  if (!headerRow) {
    return {
      rows: [],
      families: 0,
      guests: 0,
      errors: ["The CSV file is empty."],
      validParties: [],
      valid: false,
    };
  }
  const normalizedHeaders = headerRow.map((header) => header.trim().toLowerCase());
  const headerIndex = new Map<string, number>();
  normalizedHeaders.forEach((header, index) => {
    if (!headerIndex.has(header)) headerIndex.set(header, index);
  });
  const missing = PARTY_CSV_HEADERS.filter((header) => !headerIndex.has(header));
  if (missing.length > 0) {
    return {
      rows: [],
      families: 0,
      guests: 0,
      errors: [
        `CSV header must include: ${PARTY_CSV_HEADERS.join(",")}. Missing: ${missing.join(", ")}.`,
      ],
      validParties: [],
      valid: false,
    };
  }

  const rows: ParsedPartyRow[] = table.slice(1).map((cells, index) => {
    const value = (header: (typeof PARTY_CSV_HEADERS)[number]) =>
      (cells[headerIndex.get(header) ?? -1] ?? "").trim();
    const errors: string[] = [];
    const name = value("party_name");
    if (!name) errors.push("Family name is required.");
    if (name.length > 120) errors.push("Family name must be 120 characters or fewer.");

    const size = parseInteger(value("size"));
    if (size === null || size < 1 || size > 12) {
      errors.push("Guest count must be a whole number from 1 to 12.");
    }
    const wheelchairCount = parseInteger(value("wheelchair_count"));
    if (wheelchairCount === null || wheelchairCount < 0 || wheelchairCount > 2) {
      errors.push("Wheelchair seats must be a whole number from 0 to 2.");
    } else if (size !== null && wheelchairCount > size) {
      errors.push("Wheelchair seats cannot exceed guest count.");
    }

    const elderly = parseBoolean(value("elderly"));
    const draughtSensitive = parseBoolean(value("draught_sensitive"));
    const infant = parseBoolean(value("infant"));
    if (elderly === null) errors.push("Elderly must be true or false.");
    if (draughtSensitive === null) errors.push("Draught-sensitive must be true or false.");
    if (infant === null) errors.push("Infant / Family must be true or false.");

    const validSize = size ?? 0;
    const input: PartyInput | null =
      errors.length === 0
        ? {
            name,
            size: size ?? 1,
            wheelchair_count: wheelchairCount ?? 0,
            elderly: elderly ?? false,
            draught_sensitive: draughtSensitive ?? false,
            infant: infant ?? false,
          }
        : null;

    return {
      row: index + 2,
      name,
      size: validSize,
      wheelchair_count: wheelchairCount ?? 0,
      elderly: elderly ?? false,
      draught_sensitive: draughtSensitive ?? false,
      infant: infant ?? false,
      errors,
      input,
    };
  });

  if (rows.length === 0) {
    return {
      rows,
      families: 0,
      guests: 0,
      errors: ["The CSV has headers but no family rows."],
      validParties: [],
      valid: false,
    };
  }

  const validParties = rows
    .map((row) => row.input)
    .filter((input): input is PartyInput => input !== null);
  const hasRowErrors = rows.some((row) => row.errors.length > 0);
  return {
    rows,
    families: rows.length,
    guests: rows.reduce(
      (total, row) => total + (row.size >= 1 && row.size <= 12 ? row.size : 0),
      0,
    ),
    errors: hasRowErrors ? ["Fix the highlighted CSV rows before importing."] : [],
    validParties,
    valid: !hasRowErrors && validParties.length > 0,
  };
}

export function modeLabel(mode: ImportMode): string {
  return mode === "replace" ? "Replace Current List" : "Append";
}
