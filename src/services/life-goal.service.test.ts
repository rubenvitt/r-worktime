import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { goalSyncSchema } from "./life-goal.service";

describe("goalSyncSchema", () => {
  it("nimmt die Ziele so an, wie Zunder sie schickt", () => {
    // Form aus zunder crates/zunder-server/tests/worktime.rs (goals_are_pushed_…)
    const parsed = goalSyncSchema.parse({
      goals: [
        {
          zunderGoalId: "01JZUNDERGOAL",
          name: "Bloggen",
          emoji: "✍️",
          lead: "Artikel",
          leadPerWeek: 2,
          state: "active",
          startsOn: null,
          endsOn: "2027-03-31",
          rank: null,
          projects: ["Privat ▸ Blog"],
          doneByWeek: { "2026-W50": 1 },
        },
      ],
    });
    expect(parsed.goals[0]).toMatchObject({
      leadPerWeek: 2,
      doneByWeek: { "2026-W50": 1 },
    });
  });

  it("lehnt unbekannte Zustände und kaputte Wochen ab", () => {
    const goal = { zunderGoalId: "g", name: "X", state: "active" };
    expect(
      goalSyncSchema.safeParse({ goals: [{ ...goal, state: "paused" }] })
        .success,
    ).toBe(false);
    expect(
      goalSyncSchema.safeParse({
        goals: [{ ...goal, doneByWeek: { "2026-50": 1 } }],
      }).success,
    ).toBe(false);
    // fehlende optionale Felder bekommen Standardwerte
    expect(goalSyncSchema.parse({ goals: [goal] }).goals[0]).toMatchObject({
      projects: [],
      doneByWeek: {},
      emoji: null,
    });
  });
});
