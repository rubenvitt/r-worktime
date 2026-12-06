import { redirect } from "next/navigation";
import { PageContainer } from "@/components/app/page-container";
import { AreaView } from "@/components/life/area-view";
import { auth } from "@/lib/auth";
import { berlinTodayKey, isDateKey } from "@/lib/dates";

export default async function LifeAreaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ date?: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const { id } = await params;
  const { date } = await searchParams;
  const day = date && isDateKey(date) ? date : berlinTodayKey();

  return (
    <PageContainer>
      <AreaView areaId={id} day={day} />
    </PageContainer>
  );
}
