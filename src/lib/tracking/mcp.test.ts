import { beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
  listEntries: vi.fn(async () => []),
  createEntry: vi.fn(async (_userId: string, input: object) => ({
    id: "e1",
    ...input,
  })),
  stopTimer: vi.fn(async () => ({ stopped: false, entry: null })),
}));

vi.mock("@/services/tracking.service", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...service,
}));
const context = vi.hoisted(() => ({
  getAgentContext: vi.fn(async () => ({ content: "# Regeln" })),
  setAgentContext: vi.fn(async (_userId: string, content: string) => ({
    content,
  })),
}));
vi.mock("@/services/agent-context.service", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...context,
}));
const git = vi.hoisted(() => ({
  gitActivity: vi.fn(async () => ({ days: [], collectorLastSeen: null })),
}));
vi.mock("@/services/git-event.service", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...git,
}));
const trips = vi.hoisted(() => ({
  listTrips: vi.fn(async () => []),
  updateTrip: vi.fn(async (_userId: string, id: string, patch: object) => ({
    id,
    ...patch,
  })),
}));
vi.mock("@/services/trip.service", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...trips,
}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const { handleRpc } = await import("./mcp");

const call = (method: string, params?: object, id: number | undefined = 1) =>
  handleRpc("u1", { jsonrpc: "2.0", id, method, params } as never);

describe("handleRpc", () => {
  beforeEach(() => vi.clearAllMocks());

  it("verhandelt die Protokollversion", async () => {
    const known = (await call("initialize", {
      protocolVersion: "2025-03-26",
    })) as { result: { protocolVersion: string } };
    expect(known.result.protocolVersion).toBe("2025-03-26");
    const unknown = (await call("initialize", {
      protocolVersion: "1999-01-01",
    })) as { result: { protocolVersion: string } };
    expect(unknown.result.protocolVersion).toBe("2025-06-18");
  });

  it("beantwortet Benachrichtigungen nicht", async () => {
    const notification = {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    };
    expect(await handleRpc("u1", notification)).toBeNull();
  });

  it("listet Werkzeuge mit JSON-Schema", async () => {
    const response = (await call("tools/list")) as {
      result: { tools: { name: string; inputSchema: { type: string } }[] };
    };
    const names = response.result.tools.map((tool) => tool.name);
    expect(names).toContain("time_entry_create");
    expect(names).toContain("timer_stop");
    expect(names).toContain("trips_list");
    expect(names).toContain("trip_classify");
    for (const tool of response.result.tools) {
      expect(tool.inputSchema.type).toBe("object");
    }
  });

  it("listet Abwesenheiten ganztägig ohne Uhrzeit und Minuten (RWT-24)", async () => {
    const base = {
      kind: "work",
      date: "2026-12-30",
      title: null,
      notes: null,
      projectPath: null,
      billingStatus: null,
      source: "TIMEWARP",
    };
    service.listEntries.mockResolvedValueOnce([
      {
        ...base,
        id: "v1",
        type: "VACATION",
        start: "2026-12-30T07:00:00.000Z",
        end: "2026-12-30T15:00:00.000Z",
        minutes: 0,
        allDay: true,
        dayShare: 1,
      },
      {
        ...base,
        id: "w1",
        type: "WORK",
        start: "2026-12-30T16:00:00.000Z",
        end: "2026-12-30T17:00:00.000Z",
        minutes: 60,
        allDay: false,
        dayShare: null,
      },
    ] as never);
    const response = (await call("tools/call", {
      name: "time_entries_list",
      arguments: { from: "2026-12-30", to: "2026-12-30" },
    })) as { result: { content: { text: string }[] } };
    const listed = JSON.parse(response.result.content[0].text);
    expect(listed[0]).toMatchObject({
      type: "VACATION",
      allDay: true,
      dayShare: 1,
      minutes: 0,
      start: null,
      end: null,
    });
    expect(listed[1]).toMatchObject({
      allDay: false,
      minutes: 60,
      start: "2026-12-30T16:00:00.000Z",
    });
  });

  it("ruft Werkzeuge mit geprüften Argumenten auf", async () => {
    await call("tools/call", {
      name: "time_entries_list",
      arguments: { from: "2026-01-05", to: "2026-01-06" },
    });
    expect(service.listEntries).toHaveBeenCalledWith(
      "u1",
      "2026-01-05",
      "2026-01-06",
    );

    await call("tools/call", {
      name: "time_entry_create",
      arguments: {
        start: "2026-01-05T09:00:00+01:00",
        end: "2026-01-05T10:00:00+01:00",
        projectPath: "Work▸A",
      },
    });
    expect(service.createEntry).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ projectPath: "Work ▸ A", title: null }),
    );
  });

  it("liest und ersetzt den Kontext", async () => {
    const read = (await call("tools/call", {
      name: "context_read",
      arguments: {},
    })) as { result: { content: { text: string }[] } };
    expect(read.result.content[0].text).toContain("# Regeln");

    await call("tools/call", {
      name: "context_write",
      arguments: { content: "# Neu" },
    });
    expect(context.setAgentContext).toHaveBeenCalledWith("u1", "# Neu");

    const tooLong = (await call("tools/call", {
      name: "context_write",
      arguments: { content: "x".repeat(20_001) },
    })) as { result: { isError: boolean } };
    expect(tooLong.result.isError).toBe(true);
    expect(context.setAgentContext).toHaveBeenCalledTimes(1);
  });

  it("liefert Git-Aktivität für Tage oder Zeitpunkte", async () => {
    const response = (await call("tools/call", {
      name: "git_activity",
      arguments: { from: "2026-12-07", to: "2026-12-08", ticket: "13769" },
    })) as { result: { isError: boolean; content: { text: string }[] } };
    expect(git.gitActivity).toHaveBeenCalledWith("u1", {
      from: "2026-12-07",
      to: "2026-12-08",
      ticket: "13769",
    });
    expect(response.result.isError).toBe(false);
    expect(response.result.content[0].text).toContain("collectorLastSeen");

    const invalid = (await call("tools/call", {
      name: "git_activity",
      arguments: { from: "gestern", to: "heute" },
    })) as { result: { isError: boolean } };
    expect(invalid.result.isError).toBe(true);
    expect(git.gitActivity).toHaveBeenCalledTimes(1);
  });

  it("listet und korrigiert Reisen fürs Tages-Review", async () => {
    await call("tools/call", {
      name: "trips_list",
      arguments: { from: "2026-12-15", to: "2026-12-15" },
    });
    expect(trips.listTrips).toHaveBeenCalledWith(
      "u1",
      "2026-12-15",
      "2026-12-15",
    );

    await call("tools/call", {
      name: "trip_classify",
      arguments: { id: "t1", purpose: "personal", mode: "train" },
    });
    expect(trips.updateTrip).toHaveBeenCalledWith("u1", "t1", {
      purpose: "personal",
      mode: "train",
    });

    const empty = (await call("tools/call", {
      name: "trip_classify",
      arguments: { id: "t1" },
    })) as { result: { isError: boolean } };
    expect(empty.result.isError).toBe(true);
    const wrong = (await call("tools/call", {
      name: "trip_classify",
      arguments: { id: "t1", mode: "bike" },
    })) as { result: { isError: boolean } };
    expect(wrong.result.isError).toBe(true);
    expect(trips.updateTrip).toHaveBeenCalledTimes(1);
  });

  it("meldet ungültige Argumente als Werkzeugfehler", async () => {
    const response = (await call("tools/call", {
      name: "time_entry_create",
      arguments: { start: "gestern" },
    })) as { result: { isError: boolean } };
    expect(response.result.isError).toBe(true);
    expect(service.createEntry).not.toHaveBeenCalled();
  });

  it("lehnt unbekannte Methoden ab", async () => {
    const response = (await call("resources/list")) as {
      error: { code: number };
    };
    expect(response.error.code).toBe(-32601);
  });
});
