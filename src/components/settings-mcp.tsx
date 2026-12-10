"use client";

import { Pencil, Plus, Server, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  MCP_TYPES,
  emptyMcpServer,
  readMcpServers,
  removeMcpServer,
  upsertMcpServer,
  type McpServerForm,
  type McpType,
} from "@/lib/config-schema";
import type { Propose } from "./config-save";
import { KeyValueEditor, looksLikeLiteralSecret, recordOf, rowsOf, type KeyValueRow } from "./settings-shared";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, IconButton, Modal, Notice, Select, Textarea } from "./ui";

const TYPE_LABELS: Record<McpType, string> = {
  "streamable-http": "Streamable HTTP (remote)",
  sse: "SSE (remote, older servers)",
  websocket: "WebSocket (remote)",
  stdio: "stdio (command run inside the LibreChat container)",
};

type Tri = "default" | "on" | "off";
const triOf = (v: boolean | null): Tri => (v === null ? "default" : v ? "on" : "off");
const boolOf = (v: Tri): boolean | null => (v === "default" ? null : v === "on");

function McpDialog({
  initial,
  existingNames,
  onClose,
  onSubmit,
}: {
  initial: McpServerForm | null;
  existingNames: string[];
  onClose: () => void;
  onSubmit: (server: McpServerForm) => void;
}) {
  const base = initial ?? emptyMcpServer();
  const [name, setName] = useState(base.name);
  const [type, setType] = useState<McpType>(base.type);
  const [url, setUrl] = useState(base.url);
  const [command, setCommand] = useState(base.command);
  const [args, setArgs] = useState(base.args.join("\n"));
  const [env, setEnv] = useState<KeyValueRow[]>(rowsOf(base.env));
  const [headers, setHeaders] = useState<KeyValueRow[]>(rowsOf(base.headers));
  const [title, setTitle] = useState(base.title);
  const [description, setDescription] = useState(base.description);
  const [timeout, setTimeoutMs] = useState(base.timeout === null ? "" : String(base.timeout));
  const [initTimeout, setInitTimeout] = useState(base.initTimeout === null ? "" : String(base.initTimeout));
  const [startup, setStartup] = useState<Tri>(triOf(base.startup));
  const [chatMenu, setChatMenu] = useState<Tri>(triOf(base.chatMenu));
  const [instructionsMode, setInstructionsMode] = useState<"default" | "server" | "off" | "custom">(
    base.serverInstructions === null ? "default" : base.serverInstructions === true ? "server" : base.serverInstructions === false ? "off" : "custom",
  );
  const [instructions, setInstructions] = useState(typeof base.serverInstructions === "string" ? base.serverInstructions : "");

  const stdio = type === "stdio";
  const withHeaders = type === "sse" || type === "streamable-http";
  const ms = (raw: string) => (raw.trim() === "" ? null : Number(raw));
  const badMs = (raw: string) => raw.trim() !== "" && !(Number.isInteger(Number(raw)) && Number(raw) >= 0);

  const errors: string[] = [];
  if (!name.trim()) errors.push("Name is required.");
  else if (/\s/.test(name.trim())) errors.push("The name cannot contain spaces.");
  else if (existingNames.includes(name.trim())) errors.push("Another server already uses this name.");
  if (stdio) {
    if (!command.trim()) errors.push("Enter the command to run, like npx or uvx.");
  } else if (!url.trim()) {
    errors.push("Enter the server's URL.");
  } else if (!url.includes("${")) {
    if (type === "websocket" && !/^wss?:\/\/\S+$/i.test(url.trim())) errors.push("A WebSocket URL starts with ws:// or wss://.");
    if (type !== "websocket" && !/^https?:\/\/\S+$/i.test(url.trim())) errors.push("The URL must start with http:// or https://.");
  }
  if (badMs(timeout) || badMs(initTimeout)) errors.push("Timeouts are whole numbers of milliseconds.");
  if (instructionsMode === "custom" && !instructions.trim()) errors.push("Enter the instructions text, or pick another option.");
  const rows = stdio ? env : withHeaders ? headers : [];
  if (rows.some((r) => !r.key.trim() && r.value.trim())) errors.push("Every row needs a name.");
  const literal = rows.find((r) => looksLikeLiteralSecret(r.key, r.value));

  const submit = () =>
    onSubmit({
      name: name.trim(),
      type,
      command: command.trim(),
      args: args.split("\n").map((a) => a.trim()).filter(Boolean),
      env: recordOf(env),
      url: url.trim(),
      headers: recordOf(headers),
      title,
      description,
      timeout: ms(timeout),
      initTimeout: ms(initTimeout),
      startup: boolOf(startup),
      chatMenu: boolOf(chatMenu),
      serverInstructions: instructionsMode === "default" ? null : instructionsMode === "server" ? true : instructionsMode === "off" ? false : instructions,
    });

  const tri = (label: string, value: Tri, onChange: (v: Tri) => void, defaultLabel: string) => (
    <Field label={label}>
      {(id) => (
        <Select id={id} value={value} onChange={(e) => onChange(e.target.value as Tri)}>
          <option value="default">{defaultLabel}</option>
          <option value="on">Yes</option>
          <option value="off">No</option>
        </Select>
      )}
    </Field>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? `Edit MCP server: ${initial.name}` : "New MCP server"}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={errors.length > 0} onClick={submit}>
            Review change
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" hint="The key under mcpServers. Tools are grouped under it in LibreChat.">
            {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="filesystem" spellCheck={false} className="font-mono" />}
          </Field>
          <Field label="Transport">
            {(id) => (
              <Select id={id} value={type} onChange={(e) => setType(e.target.value as McpType)}>
                {MCP_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABELS[t]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        <div className="space-y-3">
          {stdio ? (
            <>
              <Field label="Command" hint="Runs inside the librechat container, so the program must exist in that image.">
                {(id) => <Input id={id} value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npx" spellCheck={false} className="font-mono" />}
              </Field>
              <Field label="Arguments" hint="One per line.">
                {(id) => (
                  <Textarea
                    id={id}
                    rows={3}
                    value={args}
                    onChange={(e) => setArgs(e.target.value)}
                    spellCheck={false}
                    placeholder={"-y\n@modelcontextprotocol/server-filesystem\n/data"}
                    className="font-mono"
                  />
                )}
              </Field>
              <fieldset>
                <legend className="mb-1.5 text-[13px] font-medium">Environment variables for the command</legend>
                <KeyValueEditor rows={env} onChange={setEnv} keyPlaceholder="API_TOKEN" valuePlaceholder="${MY_TOKEN}" addLabel="Add variable" />
              </fieldset>
            </>
          ) : (
            <>
              <Field label="URL">
                {(id) => (
                  <Input id={id} value={url} onChange={(e) => setUrl(e.target.value)} placeholder={type === "websocket" ? "wss://mcp.example.com" : "https://mcp.example.com/mcp"} spellCheck={false} className="font-mono" />
                )}
              </Field>
              {withHeaders && (
                <fieldset>
                  <legend className="mb-1.5 text-[13px] font-medium">Request headers</legend>
                  <KeyValueEditor rows={headers} onChange={setHeaders} keyPlaceholder="Authorization" valuePlaceholder="Bearer ${MCP_TOKEN}" addLabel="Add header" />
                </fieldset>
              )}
            </>
          )}
          {literal && (
            <Notice tone="warn" title="This looks like a literal secret">
              <code className="font-mono">{literal.key}</code> would be written into librechat.yaml as plain text. Prefer a reference like{" "}
              <code className="font-mono">{"${MCP_TOKEN}"}</code> and set that variable on the librechat service (Stack → Environment).
            </Notice>
          )}
        </div>

        <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
          <Field label="Title (optional)" hint="Display name in LibreChat.">
            {(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} />}
          </Field>
          <Field label="Description (optional)">
            {(id) => <Input id={id} value={description} onChange={(e) => setDescription(e.target.value)} />}
          </Field>
          <Field label="Request timeout (ms)" hint="Empty uses LibreChat's default.">
            {(id) => <Input id={id} inputMode="numeric" value={timeout} onChange={(e) => setTimeoutMs(e.target.value)} placeholder="Default" className="tabular" />}
          </Field>
          <Field label="Connection timeout (ms)" hint="Empty uses LibreChat's default.">
            {(id) => <Input id={id} inputMode="numeric" value={initTimeout} onChange={(e) => setInitTimeout(e.target.value)} placeholder="Default" className="tabular" />}
          </Field>
          {tri("Connect when LibreChat starts", startup, setStartup, "Default (yes)")}
          {tri("Show in the chat tools menu", chatMenu, setChatMenu, "Default (yes)")}
        </div>

        <div className="space-y-2">
          <Field label="Server instructions" hint="Extra guidance sent to the model whenever this server's tools are available.">
            {(id) => (
              <Select id={id} value={instructionsMode} onChange={(e) => setInstructionsMode(e.target.value as typeof instructionsMode)}>
                <option value="default">Default (none)</option>
                <option value="server">Use the instructions the server provides</option>
                <option value="off">Never send instructions</option>
                <option value="custom">Use my own text</option>
              </Select>
            )}
          </Field>
          {instructionsMode === "custom" && (
            <Textarea aria-label="Custom server instructions" rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
          )}
        </div>

        {errors.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-danger">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

export function McpSettings({ text, propose }: { text: string; propose: Propose }) {
  const servers = useMemo(() => readMcpServers(text), [text]);
  const [dialog, setDialog] = useState<{ name: string | null } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const editing = dialog?.name ? servers.find((s) => s.name === dialog.name) ?? null : null;

  return (
    <>
      <Card
        flush
        title="MCP servers"
        description="Tool servers LibreChat connects to for every user. Settings the form does not show (OAuth, tool filters, per-user variables) stay as they are in the file."
        actions={
          <Button size="sm" onClick={() => setDialog({ name: null })}>
            <Plus aria-hidden /> Add server
          </Button>
        }
      >
        {servers.length > 0 ? (
          <ul className="inset-rows">
            {servers.map((s) => (
              <li key={s.name} className="flex min-h-11 items-center gap-3 py-2.5 pr-2.5 pl-4">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-mono text-[13px] font-medium break-all">{s.name}</span>
                    <Badge>{s.type}</Badge>
                  </p>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {s.title && `${s.title} · `}
                    <span className="font-mono">{s.type === "stdio" ? [s.command, ...s.args].join(" ") : s.url}</span>
                  </p>
                </div>
                <div className="flex shrink-0 items-center">
                  <IconButton label={`Edit ${s.name}`} onClick={() => setDialog({ name: s.name })}>
                    <Pencil />
                  </IconButton>
                  <IconButton label={`Remove ${s.name}`} onClick={() => setRemoving(s.name)}>
                    <Trash2 />
                  </IconButton>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={Server} title="No MCP servers yet">
            Servers you add appear here, and their tools become available to every user in LibreChat.
          </EmptyState>
        )}
      </Card>

      {dialog && (
        <McpDialog
          key={dialog.name ?? "new"}
          initial={editing}
          existingNames={servers.map((s) => s.name).filter((n) => n !== dialog.name)}
          onClose={() => setDialog(null)}
          onSubmit={(server) => {
            const original = dialog.name;
            setDialog(null);
            propose(() => upsertMcpServer(text, original, server), original ? `MCP server ${server.name}` : `new MCP server ${server.name}`);
          }}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Remove MCP server ${removing ?? ""}?`}
        confirmLabel="Review removal"
        danger
        onConfirm={() => {
          const name = removing;
          if (name) propose(() => removeMcpServer(text, name), `remove MCP server ${name}`);
        }}
      >
        <p>Its whole entry is taken out of librechat.yaml, including settings this form does not show. You review the exact lines before anything is saved.</p>
      </ConfirmDialog>
    </>
  );
}
