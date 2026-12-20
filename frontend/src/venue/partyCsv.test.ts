import { describe, expect, it } from "vitest";
import { buildPartyCsvTemplate, parseCsv, parsePartyCsv } from "@/venue/partyCsv";

describe("party CSV parsing", () => {
  it("exports a template with the exact contract headers", () => {
    const template = buildPartyCsvTemplate();
    expect(template.split(/\r?\n/)[0]).toBe(
      "party_name,size,wheelchair_count,elderly,draught_sensitive,infant",
    );
  });

  it("parses quoted cells, CRLF, BOM, booleans, and computes families and guests", () => {
    const csv = [
      "\uFEFFparty_name,size,wheelchair_count,elderly,draught_sensitive,infant",
      '"Iyer, Extended Family",3,0,false,false,false',
      'Bose Family,2,1,yes,no,TRUE',
    ].join("\r\n");
    const parsed = parsePartyCsv(csv);

    expect(parsed.valid).toBe(true);
    expect(parsed.families).toBe(2);
    expect(parsed.guests).toBe(5);
    expect(parsed.validParties).toEqual([
      {
        name: "Iyer, Extended Family",
        size: 3,
        wheelchair_count: 0,
        elderly: false,
        draught_sensitive: false,
        infant: false,
      },
      {
        name: "Bose Family",
        size: 2,
        wheelchair_count: 1,
        elderly: true,
        draught_sensitive: false,
        infant: true,
      },
    ]);
  });

  it("supports escaped quotes and ignores blank lines", () => {
    const rows = parseCsv('a,b\r\n\r\n"say ""hi""",x\n');
    expect(rows).toEqual([
      ["a", "b"],
      ['say "hi"', "x"],
    ]);
    expect(rows).toHaveLength(2);
  });

  it("reports missing headers, empty files, and row-level validation errors", () => {
    expect(parsePartyCsv("").errors[0]).toContain("empty");
    expect(parsePartyCsv("party_name,size\nA,2").errors[0]).toContain("Missing");
    expect(
      parsePartyCsv("party_name,size,wheelchair_count,elderly,draught_sensitive,infant").errors[0],
    ).toContain("no family rows");

    const parsed = parsePartyCsv(
      [
        "party_name,size,wheelchair_count,elderly,draught_sensitive,infant",
        ",0,3,maybe,false,false",
        "Sharma Family,4,1,true,false,false",
      ].join("\n"),
    );
    expect(parsed.valid).toBe(false);
    expect(parsed.families).toBe(2);
    expect(parsed.guests).toBe(4);
    expect(parsed.validParties).toHaveLength(1);
    expect(parsed.rows[0]?.row).toBe(2);
    expect(parsed.rows[0]?.errors).toEqual(
      expect.arrayContaining([
        "Family name is required.",
        "Guest count must be a whole number from 1 to 12.",
        "Wheelchair seats must be a whole number from 0 to 2.",
        "Elderly must be true or false.",
      ]),
    );
    expect(parsed.rows[1]?.errors).toEqual([]);
  });

  it("rejects wheelchair counts greater than guest count and non-integer ranges", () => {
    const parsed = parsePartyCsv(
      "party_name,size,wheelchair_count,elderly,draught_sensitive,infant\nA,1,2,false,false,false\nB,13,0,false,false,false",
    );
    expect(parsed.rows[0]?.errors).toContain("Wheelchair seats cannot exceed guest count.");
    expect(parsed.rows[1]?.errors).toContain("Guest count must be a whole number from 1 to 12.");
    expect(parsed.validParties).toEqual([]);
  });
});
