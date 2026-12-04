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
    for (const tool of response.result.tools) {
      expect(tool.inputSchema.type).toBe("object");
    }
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
