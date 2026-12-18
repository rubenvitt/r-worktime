"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateEntryDependentQueries } from "@/components/app/query-invalidation";
import type { PublicSkodaStatus } from "@/services/skoda-sync.service";
import type { TripView } from "@/services/trip.service";

export const TRAVEL_KEY = ["travel"] as const;

export interface TravelPlace {
  id?: string;
  name: string;
  kind: "home" | "work";
  latitude: number;
  longitude: number;
  radiusM: number;
}

export interface TravelSettings {
  workProjectPath: string;
  personalProjectPath: string;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) {
    throw new Error(
      body?.error ?? `Anfrage fehlgeschlagen (HTTP ${response.status})`,
    );
  }
  return body.data as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

export function useSkodaStatus() {
  return useQuery({
    queryKey: [...TRAVEL_KEY, "skoda"],
    queryFn: () => request<PublicSkodaStatus>("/api/travel/skoda"),
    refetchInterval: (query) => (query.state.data?.running ? 3_000 : 60_000),
  });
}

function useTravelMutation<I, T>(fn: (input: I) => Promise<T>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...TRAVEL_KEY] });
      invalidateEntryDependentQueries(queryClient);
    },
  });
}

export function useConnectSkoda() {
  return useTravelMutation((input: { email: string; password: string }) =>
    request<PublicSkodaStatus>("/api/travel/skoda", json("POST", input)),
  );
}

export function useSetSkodaSync() {
  return useTravelMutation((syncEnabled: boolean) =>
    request<PublicSkodaStatus>(
      "/api/travel/skoda",
      json("PATCH", { syncEnabled }),
    ),
  );
}

export function useDisconnectSkoda() {
  return useTravelMutation(() =>
    request<PublicSkodaStatus>("/api/travel/skoda", { method: "DELETE" }),
  );
}

export function useRunSkodaSync() {
  return useTravelMutation(() =>
    request<PublicSkodaStatus>("/api/travel/skoda/sync", { method: "POST" }),
  );
}

export function useTravelPlaces() {
  return useQuery({
    queryKey: [...TRAVEL_KEY, "places"],
    queryFn: () => request<TravelPlace[]>("/api/tracking/travel-places"),
  });
}

export function useSaveTravelPlaces() {
  return useTravelMutation((places: TravelPlace[]) =>
    request<TravelPlace[]>(
      "/api/tracking/travel-places",
      json("PUT", {
        places: places.map(({ id: _id, ...place }) => place),
      }),
    ),
  );
}

export function useTravelSettings() {
  return useQuery({
    queryKey: [...TRAVEL_KEY, "settings"],
    queryFn: () => request<TravelSettings>("/api/travel/settings"),
  });
}

export function useSaveTravelSettings() {
  return useTravelMutation((input: TravelSettings) =>
    request<TravelSettings>("/api/travel/settings", json("PUT", input)),
  );
}

export function useTrips(from: string, to: string) {
  return useQuery({
    queryKey: [...TRAVEL_KEY, "trips", from, to],
    queryFn: () =>
      request<TripView[]>(`/api/tracking/trips?from=${from}&to=${to}`),
  });
}

export function useUpdateTrip() {
  return useTravelMutation(
    ({
      id,
      ...patch
    }: {
      id: string;
      purpose?: TripView["purpose"];
      mode?: TripView["mode"];
    }) => request<TripView>(`/api/tracking/trips/${id}`, json("PATCH", patch)),
  );
}

export interface MovementDevice {
  device: string;
  lastPointAt: string | null;
  pointsLast24h: number;
}

export function useMovementDevices() {
  return useQuery({
    queryKey: [...TRAVEL_KEY, "devices"],
    queryFn: () => request<MovementDevice[]>("/api/tracking/movement/devices"),
    refetchInterval: 60_000,
  });
}
