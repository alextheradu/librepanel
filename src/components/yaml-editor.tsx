"use client";

import { yaml } from "@codemirror/lang-yaml";
import { oneDark } from "@codemirror/theme-one-dark";
import CodeMirror from "@uiw/react-codemirror";
import { useMediaQuery } from "@/lib/hooks";

const extensions = [yaml()];

/** CodeMirror YAML editor that follows the OS color scheme. Load with `next/dynamic` and `ssr: false`. */
export default function YamlEditor({
  value,
  onChange,
  label = "librechat.yaml",
}: {
  value: string;
  onChange: (value: string) => void;
  /** Accessible name of the editor: the file being edited. */
  label?: string;
}) {
  const dark = useMediaQuery("(prefers-color-scheme: dark)");

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      extensions={extensions}
      theme={dark ? oneDark : "light"}
      height="60vh"
      basicSetup={{ tabSize: 2, foldGutter: true, highlightActiveLine: true }}
      aria-label={label}
      className="overflow-hidden rounded-b-lg text-[13px]"
    />
  );
}
