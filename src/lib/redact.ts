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
  if (/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(bare)) return true; // env reference, not a secret
  if (bare === "user_provided") return true;
  if (/^(true|false|null|~|-?\d+(\.\d+)?)$/i.test(bare)) return true;
  if (/^[|>&*[{]/.test(bare)) return true; // block scalars, anchors, flow collections
  return false;
}

export type Redaction = { text: string; secrets: string[] };

export function redactSecrets(text: string): Redaction {
  const secrets: string[] = [];
  const lines = text.split("\n").map((line) => {
    const m = KEY_VALUE.exec(line);
    if (!m) return line;
    const [, prefix, key, value, comment = ""] = m;
    if (!SECRET_KEY.test(key) || isSafeValue(value)) return line;
    secrets.push(value);
    return `${prefix}__REDACTED_${secrets.length}__${comment}`;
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
