/**
 * Keeps literal secrets in librechat.yaml away from the AI model. Scalar values
 * of secret-looking keys are swapped for stable placeholders before the text is
 * sent, and swapped back when the model's edits are applied to the real file.
 */

const SECRET_KEY = /(api[-_]?key|secret|token|passw(or)?d|credential|authorization|private[-_]?key)/i;
const KEY_VALUE = /^(\s*(?:-\s+)?["']?([\w.-]+)["']?\s*:\s+)(.*?)(\s+#.*)?$/;
const PLACEHOLDER = /__REDACTED_(\d+)__/g;

function isSafeValue(value: string): boolean {
  const bare = value.replace(/^(['"])(.*)\1$/, "$2").trim();
  if (!bare) return true;
  if (/^__REDACTED_\d+__$/.test(bare)) return true; // already replaced
  if (/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(bare)) return true; // env reference, not a secret
  if (bare === "user_provided") return true;
  if (/^(true|false|null|~|-?\d+(\.\d+)?)$/i.test(bare)) return true;
  if (/^[|>&*[{]/.test(bare)) return true; // block scalars, anchors, flow collections
  return false;
}

export type Redaction = { text: string; secrets: string[] };

const SECRET_NAME = "(?:api[-_]?key|secret|token|passw(?:or)?d|credential|authorization|private[-_]?key)";

/**
 * Secrets that are not the whole value of a `key: value` line: entries of flow
 * maps, command-line arguments, bearer tokens, URLs with credentials, and
 * well-known token shapes anywhere. Each pattern is [prefix kept][secret].
 */
const INLINE: RegExp[] = [
  // { Authorization: "Bearer abc", x-api-key: abc }
  new RegExp(`(["']?[\\w.-]*${SECRET_NAME}[\\w.-]*["']?\\s*:\\s*)(\\$\\{[^}\\s]*\\}|"[^"]*"|'[^']*'|[^\\s,}\\]#"']+)`, "gi"),
  // ["--api-key", "abc"] and --token=abc
  new RegExp(`(--?[\\w-]*${SECRET_NAME}[\\w-]*["']?(?:\\s*[,=]\\s*|\\s+)["']?)(\\$\\{[^}\\s]*\\}|[^\\s,"'\\]}#]+)`, "gi"),
  /(Bearer\s+)([A-Za-z0-9._~+/=-]{8,})/g,
  // scheme://user:password@host
  /(:\/\/[^/\s:@"']+:)([^/\s@"']+)(?=@)/g,
  // ?token=abc&key=abc
  /([?&](?:api[-_]?key|key|token|access_token|secret|password|sig|signature)=)([^&\s"'#]+)/gi,
  /()\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|vck_[A-Za-z0-9]{16,})/g,
];

export function redactSecrets(text: string): Redaction {
  const secrets: string[] = [];
  const take = (secret: string) => {
    secrets.push(secret);
    return `__REDACTED_${secrets.length}__`;
  };
  const lines = text.split("\n").map((original) => {
    let line = original;
    const m = KEY_VALUE.exec(line);
    if (m) {
      const [, prefix, key, value, comment = ""] = m;
      if (SECRET_KEY.test(key) && !isSafeValue(value)) line = `${prefix}${take(value)}${comment}`;
    }
    for (const pattern of INLINE) {
      line = line.replace(pattern, (whole: string, prefix: string, secret: string) =>
        isSafeValue(secret) || /\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(secret) ? whole : `${prefix}${take(secret)}`,
      );
    }
    return line;
  });
  return { text: lines.join("\n"), secrets };
}

export function restoreSecrets(text: string, secrets: string[]): string {
  return text.replace(PLACEHOLDER, (whole, n: string) => secrets[Number(n) - 1] ?? whole);
}

export type TextEdit = { oldText: string; newText: string };

/**
 * Applies search/replace edits written against the redacted text to the real
 * text. Each `oldText` must match exactly once; an empty `oldText` appends.
 */
export function applyEdits(realText: string, edits: TextEdit[]): string {
  let text = realText;
  edits.forEach((edit, i) => {
    // Recomputed per edit: placeholder numbers always describe the current text.
    const { secrets } = redactSecrets(text);
    const oldText = restoreSecrets(edit.oldText, secrets);
    const newText = restoreSecrets(edit.newText, secrets);
    if (/__REDACTED_\d+__/.test(newText)) {
      throw new Error(`Edit ${i + 1}: unknown redaction placeholder in the new text`);
    }
    if (!oldText) {
      text = `${text.replace(/\n*$/, "\n")}${newText.replace(/\n*$/, "\n")}`;
      return;
    }
    const first = text.indexOf(oldText);
    if (first === -1) {
      throw new Error(`Edit ${i + 1}: the text to replace was not found in the current file`);
    }
    if (text.indexOf(oldText, first + 1) !== -1) {
      throw new Error(`Edit ${i + 1}: the text to replace matches more than once; include more context`);
    }
    text = text.slice(0, first) + newText + text.slice(first + oldText.length);
  });
  return text;
}
