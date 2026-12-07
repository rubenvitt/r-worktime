import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { phoenixSyncSchema } from "./life-phoenix.service";

describe("phoenixSyncSchema", () => {
  it("nimmt die Wochen so an, wie Zunder sie schickt", () => {
    // Form aus zunder crates/zunder-server/tests/worktime.rs (phoenix_is_pushed_per_fire)
    const body = {
      weeks: [
        {
          week: "2026-W49",
          steps: 2,
          stepsDone: 1,
          flames: 1,
          flamesDone: 0,
          flameMinutes: 0,
        },
      ],
    };
    expect(phoenixSyncSchema.parse(body)).toEqual(body);
  });

  it("lehnt kaputte Wochen und negative Zahlen ab", () => {
    const week = {
      week: "2026-W49",
      steps: 1,
      stepsDone: 0,
      flames: 0,
      flamesDone: 0,
      flameMinutes: 0,
    };
    expect(
      phoenixSyncSchema.safeParse({ weeks: [{ ...week, week: "2026-49" }] })
        .success,
    ).toBe(false);
    expect(
      phoenixSyncSchema.safeParse({ weeks: [{ ...week, steps: -1 }] }).success,
    ).toBe(false);
  });
});
