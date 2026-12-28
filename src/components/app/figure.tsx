"use client";

import {
  Basket,
  Dish,
  Drawer,
  Format,
  Hub,
  Lockers,
  Plot,
  Plug,
  Rail,
  Router,
  Sieve,
  Terminal,
  Terrain,
} from "@lucasmarkes/hairline/react";
import { cn } from "@/lib/utils";

/**
 * Linienfiguren für große Leerzustände, aus hairline (MIT, © Lucas Marques,
 * https://hairline.lucasmarkes.com). Die Bibliothek braucht das DOM: Auf dem
 * Server rendert eine Figur nur eine leere Box im Seitenverhältnis 5:4, die
 * Zeichnung entsteht im Browser. Farben kommen über `--hairline-*` aus dem
 * Theme (globals.css), reduzierte Bewegung behandelt die Bibliothek selbst.
 */
const FIGURES = {
  basket: { Component: Basket, label: "Ein leerer Drahtkorb" },
  dish: {
    Component: Dish,
    label: "Eine Antennenschüssel, die nach Reisen sucht",
  },
  drawer: { Component: Drawer, label: "Eine leere Schublade" },
  format: {
    Component: Format,
    label: "Zeilen, die sich ordentlich ausrichten",
  },
  hub: { Component: Hub, label: "Ein Knoten mit leeren Kacheln ringsum" },
  lockers: {
    Component: Lockers,
    label: "Eine Reihe geschlossener Schließfächer",
  },
  plot: { Component: Plot, label: "Ein Balkendiagramm ohne Balken" },
  plug: {
    Component: Plug,
    label: "Ein Stecker, der noch nicht in der Steckdose steckt",
  },
  rail: { Component: Rail, label: "Eine Kleiderstange mit leeren Bügeln" },
  router: { Component: Router, label: "Ein Router, noch ohne Verbindung" },
  sieve: { Component: Sieve, label: "Siebe, in denen nichts hängen bleibt" },
  terminal: { Component: Terminal, label: "Ein Terminal ohne Ausgabe" },
  terrain: { Component: Terrain, label: "Eine flache Ebene aus Säulen" },
} as const;

export type FigureName = keyof typeof FIGURES;

export function Figure({
  name,
  label,
  className,
}: {
  name: FigureName;
  /** Ersetzt die deutsche Standardbeschreibung der Figur. */
  label?: string;
  className?: string;
}) {
  const { Component, label: fallback } = FIGURES[name];
  return (
    <Component
      aria-label={label ?? fallback}
      intensity={0.4}
      className={cn("hairline-figure", className)}
    />
  );
}
