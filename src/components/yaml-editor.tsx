"use client";

import { yaml } from "@codemirror/lang-yaml";
import { oneDark } from "@codemirror/theme-one-dark";
import CodeMirror, { EditorView, Prec } from "@uiw/react-codemirror";
import { useMediaQuery } from "@/lib/hooks";

const extensions = [yaml()];

/**
 * The editor's chrome, drawn from the role tokens in globals.css so it matches
 * the grouped surface it sits in (a `Card flush`) in light and dark: no border
 * or outline of its own, quiet line numbers, and the current line marked only
 * while typing.
 */
const chrome = {
  "&": { backgroundColor: "transparent", color: "var(--text)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
    lineHeight: "1.6",
  },
  ".cm-content": { padding: "10px 0", caretColor: "var(--text)" },
  ".cm-line": { padding: "0 14px 0 6px" },
  // The gutter stays put while long lines scroll under it, so it needs the surface's own color.
  ".cm-gutters": { backgroundColor: "var(--surface)", color: "var(--muted)", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 6px 0 14px", minWidth: "2.5em" },
  ".cm-foldGutter .cm-gutterElement": { color: "var(--faint)" },
  ".cm-activeLine": { backgroundColor: "transparent" },
  ".cm-activeLineGutter": { backgroundColor: "transparent" },
  "&.cm-focused .cm-activeLine": { backgroundColor: "var(--fill)" },
  "&.cm-focused .cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--text)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--text)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "color-mix(in srgb, var(--accent-fill) 28%, transparent)",
  },
  "&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket": { backgroundColor: "var(--fill-strong)", outline: "none" },
  ".cm-selectionMatch": { backgroundColor: "var(--fill-strong)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--fill)", border: "none", color: "var(--muted)", padding: "0 6px", borderRadius: "6px" },
  ".cm-panels": { backgroundColor: "var(--surface-2)", color: "var(--text)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--border)" },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--border)" },
  ".cm-tooltip": { backgroundColor: "var(--elevated)", color: "var(--text)", border: "none", borderRadius: "8px", boxShadow: "var(--pop-shadow)" },
};

// Highest precedence so the tokens win over One Dark's own background and gutter colors.
const lightTheme = Prec.highest(EditorView.theme(chrome, { dark: false }));
const darkTheme = [Prec.highest(EditorView.theme(chrome, { dark: true })), oneDark];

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
      theme={dark ? darkTheme : lightTheme}
      height="60vh"
      basicSetup={{ tabSize: 2, foldGutter: true, highlightActiveLine: true }}
      aria-label={label}
      className="text-[13px]"
    />
  );
}
