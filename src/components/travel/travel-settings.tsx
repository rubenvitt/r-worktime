"use client";

import {
  Car,
  CircleAlert,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/app/empty-state";
import { Panel, PanelBody, PanelHeader } from "@/components/app/panel";
import { StatusBadge, type Tone } from "@/components/app/status-badge";
import { useProjects } from "@/components/tracking/use-tracking";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { berlinTodayKey, shiftDateKey } from "@/lib/dates";
import {
  formatDateShort,
  formatTimeRange,
  formatTimestamp,
} from "@/lib/format";
import { shortPlaceName } from "@/lib/travel/trip-rules";
import type { TripView } from "@/services/trip.service";
import {
  type TravelPlace,
  useConnectSkoda,
  useDisconnectSkoda,
  useMovementDevices,
  useRunSkodaSync,
  useSaveTravelPlaces,
  useSaveTravelSettings,
  useSetSkodaSync,
  useSkodaStatus,
  useTravelPlaces,
  useTravelSettings,
  useTrips,
  useUpdateTrip,
} from "./use-travel";

const TRIP_DAYS = 14;

/* ---------------------------------------------------------------- Skoda */

export function SkodaPanel() {
  const { data: status } = useSkodaStatus();
  const connect = useConnectSkoda();
  const disconnect = useDisconnectSkoda();
  const runSync = useRunSkodaSync();
  const setSync = useSetSkodaSync();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  if (!status) return null;
  const showForm = !status.connected || status.needsLogin;

  const handleConnect = (event: FormEvent) => {
    event.preventDefault();
    connect.mutate(
      { email: email.trim() || status.email || "", password },
      {
        onSuccess: (result) => {
          setPassword("");
          toast.success(
            `Verbunden: ${result.vehicles.map((vehicle) => vehicle.name).join(", ") || "kein Fahrzeug gefunden"}`,
          );
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };

  const stats = status.lastSyncStats;

  return (
    <Panel aria-labelledby="skoda-title">
      <PanelHeader
        title={<span id="skoda-title">Skoda</span>}
        actions={
          status.connected && !status.needsLogin ? (
            <Button
              size="sm"
              variant="outline"
              disabled={runSync.isPending || status.running}
              onClick={() =>
                runSync.mutate(undefined, {
                  onSuccess: () => toast.success("Fahrten abgeholt"),
                  onError: (error) => toast.error(error.message),
                })
              }
            >
              {runSync.isPending || status.running ? (
                <Loader2 className="animate-spin" />
              ) : (
                <RefreshCw />
              )}
              Jetzt abholen
            </Button>
          ) : undefined
        }
      />
      <PanelBody className="space-y-4">
        <p className="max-w-prose text-[13px] text-muted-foreground">
          r-worktime holt alle 30 Minuten die Fahrten der letzten sieben Tage
          aus der MySkoda-App und bucht sie als Reisezeit. Dein Passwort geht
          nur einmal an Skoda; gespeichert wird nur eine verschlüsselte
          Anmeldung.
        </p>

        {!status.encryptionConfigured && (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertTitle>Schlüssel fehlt auf dem Server</AlertTitle>
            <AlertDescription>
              <code className="font-mono text-xs">
                TIMING_TOKEN_ENCRYPTION_KEY
              </code>{" "}
              ist nicht gesetzt. Ohne ihn lässt sich Skoda nicht verbinden.
            </AlertDescription>
          </Alert>
        )}

        {status.connected && (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone="neutral" icon={Car}>
                {status.email}
              </StatusBadge>
              {status.vehicles.map((vehicle) => (
                <StatusBadge key={vehicle.vin} tone="info">
                  {vehicle.name}
                </StatusBadge>
              ))}
            </div>
            {status.lastSyncAt && (
              <p className="text-[13px] text-muted-foreground">
                Zuletzt abgeholt {formatTimestamp(status.lastSyncAt)}
                {status.lastSyncStatus === "success" && stats
                  ? `: ${stats.received} Fahrten, davon ${stats.created} neu und ${stats.booked} gebucht`
                  : ""}
              </p>
            )}
            {status.lastSyncStatus === "error" && status.lastSyncError && (
              <Alert variant="destructive">
                <CircleAlert />
                <AlertDescription>{status.lastSyncError}</AlertDescription>
              </Alert>
            )}
            <div className="flex items-center gap-3">
              <Switch
                id="skoda-sync"
                checked={status.syncEnabled}
                disabled={setSync.isPending || status.needsLogin}
                onCheckedChange={(checked) =>
                  setSync.mutate(checked, {
                    onError: (error) => toast.error(error.message),
                  })
                }
              />
              <Label htmlFor="skoda-sync">Automatisch abholen</Label>
            </div>
          </div>
        )}

        {showForm && (
          <form onSubmit={handleConnect} className="space-y-3">
            {status.needsLogin && (
              <p className="text-[13px] text-muted-foreground">
                Die Anmeldung ist abgelaufen. Gib dein Passwort noch einmal ein.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="skoda-email">E-Mail (MySkoda)</Label>
                <Input
                  id="skoda-email"
                  type="email"
                  autoComplete="username"
                  value={
                    email || (status.needsLogin ? (status.email ?? "") : "")
                  }
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="skoda-password">Passwort</Label>
                <Input
                  id="skoda-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
            </div>
            <Button
              type="submit"
              disabled={
                connect.isPending ||
                !password ||
                !status.encryptionConfigured ||
                !(email.trim() || status.email)
              }
            >
              {connect.isPending && <Loader2 className="animate-spin" />}
              {status.needsLogin ? "Neu anmelden" : "Verbinden"}
            </Button>
          </form>
        )}

        {status.connected && (
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            disabled={disconnect.isPending}
            onClick={() =>
              disconnect.mutate(undefined, {
                onSuccess: () =>
                  toast.success("Skoda getrennt; gebuchte Fahrten bleiben"),
                onError: (error) => toast.error(error.message),
              })
            }
          >
            <Trash2 />
            Trennen
          </Button>
        )}
      </PanelBody>
    </Panel>
  );
}

/* ---------------------------------------------------------------- iPhone */

export function PhonePanel() {
  const { data: devices } = useMovementDevices();

  return (
    <Panel aria-labelledby="phone-title">
      <PanelHeader title={<span id="phone-title">iPhone</span>} />
      <PanelBody className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Die App „Reisen“ (Ordner <code>ios/</code> im Repo) sammelt Standort
          und Bewegungsart. Einrichten: unter Erfassung &amp; API einen
          API-Token anlegen und in der App mit der Server-Adresse eintragen.
        </p>
        {devices?.length ? (
          <ul className="divide-y text-sm">
            {devices.map((device) => (
              <li
                key={device.device}
                className="flex items-center justify-between gap-4 py-2"
              >
                <span className="font-medium">{device.device}</span>
                <span className="text-muted-foreground">
                  {device.lastPointAt
                    ? `zuletzt ${formatTimestamp(device.lastPointAt)}, ${device.pointsLast24h} Punkte in 24 h`
                    : "noch keine Punkte"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState className="px-0 py-2" title="Noch kein Gerät verbunden" />
        )}
      </PanelBody>
    </Panel>
  );
}

/* ---------------------------------------------------------------- Orte */

function emptyPlace(): TravelPlace {
  return { name: "", kind: "work", latitude: 0, longitude: 0, radiusM: 500 };
}

export function PlacesPanel({
  pending,
  onPendingUsed,
}: {
  pending: TravelPlace | null;
  onPendingUsed: () => void;
}) {
  const { data: saved } = useTravelPlaces();
  const save = useSaveTravelPlaces();
  const [draft, setDraft] = useState<TravelPlace[] | null>(null);

  const places = draft ?? saved ?? [];
  // Ein Ort aus der Fahrtenliste kommt als neue Zeile dazu
  useEffect(() => {
    if (!pending) return;
    setDraft((current) => [...(current ?? saved ?? []), pending]);
    onPendingUsed();
  }, [pending, saved, onPendingUsed]);

  const update = (index: number, patch: Partial<TravelPlace>) =>
    setDraft(
      places.map((place, i) => (i === index ? { ...place, ...patch } : place)),
    );

  const handleSave = () => {
    const invalid = places.find((place) => !place.name.trim());
    if (invalid) {
      toast.error("Jeder Ort braucht einen Namen");
      return;
    }
    save.mutate(places, {
      onSuccess: () => {
        setDraft(null);
        toast.success("Orte gespeichert");
      },
      onError: (error) => toast.error(error.message),
    });
  };

  const number = (value: string) => Number(value.replace(",", "."));

  return (
    <Panel aria-labelledby="places-title">
      <PanelHeader
        title={<span id="places-title">Orte</span>}
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() => setDraft([...places, emptyPlace()])}
          >
            <Plus />
            Ort
          </Button>
        }
      />
      <PanelBody className="space-y-4">
        <p className="max-w-prose text-[13px] text-muted-foreground">
          Beginnt oder endet eine Fahrt an einem Arbeitsort, ist sie eine
          Dienstreise; mit Zuhause heißt die Heimfahrt „Rückfahrt von …“. Am
          einfachsten übernimmst du einen Ort unten aus einer Fahrt.
        </p>
        {places.length === 0 ? (
          <EmptyState
            className="px-0 py-2"
            title="Noch keine Orte"
            description="Ohne Arbeitsort zählt jede Fahrt als privat, außer an Reisetagen."
          />
        ) : (
          <ul className="space-y-3">
            {places.map((place, index) => (
              <li
                key={index}
                className="grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_8rem]"
              >
                <Input
                  aria-label="Name"
                  placeholder="z. B. Bruchsal (SEW)"
                  value={place.name}
                  onChange={(event) =>
                    update(index, { name: event.target.value })
                  }
                />
                <Select
                  value={place.kind}
                  onValueChange={(kind) =>
                    update(index, { kind: kind as TravelPlace["kind"] })
                  }
                >
                  <SelectTrigger aria-label="Art">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="work">Arbeitsort</SelectItem>
                    <SelectItem value="home">Zuhause</SelectItem>
                  </SelectContent>
                </Select>
                <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                  <Input
                    aria-label="Breitengrad"
                    inputMode="decimal"
                    value={String(place.latitude)}
                    onChange={(event) =>
                      update(index, { latitude: number(event.target.value) })
                    }
                  />
                  <Input
                    aria-label="Längengrad"
                    inputMode="decimal"
                    value={String(place.longitude)}
                    onChange={(event) =>
                      update(index, { longitude: number(event.target.value) })
                    }
                  />
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label="Radius in Metern"
                      inputMode="numeric"
                      value={String(place.radiusM)}
                      onChange={(event) =>
                        update(index, {
                          radiusM: Math.round(number(event.target.value)),
                        })
                      }
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Ort entfernen"
                      onClick={() =>
                        setDraft(places.filter((_, i) => i !== index))
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {draft && (
          <div className="flex gap-2">
            <Button onClick={handleSave} disabled={save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" />}
              Orte speichern
            </Button>
            <Button variant="ghost" onClick={() => setDraft(null)}>
              Verwerfen
            </Button>
          </div>
        )}
        <p className="text-[13px] text-muted-foreground">
          Breitengrad, Längengrad, Radius in Metern. Neue Orte gelten für
          künftige Fahrten.
        </p>
      </PanelBody>
    </Panel>
  );
}

/* ---------------------------------------------------------------- Projekte */

export function TravelProjectsPanel() {
  const { data: settings } = useTravelSettings();
  const { data: projects } = useProjects();
  const save = useSaveTravelSettings();
  const [work, setWork] = useState<string | null>(null);
  const [personal, setPersonal] = useState<string | null>(null);

  if (!settings) return null;
  const workValue = work ?? settings.workProjectPath;
  const personalValue = personal ?? settings.personalProjectPath;
  const dirty =
    workValue !== settings.workProjectPath ||
    personalValue !== settings.personalProjectPath;

  return (
    <Panel aria-labelledby="travel-projects-title">
      <PanelHeader title={<span id="travel-projects-title">Projekte</span>} />
      <PanelBody className="space-y-4">
        <datalist id="travel-project-paths">
          {projects?.map((project) => (
            <option key={project.id} value={project.path} />
          ))}
        </datalist>
        <div className="space-y-2">
          <Label htmlFor="travel-work">Dienstreisen</Label>
          <Input
            id="travel-work"
            list="travel-project-paths"
            value={workValue}
            onChange={(event) => setWork(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="travel-personal">Private Fahrten</Label>
          <Input
            id="travel-personal"
            list="travel-project-paths"
            value={personalValue}
            onChange={(event) => setPersonal(event.target.value)}
          />
        </div>
        {dirty && (
          <Button
            disabled={save.isPending}
            onClick={() =>
              save.mutate(
                {
                  workProjectPath: workValue,
                  personalProjectPath: personalValue,
                },
                {
                  onSuccess: () => {
                    setWork(null);
                    setPersonal(null);
                    toast.success("Projekte gespeichert");
                  },
                  onError: (error) => toast.error(error.message),
                },
              )
            }
          >
            Speichern
          </Button>
        )}
      </PanelBody>
    </Panel>
  );
}

/* ---------------------------------------------------------------- Fahrten */

const STATUS: Record<string, { label: string; tone: Tone }> = {
  booked: { label: "gebucht", tone: "positive" },
  overlap: { label: "schon eingetragen", tone: "neutral" },
  short: { label: "zu kurz", tone: "neutral" },
  ignored: { label: "ignoriert", tone: "neutral" },
};

const MODE_LABEL: Record<TripView["mode"], string> = {
  car: "Auto",
  train: "Zug",
  flight: "Flug",
  unclear: "Unklar",
};

function tripLabel(trip: TripView): string {
  const from = shortPlaceName(trip.startName);
  const to = shortPlaceName(trip.endName);
  const route = from && to ? `${from} → ${to}` : to ? `nach ${to}` : null;
  if (trip.source === "phone") {
    return route ? `${MODE_LABEL[trip.mode]}: ${route}` : MODE_LABEL[trip.mode];
  }
  if (route) return route;
  return trip.vehicle ? `Fahrt (${trip.vehicle})` : "Fahrt";
}

export function TripsPanel({
  onUsePlace,
}: {
  onUsePlace: (place: TravelPlace) => void;
}) {
  const to = berlinTodayKey();
  const from = shiftDateKey(to, -(TRIP_DAYS - 1));
  const { data: trips } = useTrips(from, to);
  const update = useUpdateTrip();

  const takePoint = (name: string | null, point: TripView["endPoint"]) => {
    if (!point) return;
    onUsePlace({
      name: shortPlaceName(name) ?? "",
      kind: "work",
      latitude: Number(point.lat.toFixed(5)),
      longitude: Number(point.lon.toFixed(5)),
      radiusM: 500,
    });
    toast.info("Ort übernommen: oben benennen und speichern");
  };

  return (
    <Panel aria-labelledby="trips-title">
      <PanelHeader
        title={<span id="trips-title">Fahrten der letzten 14 Tage</span>}
      />
      {!trips || trips.length === 0 ? (
        <EmptyState
          figure="router"
          title="Noch keine Fahrten"
          description="Sobald Skoda oder das iPhone verbunden ist, erscheinen hier die erkannten Fahrten und Reisen."
        />
      ) : (
        <ul className="divide-y">
          {[...trips].reverse().map((trip) => {
            const status = STATUS[trip.status] ?? {
              label: trip.status,
              tone: "neutral" as Tone,
            };
            return (
              <li
                key={trip.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{tripLabel(trip)}</p>
                  <p className="text-[13px] text-muted-foreground tabular-nums">
                    {formatDateShort(trip.start)},{" "}
                    {formatTimeRange(trip.start, trip.end)}
                    {trip.distanceKm != null ? ` · ${trip.distanceKm} km` : ""}
                  </p>
                </div>
                <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                {trip.source === "phone" && (
                  <Select
                    value={trip.mode}
                    disabled={update.isPending}
                    onValueChange={(mode) =>
                      update.mutate(
                        { id: trip.id, mode: mode as TripView["mode"] },
                        { onError: (error) => toast.error(error.message) },
                      )
                    }
                  >
                    <SelectTrigger className="w-28" aria-label="Verkehrsmittel">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(MODE_LABEL).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <Select
                  value={trip.purpose}
                  disabled={update.isPending}
                  onValueChange={(purpose) =>
                    update.mutate(
                      {
                        id: trip.id,
                        purpose: purpose as TripView["purpose"],
                      },
                      { onError: (error) => toast.error(error.message) },
                    )
                  }
                >
                  <SelectTrigger className="w-40" aria-label="Einordnung">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="work">Dienstreise</SelectItem>
                    <SelectItem value="personal">Privat</SelectItem>
                    <SelectItem value="ignore">Ignorieren</SelectItem>
                  </SelectContent>
                </Select>
                {trip.endPoint && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Ziel als Ort übernehmen"
                    title="Ziel als Ort übernehmen"
                    onClick={() => takePoint(trip.endName, trip.endPoint)}
                  >
                    <MapPin />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
