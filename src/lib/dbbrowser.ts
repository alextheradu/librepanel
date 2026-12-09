import { createHash } from "node:crypto";
import { BSON, type Document, type Sort } from "mongodb";
import { HttpError } from "./errors";
import { ObjectId, db } from "./mongo";

/**
 * Raw MongoDB browser. Everything here is reachable only by a panel admin, but
 * the guard rails still hold on the server:
 *  - `configs` and `system.*` are read-only,
 *  - queries cannot run server-side JavaScript,
 *  - credential fields are masked on the way out and cannot be written,
 *  - a collection must already exist in the database.
 */

const { EJSON } = BSON;

export const HIDDEN = "[hidden]";
export const PAGE_SIZE = 25;
const MAX_LIMIT = 100;
const MAX_TIME_MS = 5_000;
const MAX_DEPTH = 40;
const MAX_NODES = 5_000;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/* ----------------------------- write policy ----------------------------- */

/** The official LibreChat admin panel owns `configs` (encoded keys, versioning). */
const READ_ONLY = new Set(["configs"]);

export function isReadOnlyCollection(name: string): boolean {
  return READ_ONLY.has(name) || name.startsWith("system.");
}

export function assertWritable(name: string) {
  if (isReadOnlyCollection(name)) {
    throw new HttpError(403, `The \`${name}\` collection is read-only in this panel`);
  }
}

/* ------------------------------- masking -------------------------------- */

/** Collections whose documents are mostly credentials; name-based masking applies at the top level. */
const CREDENTIAL_COLLECTIONS = new Set([
  "users",
  "sessions",
  "tokens",
  "keys",
  "pluginauths",
  "agentapikeys",
  "skillsynccredentials",
  "refreshtokenbridges",
  "openidrefreshflights",
]);

const EXPLICIT: Record<string, string[]> = {
  users: ["password", "totpSecret", "backupCodes", "refreshToken"],
  sessions: ["refreshTokenHash"],
  tokens: ["token"],
  keys: ["value"],
  pluginauths: ["value"],
};

const CREDENTIAL_NAME = /pass(word|wd)?|secret|token|hash|backupcodes/i;

/** Key names that are a credential wherever they appear, at any depth, in any collection. */
const ALWAYS_HIDDEN =
  /^(password|passwd|totpSecret|backupCodes|refreshTokenHash|keyHash|client_secret|clientSecret|api_key|apiKey|access_token|accessToken|refresh_token|refreshToken|privateKey|private_key)$/;

/**
 * Looser match for key names that hold a credential in practice but are spelled
 * many ways (oauth_client_secret, x-api-key, Authorization, ...).
 */
const HIDDEN_PART = /secret|passw(or)?d|passwd|api[_-]?key|access[_-]?token|refresh[_-]?token|private[_-]?key|authorization|credential/i;

/** Maps whose values are credentials more often than not: HTTP headers and process environments. */
const SECRET_MAP = /^(headers|env)$/i;

const isHiddenKey = (key: string) => ALWAYS_HIDDEN.test(key) || HIDDEN_PART.test(key);

/** Is the top-level field `key` of `collection` a credential? */
export function isSensitiveField(collection: string, key: string): boolean {
  if (key === "_id") return false;
  if (EXPLICIT[collection]?.includes(key)) return true;
  if (CREDENTIAL_COLLECTIONS.has(collection) && CREDENTIAL_NAME.test(key)) return true;
  return isHiddenKey(key);
}

const present = (v: unknown) => v !== null && v !== undefined;

function maskEntry(key: string, value: unknown, depth: number): unknown {
  if (isHiddenKey(key)) return present(value) ? HIDDEN : value;
  if (SECRET_MAP.test(key) && isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, present(v) ? HIDDEN : v]));
  }
  return maskDeep(value, depth + 1);
}

function maskDeep(value: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) return value;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, depth + 1));
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskEntry(k, v, depth)]));
}

/** Copy of `doc` with every credential replaced by the fixed marker. */
export function maskDocument(collection: string, doc: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc)) {
    if (isSensitiveField(collection, k)) out[k] = present(v) ? HIDDEN : v;
    else out[k] = maskEntry(k, v, 0);
  }
  return out;
}

export function containsHidden(value: unknown, depth = 0): boolean {
  if (value === HIDDEN) return true;
  if (depth > MAX_DEPTH) return false;
  if (Array.isArray(value)) return value.some((v) => containsHidden(v, depth + 1));
  if (isRecord(value)) return Object.values(value).some((v) => containsHidden(v, depth + 1));
  return false;
}

/* ----------------------------- Extended JSON ---------------------------- */

/** Parses Extended JSON text into BSON values (`{"$oid": ...}` becomes an ObjectId, `{"$date": ...}` a Date). */
export function parseEjson(text: string, what: string): unknown {
  try {
    return EJSON.parse(text, { relaxed: true });
  } catch (e) {
    throw new HttpError(400, `${what} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Plain JSON-compatible form of BSON values, safe to send through `Response.json`. */
export function toEjson(value: unknown): unknown {
  return EJSON.serialize(value as Document, { relaxed: true });
}

/** Stable text form used to compare two values and to detect concurrent edits. */
export function canonical(value: unknown): string {
  return EJSON.stringify(value as Document, { relaxed: false });
}

export function etagOf(doc: Record<string, unknown>): string {
  return createHash("sha256").update(canonical(doc)).digest("hex").slice(0, 32);
}

/* ---------------------------- query sanitizer --------------------------- */

/** Operators that run JavaScript on the database server or write somewhere else. */
const FORBIDDEN_OPERATORS = new Set(["$where", "$function", "$accumulator", "$out", "$merge"]);

/** Does a dotted field path lead to (or through) a credential field? */
function namesHiddenField(collection: string | undefined, path: string): boolean {
  const segments = path.split(".").filter(Boolean);
  if (!segments.length) return false;
  if (collection && isSensitiveField(collection, segments[0])) return true;
  return segments.some(isHiddenKey);
}

const hiddenFieldError = (what: string) =>
  new HttpError(400, `Queries cannot use credential fields (${what}): their values are hidden, and matching on them would reveal them`);

type QueryScope = { collection?: string; nodes: number };

/**
 * Rejects server-side JavaScript, and any reference to a masked field. Without
 * the second check a hidden value could be read back one guess at a time
 * through match counts ({"password": {"$regex": "^..."}}).
 */
function walkQuery(value: unknown, depth: number, scope: QueryScope, inExpr = false) {
  if (++scope.nodes > MAX_NODES) throw new HttpError(400, "The filter is too large");
  if (depth > MAX_DEPTH) throw new HttpError(400, "The filter is nested too deeply");
  if (typeof value === "string") {
    if (/^\$\$(ROOT|CURRENT)$/.test(value)) throw new HttpError(400, `${value} (the whole document) is not allowed in a filter`);
    if (value.startsWith("$")) {
      const path = value.replace(/^\$+/, "").replace(/^(ROOT|CURRENT)\./, "");
      if (namesHiddenField(scope.collection, path)) throw hiddenFieldError(value);
    } else if (inExpr && namesHiddenField(scope.collection, value)) {
      // e.g. {"$getField": "password"}
      throw hiddenFieldError(value);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value) walkQuery(v, depth + 1, scope, inExpr);
    return;
  }
  if (!isRecord(value)) return;
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_OPERATORS.has(k)) throw new HttpError(400, `The operator ${k} is not allowed here`);
    if (!k.startsWith("$") && namesHiddenField(scope.collection, k)) throw hiddenFieldError(k);
    walkQuery(v, depth + 1, scope, inExpr || k === "$expr");
  }
}

/**
 * Parses and vets a filter typed by the admin. Empty text means "everything".
 * Pass the collection so its own credential fields are recognised too.
 */
export function parseFilter(text: string | null | undefined, collection?: string): Document {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return {};
  const parsed = parseEjson(trimmed, "The filter");
  if (!isRecord(parsed)) throw new HttpError(400, "The filter must be a JSON object, for example {\"role\": \"ADMIN\"}");
  walkQuery(parsed, 0, { collection, nodes: 0 });
  return parsed as Document;
}

/** Parses a sort such as {"createdAt": -1}. Empty text sorts newest `_id` first. */
export function parseSort(text: string | null | undefined, collection?: string): Sort {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return { _id: -1 };
  const parsed = parseEjson(trimmed, "The sort");
  if (!isRecord(parsed)) throw new HttpError(400, "The sort must be a JSON object, for example {\"createdAt\": -1}");
  const entries = Object.entries(parsed);
  if (!entries.length) return { _id: -1 };
  if (entries.length > 8) throw new HttpError(400, "Sort on at most 8 fields");
  const sort: Record<string, 1 | -1> = {};
  for (const [field, dir] of entries) {
    if (!field || field.startsWith("$")) throw new HttpError(400, `"${field}" is not a field name`);
    if (namesHiddenField(collection, field)) throw hiddenFieldError(field);
    if (dir !== 1 && dir !== -1) throw new HttpError(400, `Sort direction for "${field}" must be 1 or -1`);
    sort[field] = dir;
  }
  return sort;
}

/* ------------------------------ edit logic ------------------------------ */

function assertPlainKeys(value: unknown, path: string, depth: number) {
  if (depth > MAX_DEPTH) throw new HttpError(400, "The document is nested too deeply");
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertPlainKeys(v, `${path}[${i}]`, depth + 1));
    return;
  }
  if (!isRecord(value)) return;
  for (const [k, v] of Object.entries(value)) {
    const here = path ? `${path}.${k}` : k;
    if (k.startsWith("$")) throw new HttpError(400, `Field names cannot start with "$" (${here})`);
    if (depth === 0 && (k === "" || k.includes("."))) {
      throw new HttpError(400, `Top-level field names cannot be empty or contain "." (${here})`);
    }
    assertPlainKeys(v, here, depth + 1);
  }
}

export type DocumentChange = { set: Record<string, unknown>; unset: string[] };

/**
 * Works out which top-level fields an edit changes.
 *
 * `shown` is the masked document the editor displayed and `edited` is what came
 * back. Only fields whose value differs are written, so untouched fields keep
 * their exact stored BSON types, and a credential can never be overwritten with
 * the marker text.
 */
export function diffDocument(
  collection: string,
  shown: Record<string, unknown>,
  edited: unknown,
): DocumentChange {
  if (!isRecord(edited)) throw new HttpError(400, "A document must be a JSON object");
  assertPlainKeys(edited, "", 0);

  if (!("_id" in edited) || canonical({ v: edited._id }) !== canonical({ v: shown._id })) {
    throw new HttpError(400, "`_id` cannot be changed. Insert a new document and delete this one instead.");
  }

  const change: DocumentChange = { set: {}, unset: [] };
  for (const key of new Set([...Object.keys(shown), ...Object.keys(edited)])) {
    if (key === "_id") continue;
    const inEdited = key in edited;
    const before = shown[key];
    const after = edited[key];

    if (isSensitiveField(collection, key)) {
      // Leaving the marker in place, or deleting the line, both mean "keep the stored value".
      if (!inEdited || canonical({ v: after }) === canonical({ v: before })) continue;
      throw new HttpError(400, `\`${key}\` holds a credential and cannot be changed here`);
    }
    if (inEdited && key in shown && canonical({ v: after }) === canonical({ v: before })) continue;
    if (containsHidden(before) || containsHidden(after)) {
      throw new HttpError(400, `\`${key}\` contains hidden credentials and cannot be edited here`);
    }
    if (inEdited) change.set[key] = after;
    else change.unset.push(key);
  }
  return change;
}

/** Vets a document about to be inserted. */
export function prepareInsert(collection: string, parsed: unknown): Record<string, unknown> {
  if (!isRecord(parsed)) throw new HttpError(400, "A document must be a JSON object");
  assertPlainKeys(parsed, "", 0);
  if (containsHidden(parsed)) {
    throw new HttpError(400, `Replace every "${HIDDEN}" marker with a real value, or remove the field`);
  }
  if ("_id" in parsed && (parsed._id === null || Array.isArray(parsed._id))) {
    throw new HttpError(400, "`_id` cannot be null or a list");
  }
  // Credential fields may be supplied on insert (there is nothing stored to protect yet).
  void collection;
  return parsed;
}

/** One-line summary of a document for list rows. */
export function previewOf(doc: Record<string, unknown>, max = 240): string {
  const pieces: string[] = [];
  let used = 0;
  for (const [k, v] of Object.entries(doc)) {
    if (k === "_id" || k === "__v") continue;
    let text: string;
    if (v === null || v === undefined) text = "null";
    else if (typeof v === "string") text = JSON.stringify(v.length > 60 ? `${v.slice(0, 60)}…` : v);
    else if (typeof v === "number" || typeof v === "boolean") text = String(v);
    else if (v instanceof Date) text = Number.isNaN(v.getTime()) ? "Invalid Date" : v.toISOString();
    else if (v instanceof ObjectId) text = String(v);
    else if (Array.isArray(v)) text = `[${v.length} item${v.length === 1 ? "" : "s"}]`;
    else if (isRecord(v)) text = `{${Object.keys(v).length} field${Object.keys(v).length === 1 ? "" : "s"}}`;
    else text = String((v as { _bsontype?: string })._bsontype ?? typeof v);
    const piece = `${k}: ${text}`;
    if (used + piece.length > max) {
      pieces.push("…");
      break;
    }
    used += piece.length + 2;
    pieces.push(piece);
  }
  return pieces.join(", ");
}

/**
 * `_id` values are usually ObjectIds but LibreChat also stores string ids, so
 * an id from a URL is looked up as each type it could be.
 */
export function idCandidates(raw: string): unknown[] {
  if (!raw || raw.length > 512) throw new HttpError(400, "Invalid document id");
  const candidates: unknown[] = [];
  if (/^[0-9a-fA-F]{24}$/.test(raw)) candidates.push(new ObjectId(raw));
  candidates.push(raw);
  if (/^-?\d{1,15}$/.test(raw)) candidates.push(Number(raw));
  return candidates;
}

/* ------------------------------ database -------------------------------- */

export type CollectionInfo = { name: string; count: number; readOnly: boolean };

async function collectionNames(): Promise<string[]> {
  const list = await (await db()).listCollections({}, { nameOnly: true }).toArray();
  return list.map((c) => c.name).sort((a, b) => a.localeCompare(b));
}

/** The collection handle, but only for a name that already exists in the database. */
async function existingCollection(name: string) {
  if (typeof name !== "string" || !name || name.length > 255) throw new HttpError(400, "Invalid collection name");
  if (!(await collectionNames()).includes(name)) throw new HttpError(404, `No collection named "${name}"`);
  return (await db()).collection(name);
}

export async function listCollections(): Promise<{ database: string; collections: CollectionInfo[] }> {
  const database = await db();
  const names = await collectionNames();
  const collections = await Promise.all(
    names.map(async (name) => ({
      name,
      count: await database
        .collection(name)
        .estimatedDocumentCount({ maxTimeMS: MAX_TIME_MS })
        .catch(() => 0),
      readOnly: isReadOnlyCollection(name),
    })),
  );
  return { database: database.databaseName, collections };
}

export type FindOptions = { filter?: string | null; sort?: string | null; skip?: number; limit?: number };

export type DocumentRow = { id: string; idType: string; preview: string };

function idTypeOf(id: unknown): string {
  if (id instanceof ObjectId) return "ObjectId";
  return typeof id;
}

/** Runs a vetted query and maps driver errors (bad operator, timeout) to a 400. */
async function runQuery<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const message = e instanceof Error ? e.message : String(e);
    if (/exceeded time limit|MaxTimeMSExpired/i.test(message)) {
      throw new HttpError(400, "The query took longer than 5 seconds and was stopped. Narrow the filter.");
    }
    if ((e as { name?: string }).name === "MongoServerError") {
      // Not the server's message: a failed conversion quotes the value it choked on,
      // which may be a hidden field.
      const { codeName, code } = e as { codeName?: string; code?: number };
      throw new HttpError(400, `MongoDB rejected the query (${codeName ?? `error ${code ?? "unknown"}`}). Check the operators and value types.`);
    }
    throw e;
  }
}

/** One page of documents, already masked. `filter` and `sort` are Extended JSON text. */
export async function findDocuments(name: string, opts: FindOptions = {}) {
  const coll = await existingCollection(name);
  const filter = parseFilter(opts.filter, name);
  const sort = parseSort(opts.sort, name);
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? PAGE_SIZE) || PAGE_SIZE, 1), MAX_LIMIT);
  const skip = Math.min(Math.max(Math.trunc(opts.skip ?? 0) || 0, 0), 1_000_000);

  const [docs, total] = await runQuery(() =>
    Promise.all([
      coll.find(filter, { maxTimeMS: MAX_TIME_MS }).sort(sort).skip(skip).limit(limit).toArray(),
      coll.countDocuments(filter, { maxTimeMS: MAX_TIME_MS }),
    ]),
  );

  const masked = docs.map((d) => maskDocument(name, d));
  return {
    collection: name,
    readOnly: isReadOnlyCollection(name),
    total,
    skip,
    limit,
    rows: masked.map((d): DocumentRow => ({ id: String(d._id), idType: idTypeOf(d._id), preview: previewOf(d) })),
    /** Full masked documents as Extended JSON values, for callers that want more than the preview. */
    documents: masked.map((d) => toEjson(d)),
  };
}

async function loadDocument(name: string, id: string) {
  const coll = await existingCollection(name);
  const doc = await coll.findOne({ _id: { $in: idCandidates(id) } } as Document, { maxTimeMS: MAX_TIME_MS });
  if (!doc) throw new HttpError(404, "Document not found");
  return { coll, doc };
}

export type DocumentView = {
  collection: string;
  id: string;
  idType: string;
  readOnly: boolean;
  /** Masked document as an Extended JSON value. */
  document: unknown;
  /** Top-level fields shown as the hidden marker. */
  hiddenFields: string[];
  etag: string;
};

function toView(name: string, doc: Record<string, unknown>): DocumentView {
  const masked = maskDocument(name, doc);
  return {
    collection: name,
    id: String(doc._id),
    idType: idTypeOf(doc._id),
    readOnly: isReadOnlyCollection(name),
    document: toEjson(masked),
    hiddenFields: Object.keys(masked).filter((k) => containsHidden(masked[k])),
    etag: etagOf(masked),
  };
}

export async function getDocument(name: string, id: string): Promise<DocumentView> {
  const { doc } = await loadDocument(name, id);
  return toView(name, doc);
}

/**
 * Applies an edited document. `editedText` is Extended JSON; only the top-level
 * fields that differ from the stored document are written.
 */
export async function updateDocument(name: string, id: string, editedText: string, expectedEtag?: string) {
  assertWritable(name);
  const { coll, doc } = await loadDocument(name, id);
  const shown = maskDocument(name, doc);
  if (expectedEtag && etagOf(shown) !== expectedEtag) {
    throw new HttpError(409, "This document changed since you opened it. Reload it and reapply your edit.");
  }
  const change = diffDocument(name, shown, parseEjson(editedText, "The document"));
  const fields = [...Object.keys(change.set), ...change.unset];
  if (!fields.length) return { ...toView(name, doc), changed: [] as string[] };

  const update: Document = {};
  if (Object.keys(change.set).length) update.$set = change.set;
  if (change.unset.length) update.$unset = Object.fromEntries(change.unset.map((k) => [k, ""]));
  await runQuery(() => coll.updateOne({ _id: doc._id }, update));

  const after = await coll.findOne({ _id: doc._id });
  return { ...toView(name, after ?? doc), changed: fields };
}

export async function deleteDocument(name: string, id: string) {
  assertWritable(name);
  const { coll, doc } = await loadDocument(name, id);
  const res = await coll.deleteOne({ _id: doc._id });
  return { collection: name, id: String(doc._id), deleted: res.deletedCount === 1 };
}

export async function insertDocument(name: string, text: string) {
  assertWritable(name);
  const coll = await existingCollection(name);
  const doc = prepareInsert(name, parseEjson(text, "The document"));
  try {
    const res = await coll.insertOne(doc as Document);
    return { collection: name, id: String(res.insertedId) };
  } catch (e) {
    if ((e as { code?: number }).code === 11000) {
      throw new HttpError(409, "A document with this _id or another unique field already exists");
    }
    if ((e as { name?: string }).name === "MongoServerError") {
      throw new HttpError(400, `MongoDB rejected the document: ${e instanceof Error ? e.message : String(e)}`);
    }
    throw e;
  }
}
