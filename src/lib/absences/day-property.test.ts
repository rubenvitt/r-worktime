import { describe, expect, it } from "vitest";
import { dayShareLabel, dayShareOf, isDayPropertyType } from "./day-property";

describe("isDayPropertyType", () => {
  it("erkennt alle Abwesenheitstypen, nicht aber Arbeit", () => {
    for (const type of [
      "VACATION",
      "SICK",
      "HOLIDAY",
      "OVERTIME_REDUCTION",
      "UNPAID_LEAVE",
    ]) {
      expect(isDayPropertyType(type)).toBe(true);
    }
    expect(isDayPropertyType("WORK")).toBe(false);
    expect(isDayPropertyType("OVERTIME")).toBe(false);
    expect(isDayPropertyType(null)).toBe(false);
  });
});

describe("dayShareOf", () => {
  it("rechnet Stunden in den Anteil des Tags um", () => {
    expect(dayShareOf("VACATION", 8, 8)).toBe(1);
    expect(dayShareOf("VACATION", 4, 8)).toBe(0.5);
    expect(dayShareOf("SICK", 3, 8)).toBe(0.38);
    expect(dayShareOf("VACATION", 7.8, 7.8)).toBe(1);
    expect(dayShareOf("VACATION", 10, 8)).toBe(1);
  });

  it("zählt 0 h nur bei Feiertagen als ganzen Tag (wie Saldo und Feiertage)", () => {
    expect(dayShareOf("HOLIDAY", 0, 8)).toBe(1);
    expect(dayShareOf("VACATION", 0, 8)).toBe(0);
  });
});

describe("dayShareLabel", () => {
  it("benennt ganze, halbe und Teil-Tage", () => {
    expect(dayShareLabel(1)).toBe("ganztägig");
    expect(dayShareLabel(0.5)).toBe("halber Tag");
    expect(dayShareLabel(0.38)).toBe("Teil des Tags");
    expect(dayShareLabel(0)).toBe("ohne Dauer");
  });
});
