import { describe, expect, it } from "vitest";
import {
  activityBlocks,
  matchRule,
  suggestFromHistory,
  unrecordedByDay,
} from "./activity-blocks";

const at = (time: string) => new Date(`2026-01-05T${time}:00Z`);
const span = (
  start: string,
  end: string,
  appName: string,
  title: string | null = null,
  path: string | null = null,
) => ({ start: at(start), end: at(end), appName, title, path });

describe("activityBlocks", () => {
  it("überbrückt kurze Lücken, trennt lange und nennt Apps und Titel nach Dauer", () => {
    const blocks = activityBlocks(
      [
        span("09:00", "09:20", "Editor", "main.ts"),
        span(
          "09:23",
          "09:30",
          "Browser",
          null,
          "https://docs.example.org/guide",
        ),
        span("10:00", "10:10", "Mail", "Posteingang"),
      ],
      [],
    );
    expect(blocks).toEqual([
      {
        start: "2026-01-05T09:00:00.000Z",
        end: "2026-01-05T09:30:00.000Z",
        minutes: 30,
        apps: ["Editor", "Browser"],
        labels: ["main.ts", "docs.example.org"],
        hosts: ["docs.example.org"],
      },
      expect.objectContaining({ minutes: 10, apps: ["Mail"] }),
    ]);
  });

  it("zieht Einträge ab und verwirft zu kurze Reste", () => {
    const blocks = activityBlocks(
      [span("09:00", "10:00", "Editor")],
      [
        { start: at("09:03"), end: at("09:30") },
        { start: at("09:40"), end: at("10:30") },
      ],
    );
    // 09:00–09:03 ist zu kurz, 09:30–09:40 bleibt
    expect(blocks.map((block) => [block.start, block.minutes])).toEqual([
      ["2026-01-05T09:30:00.000Z", 10],
    ]);
  });
});

describe("suggestFromHistory", () => {
  const history = [
    {
      title: "Review",
      notes: null,
      projectPath: "Work ▸ Kunde A ▸ Entwicklung",
    },
    {
      title: "Daily",
      notes: "Abstimmung Team",
      projectPath: "Work ▸ Kunde B ▸ Meetings",
    },
    { title: "Einkaufen", notes: null, projectPath: "Privat ▸ Haushalt" },
  ];

  it("wählt den Eintrag mit den passendsten seltenen Wörtern", () => {
    expect(
      suggestFromHistory(
        { apps: ["Video Call"], labels: ["Daily Kunde B"] },
        history,
      ),
    ).toBe(history[1]);
  });

  it("liefert nichts ohne gemeinsames Wort", () => {
    expect(
      suggestFromHistory({ apps: ["Terminal"], labels: ["zsh"] }, history),
    ).toBeNull();
  });
});

describe("unrecordedByDay", () => {
  const day = (key: string, from: string, to: string) => ({
    key,
    start: new Date(`${from}Z`),
    end: new Date(`${to}Z`),
  });
  const days = [
    day("2026-01-05", "2026-01-05T00:00:00", "2026-01-06T00:00:00"),
    day("2026-01-06", "2026-01-06T00:00:00", "2026-01-07T00:00:00"),
  ];

  it("zieht Einträge ab und schneidet an Mitternacht", () => {
    const result = unrecordedByDay(
      [
        { start: at("09:00"), end: at("11:00") },
        {
          start: new Date("2026-01-05T23:30:00Z"),
          end: new Date("2026-01-06T00:45:00Z"),
        },
      ],
      [{ start: at("09:00"), end: at("10:00") }],
      days,
    );
    expect(result).toEqual({ "2026-01-05": 90, "2026-01-06": 45 });
  });

  it("zählt Reste unter fünf Minuten nicht", () => {
    const result = unrecordedByDay(
      [{ start: at("09:00"), end: at("09:04") }],
      [],
      days,
    );
    expect(result["2026-01-05"]).toBe(0);
  });
});

describe("matchRule", () => {
  const block = { start: at("09:00"), end: at("10:00") };
  const rule = (kind: "app" | "host", key: string) => ({
    kind,
    key,
    projectPath: `P ${key}`,
  });

  it("nimmt den Host vor der App, wenn beide über der Hälfte liegen", () => {
    const spans = [
      span("09:00", "09:50", "Safari", null, "https://docs.example.test/a"),
      span("09:50", "10:00", "Mail"),
    ];
    const result = matchRule(spans, block, [
      rule("app", "Safari"),
      rule("host", "docs.example.test"),
    ]);
    expect(result?.key).toBe("docs.example.test");
  });

  it("greift erst ab mehr als der Hälfte der Aktivität", () => {
    const spans = [
      span("09:00", "09:30", "Safari", null, "https://docs.example.test/a"),
      span("09:30", "10:00", "Xcode"),
    ];
    expect(
      matchRule(spans, block, [rule("host", "docs.example.test")]),
    ).toBeNull();
    expect(matchRule(spans, block, [])).toBeNull();
  });

  it("zählt nur den Teil im Block", () => {
    const spans = [
      span("08:00", "09:10", "Music"),
      span("09:10", "10:00", "Xcode"),
    ];
    expect(matchRule(spans, block, [rule("app", "Music")])).toBeNull();
    expect(matchRule(spans, block, [rule("app", "Xcode")])?.key).toBe("Xcode");
  });
});
