"use client";

import { Copy, KeyRound, Loader2, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/app/empty-state";
import { PageContainer } from "@/components/app/page-container";
import { PageHeader } from "@/components/app/page-header";
import { Panel, PanelBody, PanelHeader } from "@/components/app/panel";
import { SettingsNav } from "@/components/app/settings-nav";
import { ProjectsPanel } from "@/components/tracking/projects-panel";
import {
  useAgentContext,
  useApiTokens,
  useCaptureRules,
  useCreateApiToken,
  useDeleteApiToken,
  useDeleteCaptureRule,
  useDisconnectOAuth,
  useOAuthConnections,
  useSaveAgentContext,
} from "@/components/tracking/use-tracking";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatTimestamp } from "@/lib/format";

function ApiTokensPanel() {
  const { data: tokens } = useApiTokens();
  const create = useCreateApiToken();
  const remove = useDeleteApiToken();
  const [name, setName] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const mcpUrl =
    typeof window === "undefined"
      ? "/api/mcp"
      : `${window.location.origin}/api/mcp`;

  const handleCreate = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(name, {
      onSuccess: ({ token }) => {
        setCreated(token);
        setName("");
      },
      onError: (error) => toast.error(error.message),
    });
  };

  return (
    <Panel aria-labelledby="api-tokens-title">
      <PanelHeader title={<span id="api-tokens-title">API-Tokens</span>} />
      <PanelBody className="space-y-4">
        <p className="max-w-prose text-[13px] text-muted-foreground">
          Mit einem Token greifen Skripte und KI-Assistenten auf die
          Erfassungs-API (
          <code className="font-mono text-xs">/api/tracking</code>) und den
          MCP-Server (<code className="font-mono text-xs">{mcpUrl}</code>) zu,
          als Header{" "}
          <code className="font-mono text-xs">Authorization: Bearer …</code>.
        </p>

        {created && (
          <Alert>
            <KeyRound />
            <AlertTitle>Token angelegt</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>
                Er wird nur jetzt angezeigt. Kopier ihn an einen sicheren Ort.
              </p>
              <div className="flex gap-2">
                <Input
                  readOnly
                  value={created}
                  aria-label="Neuer Token"
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 sm:h-9"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(created)
                      .then(() => toast.success("Kopiert"))
                  }
                >
                  <Copy aria-hidden="true" />
                  Kopieren
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}

        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={handleCreate}
        >
          <div className="flex-1 space-y-2">
            <Label htmlFor="token-name">Name</Label>
            <Input
              id="token-name"
              required
              placeholder="z. B. Claude Code"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <Button
            type="submit"
            className="h-11 sm:h-9"
            disabled={create.isPending}
          >
            {create.isPending && (
              <Loader2 className="animate-spin" aria-hidden="true" />
            )}
            Token anlegen
          </Button>
        </form>

        {tokens?.length ? (
          <ul className="divide-y rounded-md border">
            {tokens.map((token) => (
              <li key={token.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">
                    {token.name}{" "}
                    <span className="font-mono text-xs text-muted-foreground">
                      …{token.hint}
                    </span>
                  </p>
                  <p className="text-[13px] text-muted-foreground">
                    {token.lastUsedAt
                      ? `zuletzt genutzt ${formatTimestamp(token.lastUsedAt)}`
                      : "noch nicht genutzt"}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 sm:size-9"
                  aria-label={`Token ${token.name} widerrufen`}
                  disabled={remove.isPending}
                  onClick={() =>
                    remove.mutate(token.id, {
                      onSuccess: () => toast.success("Token widerrufen"),
                      onError: (error) => toast.error(error.message),
                    })
                  }
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState className="px-0 py-2" title="Noch keine Tokens" />
        )}
      </PanelBody>
    </Panel>
  );
}

function OAuthConnectionsPanel() {
  const { data: connections } = useOAuthConnections();
  const disconnect = useDisconnectOAuth();

  return (
    <Panel aria-labelledby="oauth-title">
      <PanelHeader title={<span id="oauth-title">Verbundene Apps</span>} />
      <PanelBody className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Claude und andere MCP-Clients melden sich per OAuth an: In claude.ai
          als Connector oder mit{" "}
          <code className="font-mono text-xs">
            claude mcp add --transport http r-worktime {"<URL>"}/api/mcp
          </code>{" "}
          eintragen und hier im Browser zustimmen.
        </p>
        {connections?.length ? (
          <ul className="divide-y rounded-md border">
            {connections.map((connection) => (
              <li
                key={connection.id}
                className="flex items-center gap-3 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{connection.name}</p>
                  <p className="text-[13px] text-muted-foreground">
                    {connection.lastUsedAt
                      ? `zuletzt genutzt ${formatTimestamp(connection.lastUsedAt)}`
                      : "noch nicht genutzt"}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 sm:size-9"
                  aria-label={`${connection.name} trennen`}
                  disabled={disconnect.isPending}
                  onClick={() =>
                    disconnect.mutate(connection.id, {
                      onSuccess: () => toast.success("Verbindung getrennt"),
                      onError: (error) => toast.error(error.message),
                    })
                  }
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState className="px-0 py-2" title="Noch keine Apps verbunden" />
        )}
      </PanelBody>
    </Panel>
  );
}

function CaptureRulesPanel() {
  const { data: rules } = useCaptureRules();
  const remove = useDeleteCaptureRule();

  return (
    <Panel aria-labelledby="capture-rules-title">
      <PanelHeader
        title={<span id="capture-rules-title">Regeln für Vorschläge</span>}
      />
      <PanelBody className="space-y-4">
        <p className="max-w-prose text-[13px] text-muted-foreground">
          Beim Nachtragen einer Aktivität in „Erfassen“ kannst du dir App oder
          Website merken. Macht sie mehr als die Hälfte eines Blocks aus,
          schlägt der Block danach dieses Projekt vor. Benennst du das Projekt
          um oder verschiebst es, gilt die Regel weiter.
        </p>
        {rules?.length ? (
          <ul className="divide-y rounded-md border">
            {rules.map((rule) => (
              <li key={rule.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">
                    <span className="text-muted-foreground">
                      {rule.kind === "host" ? "Website" : "App"}:
                    </span>{" "}
                    {rule.key}
                  </p>
                  <p className="truncate text-[13px] text-muted-foreground">
                    → {rule.projectPath}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 sm:size-9"
                  aria-label={`Regel ${rule.key} löschen`}
                  disabled={remove.isPending}
                  onClick={() =>
                    remove.mutate(rule.id, {
                      onSuccess: () => toast.success("Regel gelöscht"),
                      onError: (error) => toast.error(error.message),
                    })
                  }
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState className="px-0 py-2" title="Noch keine Regeln" />
        )}
      </PanelBody>
    </Panel>
  );
}

// saved folgt dem Server, content ist der Entwurf: ein Refetch überschreibt nie Ungespeichertes
function AgentContextForm({ saved }: { saved: string }) {
  const save = useSaveAgentContext();
  const [content, setContent] = useState(saved);

  const handleSave = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(content, {
      onSuccess: () => toast.success("Regeln gespeichert"),
      onError: (error) => toast.error(error.message),
    });
  };

  return (
    <form className="space-y-3" onSubmit={handleSave}>
      <Label htmlFor="agent-context" className="sr-only">
        Regeln
      </Label>
      <Textarea
        id="agent-context"
        rows={14}
        maxLength={20_000}
        placeholder="z. B. Mindeststunden pro Tag, Titel- und Projektregeln, was privat ohne Rückfrage eingetragen werden darf"
        className="font-mono text-xs"
        value={content}
        onChange={(event) => setContent(event.target.value)}
      />
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] text-muted-foreground tabular-nums">
          {content.length.toLocaleString("de-DE")} / 20.000 Zeichen
        </span>
        <Button
          type="submit"
          className="h-11 sm:h-9"
          disabled={save.isPending || content === saved}
        >
          {save.isPending && (
            <Loader2 className="animate-spin" aria-hidden="true" />
          )}
          Speichern
        </Button>
      </div>
    </form>
  );
}

function AgentContextPanel() {
  const { data, isError } = useAgentContext();

  return (
    <Panel aria-labelledby="agent-context-title">
      <PanelHeader
        title={<span id="agent-context-title">Regeln für Assistenten</span>}
      />
      <PanelBody className="space-y-4">
        <p className="max-w-prose text-[13px] text-muted-foreground">
          KI-Assistenten lesen diesen Text über den MCP-Server, bevor sie Zeit
          nachtragen, einen Timer starten oder deine Woche prüfen. Ändern dürfen
          sie ihn nur, wenn du zustimmst. Markdown ist erlaubt.
        </p>
        {data ? (
          <AgentContextForm saved={data.content} />
        ) : isError ? (
          <p className="text-[13px] text-destructive">
            Die Regeln ließen sich nicht laden.
          </p>
        ) : (
          <Loader2
            className="size-4 animate-spin text-muted-foreground"
            aria-label="Lädt"
          />
        )}
      </PanelBody>
    </Panel>
  );
}

export default function TrackingSettingsPage() {
  return (
    <PageContainer width="form">
      <PageHeader
        title="Erfassung & API"
        description="Projekte, was als Arbeitszeit zählt und wer von außen zugreifen darf."
        toolbar={<SettingsNav />}
      />
      <div className="space-y-6">
        <ProjectsPanel />
        <CaptureRulesPanel />
        <AgentContextPanel />
        <OAuthConnectionsPanel />
        <ApiTokensPanel />
      </div>
    </PageContainer>
  );
}
