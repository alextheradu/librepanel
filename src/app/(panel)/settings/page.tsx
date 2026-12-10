"use client";

import Link from "next/link";
import { useMemo } from "react";
import { RestartNotice, useConfigEditor } from "@/components/config-save";
import { BalanceSettings } from "@/components/settings-balance";
import { InterfaceSettings } from "@/components/settings-interface";
import { McpSettings } from "@/components/settings-mcp";
import { ModelSpecSettings } from "@/components/settings-model-specs";
import { RateLimitSettings } from "@/components/settings-rate-limits";
import { RegistrationSettings } from "@/components/settings-registration";
import { TabBar, useHashTab } from "@/components/settings-shared";
import { WebSearchSettings } from "@/components/settings-web-search";
import { ButtonLink, Notice, PageHeader, Spinner } from "@/components/ui";
import { validateConfig } from "@/lib/config-schema";

const TABS = [
  { id: "balance", label: "Balance" },
  { id: "registration", label: "Registration" },
  { id: "interface", label: "Interface" },
  { id: "rate-limits", label: "Rate limits" },
  { id: "web-search", label: "Web search" },
  { id: "mcp", label: "MCP servers" },
  { id: "model-specs", label: "Model specs" },
] as const;
type TabId = (typeof TABS)[number]["id"];
const TAB_IDS = TABS.map((t) => t.id);

export default function SettingsPage() {
  const { file, error, loading, propose, dialog } = useConfigEditor();
  const [tab, setTab] = useHashTab<TabId>(TAB_IDS, "balance");
  // The forms edit the parsed document, so a file that does not parse has to be fixed as text first.
  const parses = useMemo(() => (file ? validateConfig(file.text).parsed !== null : false), [file]);

  const form = () => {
    if (!file) return null;
    const props = { text: file.text, propose };
    // Keyed by the file's hash: after a save each form starts again from what is on disk.
    switch (tab) {
      case "balance":
        return <BalanceSettings key={file.hash} {...props} />;
      case "registration":
        return <RegistrationSettings key={file.hash} {...props} />;
      case "interface":
        return <InterfaceSettings key={file.hash} {...props} />;
      case "rate-limits":
        return <RateLimitSettings key={file.hash} {...props} />;
      case "web-search":
        return <WebSearchSettings key={file.hash} {...props} />;
      case "mcp":
        return <McpSettings key={file.hash} {...props} />;
      case "model-specs":
        return <ModelSpecSettings key={file.hash} {...props} />;
    }
  };

  return (
    <>
      <PageHeader
        title="Settings"
        description={
          <>
            Forms over librechat.yaml. Every save shows the lines that change, validates the file and keeps a backup; for anything else, edit the{" "}
            <Link href="/config" className="text-accent hover:underline">config file</Link>.
          </>
        }
      />
      <div className="space-y-4">
        <RestartNotice />
        {error && <Notice tone="danger" title="Could not read the config">{error}</Notice>}
        {loading && !file && <Spinner />}
        {file && !file.exists && (
          <Notice tone="warn" title="No librechat.yaml yet" action={<ButtonLink href="/config" size="sm">Open the config file</ButtonLink>}>
            Nothing exists at the mounted path. Create the file on the Config file page first (it needs at least a <code className="font-mono">version</code>).
          </Notice>
        )}
        {file && file.exists && !parses && (
          <Notice tone="danger" title="librechat.yaml has a syntax error" action={<ButtonLink href="/config" size="sm">Fix it in the config file</ButtonLink>}>
            The forms cannot read the file until it parses. {file.issues.find((i) => i.level === "error")?.message}
          </Notice>
        )}
        {file && file.exists && parses && (
          <>
            <TabBar tabs={[...TABS]} active={tab} onChange={setTab} label="Settings sections" />
            {/* A settings pane reads best as a narrow column: the label and its control stay close. */}
            <div className="max-w-3xl">{form()}</div>
          </>
        )}
      </div>
      {dialog}
    </>
  );
}
