"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateEntryDependentQueries } from "@/components/app/query-invalidation";
import type { ActivityBlock } from "@/lib/tracking/activity-blocks";
import type { GoalWeek } from "@/lib/tracking/life-stats";
import type { CaptureRuleInfo } from "@/services/capture-rule.service";
import type { EntrySuggestion } from "@/services/entry-suggestion.service";
import type {
  AreaStats,
  LifeInsights,
  LifeWeekView,
} from "@/services/life.service";
import type { LifeAreaInfo } from "@/services/life-area.service";
import type { LifeReviewView } from "@/services/life-review.service";
import type {
  ProjectPatch,
  UpdateProjectResult,
} from "@/services/project.service";
import type {
  ProjectInfo,
  RunningTimerView,
  SavedEntry,
  TrackedEntry,
} from "@/services/tracking.service";

const TRACKING_KEY = ["tracking"] as const;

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

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
});

export function useTimer() {
  return useQuery({
    queryKey: [...TRACKING_KEY, "timer"],
    queryFn: () => request<RunningTimerView | null>("/api/tracking/timer"),
    refetchInterval: 60_000,
  });
}

export function useDayEntries(day: string) {
  return useQuery({
    queryKey: [...TRACKING_KEY, "entries", day],
    queryFn: () =>
      request<TrackedEntry[]>(`/api/tracking/entries?from=${day}&to=${day}`),
  });
}

export function useProjects({ includeArchived = false } = {}) {
  return useQuery({
    queryKey: [...TRACKING_KEY, "projects", includeArchived],
    queryFn: () =>
      request<ProjectInfo[]>(
        `/api/tracking/projects${includeArchived ? "?archived=1" : ""}`,
      ),
  });
}

export function useAreas({ includeArchived = false } = {}) {
  return useQuery({
    queryKey: [...TRACKING_KEY, "areas", includeArchived],
    queryFn: () =>
      request<LifeAreaInfo[]>(
        `/api/tracking/areas${includeArchived ? "?archived=1" : ""}`,
      ),
  });
}

/** Zunder-Ziele der Woche, in der `day` liegt, mit Zügen und Ist-Zeit */
export function useLifeGoals(day: string) {
  return useQuery({
    queryKey: [...TRACKING_KEY, "life", "goals", day],
    staleTime: 0,
    queryFn: () => request<GoalWeek[]>(`/api/tracking/life/goals?date=${day}`),
  });
}

/** Lebenszeit der Woche, in der `day` liegt */
export function useLifeWeek(day: string) {
  return useQuery({
    queryKey: [...TRACKING_KEY, "life", day],
    // Einträge ändern sich auf vielen Seiten: beim Öffnen immer frisch laden
    staleTime: 0,
    queryFn: () => request<LifeWeekView>(`/api/tracking/life?date=${day}`),
  });
}

/** Jahresverlauf, vernachlässigte Bereiche und Muster bis zur Woche von `day` */
export function useLifeInsights(day: string) {
  return useQuery({
    queryKey: [...TRACKING_KEY, "life", "insights", day],
    staleTime: 0,
    queryFn: () =>
      request<LifeInsights>(`/api/tracking/life/insights?date=${day}`),
  });
}

/** KI-Rückblick der Woche; der Server speichert ihn und schreibt nur bei Bedarf neu */
export function useLifeReview(day: string) {
  return useQuery({
    queryKey: [...TRACKING_KEY, "life", "review", day],
    retry: false,
    queryFn: () =>
      request<LifeReviewView | null>(`/api/tracking/life/review?date=${day}`),
  });
}

/** Verlauf eines Bereichs bis zur Woche von `day`; "none" = ohne Bereich */
export function useAreaStats(areaId: string, day: string) {
  return useQuery({
    queryKey: [...TRACKING_KEY, "life", "area", areaId, day],
    staleTime: 0,
    queryFn: () =>
      request<AreaStats>(
        `/api/tracking/life/areas/${encodeURIComponent(areaId)}?date=${day}`,
      ),
  });
}

/** Ein neues Projekt hat noch keine Einträge: nur die Projektliste neu laden. */
export function useCreateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      parentId?: string | null;
      color?: string | null;
      areaId?: string | null;
    }) => request<ProjectInfo>("/api/tracking/projects", json("POST", input)),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: [...TRACKING_KEY, "projects"],
      }),
  });
}

export type ProjectUpdateInput = ProjectPatch & {
  id: string;
  confirm?: boolean;
};

export function useUpdateProject() {
  return useTrackingMutation(({ id, ...patch }: ProjectUpdateInput) =>
    request<UpdateProjectResult>(
      `/api/tracking/projects/${id}`,
      json("PATCH", patch),
    ),
  );
}

export function useActivityBlocks(day: string) {
  return useQuery({
    queryKey: [...TRACKING_KEY, "blocks", day],
    queryFn: () =>
      request<ActivityBlock[]>(`/api/tracking/activities/blocks?from=${day}`),
  });
}

export function useSuggestEntry() {
  return useMutation({
    mutationFn: (range: { start: string; end: string }) =>
      request<EntrySuggestion>("/api/tracking/suggest", json("POST", range)),
  });
}

/** Mutation, die danach Erfassung, Saldo und Berichte neu lädt. */
function useTrackingMutation<A, R>(fn: (args: A) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...TRACKING_KEY] });
      invalidateEntryDependentQueries(queryClient);
    },
  });
}

export interface EntryFormInput {
  start: string;
  end: string;
  title?: string | null;
  notes?: string | null;
  projectPath?: string | null;
}

export function useStartTimer() {
  return useTrackingMutation((input: Omit<EntryFormInput, "start" | "end">) =>
    request<{ warning: string | null }>(
      "/api/tracking/timer",
      json("POST", input),
    ),
  );
}

export function useStopTimer() {
  return useTrackingMutation((options?: { discard?: boolean }) =>
    request<{ entry: SavedEntry | null }>(
      options?.discard
        ? "/api/tracking/timer?discard=1"
        : "/api/tracking/timer",
      json("DELETE"),
    ),
  );
}

export function useCreateEntry() {
  return useTrackingMutation((input: EntryFormInput) =>
    request<SavedEntry>("/api/tracking/entries", json("POST", input)),
  );
}

export function useDeleteEntry() {
  return useTrackingMutation((id: string) =>
    request(`/api/tracking/entries/${id}`, json("DELETE")),
  );
}

export interface ApiTokenView {
  id: string;
  name: string;
  hint: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export function useWorkRoots() {
  return useQuery({
    queryKey: [...TRACKING_KEY, "settings"],
    queryFn: () =>
      request<{ workProjectRoots: string[]; aiSuggestions: boolean }>(
        "/api/tracking/settings",
      ),
  });
}

export function useApiTokens() {
  return useQuery({
    queryKey: [...TRACKING_KEY, "tokens"],
    queryFn: () => request<ApiTokenView[]>("/api/tracking/tokens"),
  });
}

export function useCreateApiToken() {
  return useTrackingMutation((name: string) =>
    request<ApiTokenView & { token: string }>(
      "/api/tracking/tokens",
      json("POST", { name }),
    ),
  );
}

export interface OAuthConnectionView {
  id: string;
  name: string;
  lastUsedAt: string | null;
}

export function useOAuthConnections() {
  return useQuery({
    queryKey: [...TRACKING_KEY, "oauth"],
    queryFn: () => request<OAuthConnectionView[]>("/api/oauth/connections"),
  });
}

export function useDisconnectOAuth() {
  return useTrackingMutation((id: string) =>
    request(`/api/oauth/connections/${id}`, json("DELETE")),
  );
}

export function useDeleteApiToken() {
  return useTrackingMutation((id: string) =>
    request(`/api/tracking/tokens/${id}`, json("DELETE")),
  );
}

export function useCaptureRules() {
  return useQuery({
    queryKey: [...TRACKING_KEY, "rules"],
    queryFn: () => request<CaptureRuleInfo[]>("/api/tracking/rules"),
  });
}

export function useSaveCaptureRule() {
  return useTrackingMutation(
    (input: Pick<CaptureRuleInfo, "kind" | "key" | "projectPath">) =>
      request<CaptureRuleInfo>("/api/tracking/rules", json("POST", input)),
  );
}

export function useDeleteCaptureRule() {
  return useTrackingMutation((id: string) =>
    request(`/api/tracking/rules/${id}`, json("DELETE")),
  );
}

export function useAgentContext() {
  return useQuery({
    queryKey: [...TRACKING_KEY, "context"],
    queryFn: () => request<{ content: string }>("/api/tracking/context"),
  });
}

export function useSaveAgentContext() {
  return useTrackingMutation((content: string) =>
    request<{ content: string }>(
      "/api/tracking/context",
      json("PUT", { content }),
    ),
  );
}
