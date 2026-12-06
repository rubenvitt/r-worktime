import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/services/overtime.service", () => ({
  overtimeService: { invalidateCache: vi.fn() },
}));

import {
  normalizeProjectPath,
  previewMoves,
  projectedRoots,
  renamed,
} from "./project.service";

describe("Projektpfade", () => {
  it("normalisiert Schreibweisen", () => {
    expect(normalizeProjectPath(" Hobby▸Garten ▸  Beete ")).toBe(
      "Hobby ▸ Garten ▸ Beete",
    );
  });

  it("benennt nur den Teilbaum um, segmentweise", () => {
    expect(renamed("A ▸ B ▸ C", "A ▸ B", "X")).toBe("X ▸ C");
    expect(renamed("A ▸ B", "A ▸ B", "X")).toBe("X");
    expect(renamed("A ▸ Bär", "A ▸ B", "X")).toBe("A ▸ Bär");
  });
});

describe("projectedRoots", () => {
  it("zieht Wurzeln mit, setzt und entfernt das Projekt", () => {
    expect(projectedRoots(["A ▸ B", "K"], "A", "Z", false, false)).toEqual([
      "Z ▸ B",
      "K",
    ]);
    expect(projectedRoots(["K"], "A", "A", false, true)).toEqual(["K", "A"]);
    expect(projectedRoots(["A", "K"], "A", "A", true, false)).toEqual(["K"]);
    expect(projectedRoots(["A"], "A", "A", true, false)).toEqual([]);
  });
});

describe("previewMoves", () => {
  it("zählt nur Einträge, die die Tabelle wechseln", () => {
    const preview = previewMoves(
      [
        { id: "1", table: "personal", projectPath: "A ▸ B", duration: 1.5 },
        { id: "2", table: "work", projectPath: "A", duration: 2 },
        { id: "3", table: "work", projectPath: "A ▸ C", duration: 0.25 },
      ],
      "A",
      "K ▸ A",
      ["K ▸ A ▸ B"],
    );
    // nach dem Umbenennen: 1 liegt unter der Wurzel, 2 und 3 nicht mehr
    expect(preview).toEqual({
      toWork: { count: 1, hours: 1.5 },
      toPersonal: { count: 2, hours: 2.25 },
    });
  });
});
