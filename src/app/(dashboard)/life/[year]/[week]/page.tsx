import { redirect } from "next/navigation";
import { PageContainer } from "@/components/app/page-container";
import { LifeWeekView } from "@/components/life/life-week-view";
import { auth } from "@/lib/auth";
import { isValidIsoWeek } from "@/lib/dates";

export default async function LifeWeekPage({
  params,
}: {
  params: Promise<{ year: string; week: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const { year: yearParam, week: weekParam } = await params;
  const year = parseInt(yearParam, 10);
  const week = parseInt(weekParam, 10);
  if (!isValidIsoWeek(year, week)) redirect("/life");

  return (
    <PageContainer>
      <LifeWeekView year={year} week={week} />
    </PageContainer>
  );
}
