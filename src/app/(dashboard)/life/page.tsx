import { redirect } from "next/navigation";
import { lifeWeekHref } from "@/components/life/life-links";
import { berlinTodayKey, isoWeekOf } from "@/lib/dates";

export default function LifePage() {
  redirect(lifeWeekHref(isoWeekOf(berlinTodayKey())));
}
