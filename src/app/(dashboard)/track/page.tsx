import { TrackView } from "@/components/track/track-view";
import { isDateKey } from "@/lib/dates";

export default async function TrackPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const { date } = await searchParams;
  // key: ein neuer ?date= aus der Lebenszeit setzt den gewählten Tag zurück
  return (
    <TrackView
      key={date}
      initialDay={date && isDateKey(date) ? date : undefined}
    />
  );
}
