"use client";

import { useCallback, useState } from "react";
import { PageContainer } from "@/components/app/page-container";
import { PageHeader } from "@/components/app/page-header";
import { SettingsNav } from "@/components/app/settings-nav";
import {
  PhonePanel,
  PlacesPanel,
  SkodaPanel,
  TravelProjectsPanel,
  TripsPanel,
} from "@/components/travel/travel-settings";
import type { TravelPlace } from "@/components/travel/use-travel";

export default function TravelSettingsPage() {
  // Ort, der aus einer Fahrt übernommen wurde und in der Ortsliste landen soll
  const [pending, setPending] = useState<TravelPlace | null>(null);
  const clearPending = useCallback(() => setPending(null), []);

  return (
    <PageContainer width="form">
      <PageHeader
        title="Reisen"
        description="Fahrten erkennen und ohne Knopfdruck als Reisezeit buchen."
        toolbar={<SettingsNav />}
      />
      <div className="space-y-6">
        <SkodaPanel />
        <PhonePanel />
        <PlacesPanel pending={pending} onPendingUsed={clearPending} />
        <TravelProjectsPanel />
        <TripsPanel onUsePlace={setPending} />
      </div>
    </PageContainer>
  );
}
