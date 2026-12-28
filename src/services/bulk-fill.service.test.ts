import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, createMany } = vi.hoisted(() => {
  const createMany = vi.fn();
  return {
    createMany,
    prismaMock: {
      timeEntry: { findMany: vi.fn() },
      $transaction: vi.fn(async (fn: (tx: unknown) => unknown) =>
        fn({ timeEntry: { createMany } }),
      ),
    },
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/services/settings.service", () => ({
  getUserSettings: vi.fn(async () => ({
    weeklyWorkHours: 40,
    workDays: [1, 2, 3, 4, 5],
  })),
}));
vi.mock("@/services/holiday.service", () => ({
  loadOfficialHolidays: vi.fn(async () => ({
    names: { "2026-12-25": "1. Weihnachtstag" },
    unavailableYears: [],
  })),
}));

import { type BulkFillRequest, bulkFillService } from "./bulk-fill.service";

interface Row {
  date: Date;
  type: string;
  duration: Prisma.Decimal;
}

const row = (dateKey: string, type: string, hours: number): Row => ({
  date: new Date(`${dateKey}T00:00:00.000Z`),
  type,
  duration: new Prisma.Decimal(hours),
});

/** Datenbank-Filter nach Typ nachbilden */
function serve(rows: Row[]) {
  prismaMock.timeEntry.findMany.mockImplementation(
    async ({ where }: { where: { type?: string | { not: string } } }) =>
      rows.filter(({ type }) => {
        if (where.type === undefined) return true;
        return typeof where.type === "string"
          ? type === where.type
          : type !== where.type.not;
      }),
  );
}

// Mi 23.12. bis So 27.12.2026
const request: BulkFillRequest = {
  userId: "u1",
  startDate: new Date("2026-12-23T00:00:00.000Z"),
  endDate: new Date("2026-12-27T00:00:00.000Z"),
  dailyHours: 8,
  startTime: "09:00",
  endTime: "17:00",
  skipExisting: true,
};

const createdRows = () => createMany.mock.calls[0]?.[0].data ?? [];

describe("BulkFillService", () => {
  beforeEach(() => {
    createMany.mockReset();
  });

  it("überspringt ganze Feiertage und Wochenenden", async () => {
    serve([row("2026-12-24", "HOLIDAY", 8)]);
    const result = await bulkFillService.fillWorkdays(request);
    expect(result).toEqual({
      created: 1,
      skipped: 4,
      skipReasons: { weekend: 2, holiday: 2, existing: 0 },
    });
  });

  it("füllt am halben Feiertag die andere Hälfte auf", async () => {
    serve([row("2026-12-24", "HOLIDAY", 4)]);
    const result = await bulkFillService.fillWorkdays(request);
    expect(result.created).toBe(2);
    expect(createdRows()[1]).toMatchObject({
      duration: 4,
      startTime: new Date("2026-12-24T09:00:00.000Z"),
      endTime: new Date("2026-12-24T13:00:00.000Z"),
    });
  });

  it("überspringt den halben Feiertag, wenn die andere Hälfte belegt ist", async () => {
    serve([row("2026-12-24", "HOLIDAY", 4), row("2026-12-24", "VACATION", 4)]);
    const result = await bulkFillService.fillWorkdays(request);
    expect(result.created).toBe(1);
    expect(result.skipReasons.existing).toBe(1);
  });

  it("zeigt in der Vorschau dieselben Zahlen wie beim Auffüllen", async () => {
    serve([row("2026-12-24", "HOLIDAY", 4)]);
    const preview = await bulkFillService.previewBulkFill(request);
    expect(preview).toEqual(await bulkFillService.fillWorkdays(request));
  });
});
