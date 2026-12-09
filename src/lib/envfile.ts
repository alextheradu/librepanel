/** Minimal .env text handling for the Dokploy compose environment (KEY=VALUE per line). */

const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

function unquote(raw: string): string {
  const value = raw.trim();
  if (value.length >= 2) {
    if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1);
    if (value.startsWith('"') && value.endsWith('"')) {
      return value.slice(1, -1).replace(/\\(["\\$])/g, "$1");
    }
  }
  // Unquoted values may carry a trailing comment.
  return value.replace(/\s+#.*$/, "");
}

/**
 * Compose interpolates `$` in unquoted and double-quoted .env values, so anything
 * unusual is single-quoted (literal), falling back to escaped double quotes.
 */
export function formatEnvValue(value: string): string {
  if (/^[A-Za-z0-9_\-.:/@+=,]*$/.test(value)) return value;
  if (!value.includes("'") && !value.includes("\n")) return `'${value}'`;
  return `"${value.replace(/(["\\$])/g, "\\$1").replace(/\n/g, "\\n")}"`;
}

export function parseEnv(text: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const m = LINE.exec(line);
    if (m) result.set(m[1], unquote(m[2]));
  }
  return result;
}

/**
 * Returns the env text with `updates` applied: existing keys are rewritten in
 * place, new keys are appended, and `null` removes a key. Comments, ordering,
 * and unrelated lines are left exactly as they were.
 */
export function updateEnv(text: string, updates: Record<string, string | null>): string {
  const pending = new Map(Object.entries(updates));
  const out: string[] = [];
  const lines = text.length ? text.replace(/\r\n/g, "\n").split("\n") : [];
  for (const line of lines) {
    const m = /^\s*#/.test(line) ? null : LINE.exec(line);
    if (!m || !(m[1] in updates)) {
      out.push(line);
      continue;
    }
    const key = m[1];
    if (!pending.has(key)) continue; // duplicate of a key already rewritten
    const value = pending.get(key) as string | null;
    pending.delete(key);
    if (value !== null) out.push(`${key}=${formatEnvValue(value)}`);
  }
  while (out.length && out[out.length - 1].trim() === "") out.pop();
  for (const [key, value] of pending) {
    if (value !== null) out.push(`${key}=${formatEnvValue(value)}`);
  }
  return out.join("\n") + (out.length ? "\n" : "");
}

export type EnvEntry = { key: string; value: string; duplicate: boolean };

/**
 * Every variable once, in first-seen order, with the value that wins (the last
 * definition, as in `parseEnv`) and whether the text defines it more than once.
 */
export function listEnvEntries(text: string): EnvEntry[] {
  const counts = new Map<string, number>();
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const m = LINE.exec(line);
    if (m) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  }
  const values = parseEnv(text);
  return [...counts].map(([key, count]) => ({ key, value: values.get(key) ?? "", duplicate: count > 1 }));
}
