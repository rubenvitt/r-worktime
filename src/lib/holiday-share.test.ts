import { describe, expect, it } from "vitest";
import { buildHolidayShares } from "./holiday-share";

const build = (
  imported: { date: string; hours: number }[],
  officialKeys: string[] = [],
  dailyHours = 8,
) => buildHolidayShares({ officialKeys, imported, dailyHours });

describe("buildHolidayShares", () => {
  it("zählt offizielle Feiertage immer ganz, auch bei kurzem Eintrag", () => {
    const shares = build([{ date: "2026-12-25", hours: 4 }], ["2026-12-25"]);
    expect(shares.get("2026-12-25")).toBe(1);
  });

  it("zählt einen eingetragenen Feiertag über das halbe Tagessoll halb", () => {
    expect(build([{ date: "2026-12-24", hours: 4 }]).get("2026-12-24")).toBe(
      0.5,
    );
  });

  it("zählt einen eingetragenen Feiertag über das ganze Tagessoll ganz", () => {
    expect(build([{ date: "2026-12-24", hours: 8 }]).get("2026-12-24")).toBe(1);
  });

  it("summiert mehrere Einträge eines Tags", () => {
    const shares = build([
      { date: "2026-12-24", hours: 4 },
      { date: "2026-12-24", hours: 4 },
    ]);
    expect(shares.get("2026-12-24")).toBe(1);
  });

  it("zählt einen Eintrag ohne Dauer ganz (Altbestand mit 0 h)", () => {
    expect(build([{ date: "2026-12-24", hours: 0 }]).get("2026-12-24")).toBe(1);
  });

  it("misst am eigenen Tagessoll statt an 8 Stunden", () => {
    // 4-Tage-Woche mit 36 h: 9 h je Tag, Import trägt 36 / 5 = 7,2 h ein
    expect(
      build([{ date: "2026-12-24", hours: 7.2 }], [], 9).get("2026-12-24"),
    ).toBe(1);
  });
});
