import { describe, expect, it } from "vitest";
import {
  coveredMs,
  doubleCountedMinutes,
  findOverlaps,
  overlapWarning,
} from "./overlaps";

const at = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00Z`);
const entry = (id: string, from: string, to: string, title = id) => ({
  id,
  kind: "personal" as const,
  start: at(from),
  end: at(to),
  title,
  projectPath: null,
});

describe("findOverlaps", () => {
  const candidates = [
    entry("a", "08:00", "09:00"),
    entry("b", "09:00", "10:00"),
    entry("c", "09:30", "11:00"),
  ];

  it("findet echte Überschneidungen, Anstoßen zählt nicht", () => {
    const result = findOverlaps(
      { start: at("09:00"), end: at("09:45") },
      candidates,
    );
    expect(result.map((o) => [o.id, o.overlapMinutes])).toEqual([
      ["b", 45],
      ["c", 15],
    ]);
  });

  it("lässt den eigenen Eintrag aus", () => {
    const result = findOverlaps(
      { start: at("09:00"), end: at("10:00") },
      candidates,
      "b",
    );
    expect(result.map((o) => o.id)).toEqual(["c"]);
  });

  it("behandelt einen Zeitpunkt wie einen laufenden Timer", () => {
    expect(
      findOverlaps({ start: at("09:00"), end: at("09:00") }, candidates).map(
        (o) => o.id,
      ),
    ).toEqual(["b"]);
  });
});

describe("overlapWarning", () => {
  it("nennt Zeiten in Berliner Zeit, Titel und Art", () => {
    const warning = overlapWarning(
      findOverlaps({ start: at("08:30"), end: at("08:45") }, [
        { ...entry("a", "08:00", "09:00", "EHUB"), kind: "work" },
      ]),
    );
    expect(warning).toBe(
      "Der Eintrag überschneidet sich mit 09:00–10:00 EHUB (Arbeit). In der Gesamtsumme zählt diese Zeit nur einmal.",
    );
  });

  it("kürzt lange Listen und schweigt ohne Treffer", () => {
    const many = ["a", "b", "c", "d", "e"].map((id) =>
      entry(id, "08:00", "09:00"),
    );
    expect(
      overlapWarning(
        findOverlaps({ start: at("08:00"), end: at("09:00") }, many),
      ),
    ).toContain("und 2 weitere");
    expect(overlapWarning([])).toBeNull();
  });
});

describe("Vereinigung", () => {
  it("zählt verschachtelte und angrenzende Zeiträume richtig", () => {
    const ranges = [
      { start: at("08:00"), end: at("10:00") },
      { start: at("09:00"), end: at("09:30") },
      { start: at("10:00"), end: at("11:00") },
      { start: at("12:00"), end: at("12:15") },
    ];
    expect(coveredMs(ranges) / 60_000).toBe(195);
    expect(doubleCountedMinutes(ranges)).toBe(30);
  });
});
