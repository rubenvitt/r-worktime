import { describe, expect, it } from "vitest";
import { activityHours } from "./activity-hours";

const at = (iso: string) => new Date(iso);

describe("activityHours", () => {
  // 05.01.2026 in Berlin (UTC+1): 00:00 = 23:00Z am Vortag
  const from = at("2026-01-04T23:00:00Z");
  const to = at("2026-01-05T23:00:00Z");

  it("teilt Aktivität an Stundengrenzen und benennt Berliner Stunden", () => {
    const hours = activityHours(
      [
        {
          device: "mac:a",
          appName: "Editor",
          startTime: at("2026-01-05T08:50:00Z"),
          endTime: at("2026-01-05T09:10:00Z"),
        },
        {
          device: "mac:a",
          appName: "Browser",
          startTime: at("2026-01-05T09:10:00Z"),
          endTime: at("2026-01-05T09:15:00Z"),
        },
        {
          device: "iphone:b",
          appName: "Mail",
          startTime: at("2026-01-05T09:00:00Z"),
          endTime: at("2026-01-05T09:01:00Z"),
        },
      ],
      from,
      to,
    );
    expect(hours).toEqual([
      {
        hour: 9,
        device: "mac:a",
        seconds: 600,
        topApps: [{ appName: "Editor", seconds: 600 }],
      },
      {
        hour: 10,
        device: "iphone:b",
        seconds: 60,
        topApps: [{ appName: "Mail", seconds: 60 }],
      },
      {
        hour: 10,
        device: "mac:a",
        seconds: 900,
        topApps: [
          { appName: "Editor", seconds: 600 },
          { appName: "Browser", seconds: 300 },
        ],
      },
    ]);
  });

  it("schneidet am Tagesrand ab und begrenzt auf die Top-Apps", () => {
    const spans = ["A", "B", "C", "D"].map((appName, i) => ({
      device: "mac:a",
      appName,
      startTime: at(`2026-01-04T22:5${i}:00Z`),
      endTime: at(`2026-01-04T23:0${i + 1}:00Z`),
    }));
    const [hour] = activityHours(spans, from, to);
    expect(hour.hour).toBe(0);
    expect(hour.topApps.map((app) => app.appName)).toEqual(["D", "C", "B"]);
  });
});
