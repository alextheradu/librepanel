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
import { Notice, PageHeader, Spinner } from "@/components/ui";
import { validateConfig } from "@/lib/config-schema";

const TABS = [
  { id: "balance", label: "Balance" },
  { id: "registration", label: "Registration" },
  { id: "interface", label: "Interface" },
  { id: "rate-limits", label: "Rate limits" },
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
            Forms over librechat.yaml. Each save shows you the exact lines that change, validates the file and keeps a backup; comments and keys the forms do not know about are left alone. For anything not covered here, edit the{" "}
            <Link href="/config" className="underline">config file</Link> directly.
          </>
        }
      />
      <div className="space-y-4">
        <RestartNotice />
        {error && <Notice tone="danger" title="Could not read the config">{error}</Notice>}
        {loading && !file && <Spinner />}
        {file && !file.exists && (
          <Notice tone="warn" title="No librechat.yaml yet" action={<Link href="/config" className="text-sm underline">Open the config file</Link>}>
            Nothing exists at the mounted path. Create the file on the Config file page first (it needs at least a <code className="font-mono">version</code>).
          </Notice>
        )}
        {file && file.exists && !parses && (
          <Notice tone="danger" title="librechat.yaml has a syntax error" action={<Link href="/config" className="text-sm underline">Fix it in the config file</Link>}>
            The forms cannot read the file until it parses. {file.issues.find((i) => i.level === "error")?.message}
          </Notice>
        )}
        {file && file.exists && parses && (
          <>
            <TabBar tabs={[...TABS]} active={tab} onChange={setTab} label="Settings sections" />
            {form()}
          </>
        )}
      </div>
      {dialog}
    </>
  );
}
