import { describe, expect, it } from "vitest";
import {
  areaOfPath,
  areaSections,
  creatablePath,
  type PickerProject,
  parseQuery,
  recentProjects,
  searchProjects,
  treeRows,
} from "./project-tree";

function project(
  id: string,
  path: string,
  parentId: string | null,
  lastUsedAt: string | null = null,
): PickerProject {
  return {
    id,
    parentId,
    path,
    name: path.split(" ▸ ").at(-1) ?? path,
    kind: path.startsWith("Work") ? "work" : "personal",
    work: path === "Work",
    color: null,
    archived: false,
    lastUsedAt,
    areaId: null,
    ownAreaId: null,
  };
}

const PROJECTS = [
  project("w", "Work", null),
  project("k", "Work ▸ Kunden", "w"),
  project("kb", "Work ▸ Kunden ▸ Bäckerei", "k", "2026-03-02T08:00:00Z"),
  project("ka", "Work ▸ Kunden ▸ Agentur", "k", "2026-03-05T08:00:00Z"),
  project("h", "Hobby", null),
  project("g", "Hobby ▸ Garten", "h", "2026-03-04T08:00:00Z"),
];

describe("treeRows", () => {
  it("ordnet Eltern vor Kinder, Geschwister nach Name", () => {
    expect(
      treeRows(PROJECTS).map((r) => `${r.depth}:${r.project.name}`),
    ).toEqual([
      "0:Hobby",
      "1:Garten",
      "0:Work",
      "1:Kunden",
      "2:Agentur",
      "2:Bäckerei",
    ]);
  });

  it("zeigt Kinder ausgeblendeter Eltern als Wurzel", () => {
    const rows = treeRows(PROJECTS.filter((p) => p.id !== "h"));
    expect(rows.find((r) => r.project.id === "g")?.depth).toBe(0);
  });
});

describe("recentProjects", () => {
  it("liefert die jüngsten zuerst", () => {
    expect(recentProjects(PROJECTS, 2).map((p) => p.id)).toEqual(["ka", "g"]);
  });
});

describe("Suche", () => {
  it("findet ohne Akzente und Namensanfänge zuerst", () => {
    const parsed = parseQuery("back", PROJECTS);
    expect(searchProjects(PROJECTS, parsed).map((p) => p.id)).toEqual(["kb"]);
    const ku = searchProjects(PROJECTS, parseQuery("ku", PROJECTS));
    expect(ku[0].id).toBe("k");
  });

  it("sucht mit Eltern nur darunter und schlägt Anlegen vor", () => {
    const parsed = parseQuery("work / kunden / neu", PROJECTS);
    expect(parsed.parent?.id).toBe("k");
    expect(searchProjects(PROJECTS, parsed)).toEqual([]);
    expect(creatablePath(parsed, PROJECTS)).toBe("Work ▸ Kunden ▸ neu");
  });

  it("findet Eltern auch über das Pfadende", () => {
    const parsed = parseQuery("kunden / neu", PROJECTS);
    expect(parsed.parent?.id).toBe("k");
    expect(creatablePath(parsed, PROJECTS)).toBe("Work ▸ Kunden ▸ neu");
  });

  it("legt nichts an, was es schon gibt oder unter unbekannten Eltern", () => {
    expect(creatablePath(parseQuery("hobby", PROJECTS), PROJECTS)).toBeNull();
    const unknown = parseQuery("Gibtsnicht ▸ X", PROJECTS);
    expect(unknown.unknownParent).toBe("Gibtsnicht");
    expect(creatablePath(unknown, PROJECTS)).toBeNull();
    expect(creatablePath(parseQuery("Sport", PROJECTS), PROJECTS)).toBe(
      "Sport",
    );
  });
});

describe("areaSections", () => {
  const areas = [
    { id: "b", name: "Sport", sort: 1, archived: false },
    { id: "a", name: "Arbeit", sort: 0, archived: false },
    { id: "x", name: "Leer", sort: 2, archived: false },
  ];
  const tree = [
    { ...project("w", "Work", null), areaId: "a" },
    { ...project("k", "Work ▸ Kunden", "w"), areaId: "a" },
    { ...project("s", "Laufen", null), areaId: "b" },
    { ...project("o", "Offen", null), areaId: null },
    { ...project("g", "Gelöscht", null), areaId: "weg" },
  ];

  it("gruppiert nach Bereich in Zunder-Reihenfolge, ohne Bereich zuletzt", () => {
    const sections = areaSections(tree, areas);
    expect(sections.map((s) => s.area?.name ?? null)).toEqual([
      "Arbeit",
      "Sport",
      null,
    ]);
    expect(sections[0].rows.map((r) => [r.project.id, r.depth])).toEqual([
      ["w", 0],
      ["k", 1],
    ]);
    // Unbekannter Bereich landet bei „ohne Bereich“
    expect(sections[2].rows.map((r) => r.project.id)).toEqual(["g", "o"]);
  });

  it("stellt ein Unterprojekt mit eigenem Bereich in dessen Abschnitt oben", () => {
    const nested = [
      project("w", "Work", null),
      { ...project("k", "Work ▸ Kunden", "w"), areaId: "a" },
      { ...project("kb", "Work ▸ Kunden ▸ Bäckerei", "k"), areaId: "a" },
    ];
    const sections = areaSections(nested, areas);
    expect(
      sections.map((s) => [
        s.area?.name ?? null,
        s.rows.map((r) => [r.project.id, r.depth]),
      ]),
    ).toEqual([
      [
        "Arbeit",
        [
          ["k", 0],
          ["kb", 1],
        ],
      ],
      [null, [["w", 0]]],
    ]);
  });
});

describe("areaOfPath", () => {
  const areas = new Map([
    ["Work", "w"],
    ["Work ▸ Kunden", "k"],
  ]);

  it("nimmt den tiefsten Vorfahren mit Bereich", () => {
    expect(areaOfPath("Work ▸ Kunden ▸ Bäckerei", areas)).toBe("k");
    expect(areaOfPath("Work ▸ Intern", areas)).toBe("w");
    expect(areaOfPath("Work", areas)).toBe("w");
  });

  it("vergleicht ganze Segmente", () => {
    expect(areaOfPath("Workshop", areas)).toBeNull();
    expect(areaOfPath("Work ▸ Kunden A", areas)).toBe("w");
    expect(areaOfPath(null, areas)).toBeNull();
  });
});
