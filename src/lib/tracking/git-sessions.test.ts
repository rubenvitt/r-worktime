import { describe, expect, it } from "vitest";
import { buildSessions, type GitEventRow } from "./git-sessions";

const at = (time: string) => new Date(`2026-12-07T${time}:00+01:00`);

function event(
  time: string,
  type: GitEventRow["type"],
  branch: string | null,
  extra: Partial<GitEventRow> = {},
): GitEventRow {
  return {
    type,
    occurredAt: at(time),
    repo: "t4f-landingpage",
    repoPath: "sew/t4f-landingpage",
    branch,
    ticket: null,
    sha: type === "commit" ? `${time.replace(":", "")}abcdef0123` : null,
    subject: type === "commit" ? `commit ${time}` : null,
    isMerge: false,
    project: null,
    ...extra,
  };
}

const TICKET = "feature/13769-redis-abloesen";
const NOW = at("23:00");
const sessionsOf = (events: GitEventRow[]) => buildSessions(events, NOW);

describe("buildSessions", () => {
  it("fasst Checkout und Commits eines Branches zu einer Sitzung zusammen", () => {
    const sessions = sessionsOf([
      event("07:34", "checkout", TICKET, { ticket: "13769", project: "SEW" }),
      event("08:52", "commit", TICKET, { ticket: "13769", project: "SEW" }),
      event("09:40", "commit", TICKET, { ticket: "13769", project: "SEW" }),
    ]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      start: at("07:34"),
      end: at("09:40"),
      repo: "t4f-landingpage",
      branch: TICKET,
      ticket: "13769",
      project: "SEW",
    });
    expect(sessions[0].commits.map((commit) => commit.subject)).toEqual([
      "commit 08:52",
      "commit 09:40",
    ]);
    expect(sessions[0].commits[0].sha).toBe("0852abc");
  });

  it("endet am Checkout auf einen anderen Branch", () => {
    const sessions = sessionsOf([
      event("09:00", "checkout", TICKET),
      event("09:30", "commit", TICKET),
      event("10:15", "checkout", "main"),
      event("10:20", "commit", "main"),
    ]);
    expect(sessions.map((s) => [s.branch, s.start, s.end])).toEqual([
      [TICKET, at("09:00"), at("10:15")],
      ["main", at("10:15"), at("10:20")],
    ]);
  });

  it("Checkout ohne Commits reicht bis zum nächsten Checkout", () => {
    const sessions = sessionsOf([
      event("09:00", "checkout", TICKET),
      event("10:15", "checkout", "main"),
    ]);
    expect(sessions[0]).toMatchObject({
      branch: TICKET,
      start: at("09:00"),
      end: at("10:15"),
      commits: [],
    });
  });

  it("mehr als 90 Minuten ohne Ereignis teilen die Sitzung", () => {
    const sessions = sessionsOf([
      event("08:00", "commit", TICKET),
      event("09:30", "commit", TICKET),
      event("11:01", "commit", TICKET),
    ]);
    expect(sessions.map((s) => [s.start, s.end])).toEqual([
      [at("08:00"), at("09:30")],
      [at("11:01"), at("11:01")],
    ]);
  });

  it("nach einem Checkout ohne Folgeereignis gelten höchstens 90 Minuten", () => {
    const sessions = sessionsOf([
      event("09:00", "checkout", TICKET),
      event("13:00", "checkout", "main"),
    ]);
    expect(sessions.map((s) => [s.branch, s.start, s.end])).toEqual([
      [TICKET, at("09:00"), at("10:30")],
      ["main", at("13:00"), at("14:30")],
    ]);
  });

  it("die Annahme nach einem Checkout reicht nie über jetzt hinaus", () => {
    const sessions = buildSessions(
      [event("09:00", "checkout", TICKET)],
      at("09:20"),
    );
    expect(sessions[0]).toMatchObject({ start: at("09:00"), end: at("09:20") });
  });

  it("nach einem Commit verlängert ein später Checkout die Sitzung nicht", () => {
    const sessions = sessionsOf([
      event("09:00", "checkout", TICKET),
      event("09:30", "commit", TICKET),
      event("13:00", "checkout", "main"),
    ]);
    expect(sessions[0]).toMatchObject({ start: at("09:00"), end: at("09:30") });
  });

  it("Checkout ohne Branch (losgelöster HEAD) beendet nur", () => {
    const sessions = sessionsOf([
      event("09:00", "commit", TICKET),
      event("09:10", "checkout", null),
      event("09:20", "checkout", TICKET),
    ]);
    expect(sessions.map((s) => [s.branch, s.start, s.end])).toEqual([
      [TICKET, at("09:00"), at("09:10")],
      [TICKET, at("09:20"), at("10:50")],
    ]);
  });

  it("Repos bilden unabhängige Sitzungen, sortiert nach Beginn", () => {
    const other = { repo: "infra", repoPath: "sew/infra" };
    const sessions = sessionsOf([
      event("09:00", "commit", TICKET),
      event("09:10", "commit", "main", other),
      event("09:20", "commit", TICKET),
    ]);
    expect(sessions.map((s) => [s.repo, s.start, s.end])).toEqual([
      ["t4f-landingpage", at("09:00"), at("09:20")],
      ["infra", at("09:10"), at("09:10")],
    ]);
  });

  it("nimmt das häufigste Ticket und zeigt abweichende am Commit", () => {
    const sessions = sessionsOf([
      event("09:00", "commit", "main", { ticket: "11111" }),
      event("09:10", "commit", "main", { ticket: "22222" }),
      event("09:20", "commit", "main", { ticket: "22222" }),
      event("09:30", "commit", "main"),
    ]);
    expect(sessions[0].ticket).toBe("22222");
    expect(sessions[0].commits.map((commit) => commit.ticket)).toEqual([
      "11111",
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("sortiert unsortierte Eingaben und markiert Merges", () => {
    const sessions = sessionsOf([
      event("09:30", "commit", "main", { isMerge: true }),
      event("09:00", "commit", "main"),
    ]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].commits.map((commit) => commit.isMerge)).toEqual([
      undefined,
      true,
    ]);
  });
});
