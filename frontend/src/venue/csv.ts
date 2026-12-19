import type { VenueModel } from "@/venue/adapter";

function escapeCsv(value: string | number): string {
  const raw = String(value);
  const protectedValue = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${protectedValue.replaceAll('"', '""')}"`;
}

export function buildPlanCsv(model: VenueModel): string {
  const header = [
    "Table ID",
    "Table",
    "Party ID",
    "Party",
    "Guests",
    "Wheelchairs",
    "Comfort",
    "Zone",
  ];
  const rows: string[][] = [];

  for (const table of model.tables) {
    for (const party of [...table.parties].sort((a, b) => a.id.localeCompare(b.id))) {
      rows.push([
        table.id,
        table.label,
        party.id,
        party.name,
        String(party.size),
        String(party.wheelchair_count),
        String(table.comfort),
        table.zone,
      ]);
    }
  }

  return [header, ...rows]
    .map((row) => row.map(escapeCsv).join(","))
    .join("\r\n");
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
