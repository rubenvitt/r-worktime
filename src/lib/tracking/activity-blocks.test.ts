import { describe, expect, it } from "vitest";
import { activityBlocks, suggestFromHistory } from "./activity-blocks";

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
