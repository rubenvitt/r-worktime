import {
  CalendarRange,
  ChartColumn,
  CircleAlert,
  FileText,
  Hourglass,
  LayoutGrid,
  List,
  type LucideIcon,
  Palmtree,
  Scale,
  Settings,
  Timer,
} from "lucide-react";
import { berlinTodayKey, isoWeekOf } from "@/lib/dates";

export type NavKey =
  | "life"
  | "overview"
  | "week"
  | "track"
  | "timesheet"
  | "problems"
  | "overtime"
  | "reports"
  | "vacation"
  | "entries"
  | "settings";

export const ACTIVE_RULES: ReadonlyArray<readonly [RegExp, NavKey]> = [
  [/^\/life(\/|$)/, "life"],
  [/^\/dashboard(\/|$)/, "overview"],
  [/^\/(week|statistics)(\/|$)/, "week"],
  [/^\/track(\/|$)/, "track"],
  [/^\/timesheet(\/|$)/, "timesheet"],
  [/^\/problems(\/|$)/, "problems"],
  [/^\/overtime(\/|$)/, "overtime"],
  [/^\/reports(\/|$)/, "reports"],
  [/^\/vacation(\/|$)/, "vacation"],
  [/^\/entries(\/|$)/, "entries"],
  [/^\/(settings|upload)(\/|$)/, "settings"],
];

/** Erste passende Regel; höchstens ein aktiver Eintrag. */
export function activeNavKey(pathname: string): NavKey | null {
  for (const [pattern, key] of ACTIVE_RULES) {
    if (pattern.test(pathname)) return key;
  }
  return null;
}

/** Aktuelle ISO-Woche (Berliner Kalendertag): `/week/{isoYear}/{isoWeek}` */
export function currentWeekHref(now: Date = new Date()): string {
  const { year, week } = isoWeekOf(berlinTodayKey(now));
  return `/week/${year}/${week}`;
}

export const NAV_GROUPS = ["Leben", "Arbeit"] as const;
export type NavGroup = (typeof NAV_GROUPS)[number];

export interface NavItem {
  key: NavKey;
  label: string;
  shortLabel?: string;
  href: string | (() => string);
  icon: LucideIcon;
  shortcut?: string;
  group?: NavGroup;
}

export const NAV_ITEMS: NavItem[] = [
  {
    key: "life",
    label: "Lebenszeit",
    shortLabel: "Leben",
    href: "/life",
    icon: Hourglass,
    shortcut: "g z",
    group: "Leben",
  },
  {
    key: "overview",
    label: "Übersicht",
    href: "/dashboard",
    icon: LayoutGrid,
    shortcut: "g h",
    group: "Arbeit",
  },
  {
    key: "week",
    label: "Woche",
    href: () => currentWeekHref(),
    icon: CalendarRange,
    shortcut: "g w",
    group: "Arbeit",
  },
  {
    key: "track",
    label: "Erfassen",
    href: "/track",
    icon: Timer,
    shortcut: "g r",
    group: "Leben",
  },
  {
    key: "timesheet",
    label: "Stundenzettel",
    shortLabel: "Zettel",
    href: "/timesheet",
    icon: FileText,
    shortcut: "g s",
    group: "Arbeit",
  },
  {
    key: "problems",
    label: "Probleme",
    href: "/problems",
    icon: CircleAlert,
    shortcut: "g p",
    group: "Arbeit",
  },
  {
    key: "overtime",
    label: "Überstunden",
    shortLabel: "Saldo",
    href: "/overtime",
    icon: Scale,
    shortcut: "g u",
    group: "Arbeit",
  },
  {
    key: "reports",
    label: "Berichte",
    href: "/reports",
    icon: ChartColumn,
    shortcut: "g b",
    group: "Arbeit",
  },
  {
    key: "vacation",
    label: "Urlaubsplaner",
    shortLabel: "Urlaub",
    href: "/vacation",
    icon: Palmtree,
    shortcut: "g l",
    group: "Arbeit",
  },
  {
    key: "entries",
    label: "Zeiteinträge",
    href: "/entries",
    icon: List,
    shortcut: "g e",
    group: "Arbeit",
  },
  {
    key: "settings",
    label: "Einstellungen",
    href: "/settings",
    icon: Settings,
    shortcut: "g ,",
  },
];

export function resolveHref(item: NavItem): string {
  return typeof item.href === "function" ? item.href() : item.href;
}

export function navItem(key: NavKey): NavItem {
  const item = NAV_ITEMS.find((i) => i.key === key);
  if (!item) throw new Error(`Unbekannter Navigationseintrag: ${key}`);
  return item;
}
