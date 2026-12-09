import type { Document, Filter } from "mongodb";
import { HttpError } from "./errors";
import { ObjectId, collection, db } from "./mongo";

/**
 * Read access to LibreChat conversations ("chat logs").
 *
 * In `conversations` and `messages` the `user` field is the user's id as a
 * string (not an ObjectId), and a conversation is addressed by its
 * `conversationId` (a UUID), not by `_id`.
 */

export type ChatOwner = { id: string; name: string; email: string } | null;

export type ChatSummary = {
  conversationId: string;
  title: string;
  userId: string;
  /** null when the account no longer exists. */
  user: ChatOwner;
  endpoint: string | null;
  model: string | null;
  messageCount: number;
  createdAt: string | null;
  updatedAt: string | null;
  archived: boolean;
  temporary: boolean;
};

export type MessagePartKind = "text" | "think" | "tool" | "image" | "error" | "other";

export type MessagePart = {
  kind: MessagePartKind;
  /** Short heading for non-text parts, e.g. the tool name. */
  label?: string;
  text: string;
  truncated?: boolean;
};

export type ChatMessage = {
  messageId: string;
  parentMessageId: string | null;
  role: "user" | "assistant";
  sender: string;
  model: string | null;
  endpoint: string | null;
  createdAt: string | null;
  parts: MessagePart[];
  files: string[];
  error: boolean;
  unfinished: boolean;
  tokenCount: number | null;
  feedback: string | null;
  /** Position among messages that answer the same parent (edits and regenerations). */
  branch: { index: number; of: number } | null;
};

export type ChatThread = {
  conversation: ChatSummary;
  messages: ChatMessage[];
  /** True when the conversation has more messages than were returned. */
  truncated: boolean;
  /** True when some message has alternatives, so the list is not one linear thread. */
  branched: boolean;
};

const MAX_MESSAGES = 1000;
const MAX_TEXT = 60_000;
const MAX_TOOL_TEXT = 4_000;
const CONVERSATION_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

function iso(v: unknown): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (typeof v === "string" || typeof v === "number") {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function assertConversationId(id: string): string {
  if (!CONVERSATION_ID.test(id)) throw new HttpError(400, "Invalid conversation id");
  return id;
}

/* ----------------------------- pure helpers ----------------------------- */

function clip(text: string, max: number): { text: string; truncated?: boolean } {
  if (text.length <= max) return { text };
  return { text: `${text.slice(0, max)}\n… (${text.length - max} more characters not shown)`, truncated: true };
}

/** LibreChat writes part bodies either as a plain string or as `{ value: string }`. */
function partBody(v: unknown): string {
  if (typeof v === "string") return v;
  if (isRecord(v) && typeof v.value === "string") return v.value;
  return "";
}

function compactJson(v: unknown): string {
  if (typeof v === "string") {
    // Tool arguments are usually a JSON string; indent it so it can be read.
    if (/^\s*[[{]/.test(v)) {
      try {
        return JSON.stringify(JSON.parse(v), null, 2);
      } catch {
        return v;
      }
    }
    return v;
  }
  if (v === undefined || v === null) return "";
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

/** Never hand a data: URL (possibly megabytes of base64) to the browser as text. */
function describeUrl(url: unknown): string {
  if (typeof url !== "string" || !url) return "";
  if (url.startsWith("data:")) return `inline ${url.slice(5, url.indexOf(";") > 0 ? url.indexOf(";") : 30)} data`;
  return url.length > 300 ? `${url.slice(0, 300)}…` : url;
}

/**
 * Turns one stored message into display parts. Newer LibreChat messages carry a
 * `content` array of typed parts; older and user-written ones only have `text`.
 */
export function messageParts(doc: Record<string, unknown>): MessagePart[] {
  const parts: MessagePart[] = [];
  const content = Array.isArray(doc.content) ? doc.content : [];

  for (const raw of content) {
    if (!isRecord(raw)) continue;
    const type = typeof raw.type === "string" ? raw.type : "";
    switch (type) {
      case "text": {
        const body = partBody(raw.text);
        if (body.trim()) parts.push({ kind: "text", ...clip(body, MAX_TEXT) });
        break;
      }
      case "think": {
        const body = partBody(raw.think);
        if (body.trim()) parts.push({ kind: "think", label: "Reasoning", ...clip(body, MAX_TOOL_TEXT) });
        break;
      }
      case "tool_call": {
        const call = isRecord(raw.tool_call) ? raw.tool_call : {};
        const fn = isRecord(call.function) ? call.function : {};
        const name = str(call.name) ?? str(fn.name) ?? str(call.type) ?? "tool";
        const args = compactJson(call.args ?? fn.arguments);
        const output = compactJson(call.output ?? fn.output);
        const body = [args && `Input:\n${args}`, output && `Output:\n${output}`].filter(Boolean).join("\n\n");
        parts.push({ kind: "tool", label: `Tool call: ${name}`, ...clip(body || "(no input or output stored)", MAX_TOOL_TEXT) });
        break;
      }
      case "image_file": {
        const file = isRecord(raw.image_file) ? raw.image_file : {};
        const name = str(file.filename) ?? str(file.filepath) ?? str(file.file_id) ?? "image";
        parts.push({ kind: "image", label: "Image", text: describeUrl(name) });
        break;
      }
      case "image_url": {
        const url = isRecord(raw.image_url) ? raw.image_url.url : raw.image_url;
        parts.push({ kind: "image", label: "Image", text: describeUrl(url) || "image" });
        break;
      }
      case "error": {
        const body = partBody(raw.error) || compactJson(raw.error);
        parts.push({ kind: "error", label: "Error", ...clip(body || "Unknown error", MAX_TOOL_TEXT) });
        break;
      }
      default: {
        // agent_update, summary, video_url, input_audio and whatever comes next.
        const body = partBody(raw[type]) || partBody(raw.text);
        parts.push({ kind: "other", label: type || "part", ...clip(body, MAX_TOOL_TEXT) });
      }
    }
  }

  const hasBody = parts.some((p) => p.kind === "text" || p.kind === "error");
  const text = typeof doc.text === "string" ? doc.text : "";
  if (!hasBody && text.trim()) {
    const kind: MessagePartKind = doc.error === true ? "error" : "text";
    parts.unshift({ kind, ...(kind === "error" ? { label: "Error" } : {}), ...clip(text, MAX_TEXT) });
  }
  return parts;
}

/** One message as plain text, for transcripts and previews. */
export function messageToPlainText(doc: Record<string, unknown>): string {
  return messageParts(doc)
    .map((p) => {
      if (p.kind === "text") return p.text;
      if (p.kind === "think") return `[reasoning] ${p.text}`;
      if (p.kind === "tool") return `[${p.label}]\n${p.text}`;
      if (p.kind === "image") return `[image: ${p.text}]`;
      if (p.kind === "error") return `[error] ${p.text}`;
      return p.text ? `[${p.label}] ${p.text}` : `[${p.label}]`;
    })
    .join("\n\n")
    .trim();
}

function fileNames(doc: Record<string, unknown>): string[] {
  if (!Array.isArray(doc.files)) return [];
  return doc.files
    .map((f) => (isRecord(f) ? (str(f.filename) ?? str(f.filepath) ?? str(f.file_id)) : null))
    .filter((n): n is string => Boolean(n))
    .map((n) => (n.length > 120 ? `${n.slice(0, 120)}…` : n));
}

/**
 * Sorts by creation time and numbers messages that share a parent. LibreChat
 * keeps every edit and regeneration, so two messages with the same parent are
 * alternatives of each other rather than consecutive turns.
 */
export function toThread(docs: Array<Record<string, unknown>>): { messages: ChatMessage[]; branched: boolean } {
  const sorted = [...docs].sort((a, b) => {
    const ta = Date.parse(iso(a.createdAt) ?? "") || 0;
    const tb = Date.parse(iso(b.createdAt) ?? "") || 0;
    return ta - tb || String(a._id ?? "").localeCompare(String(b._id ?? ""));
  });

  const siblings = new Map<string, string[]>();
  for (const d of sorted) {
    const parent = str(d.parentMessageId);
    const id = str(d.messageId);
    if (!parent || !id) continue;
    siblings.set(parent, [...(siblings.get(parent) ?? []), id]);
  }

  let branched = false;
  const messages = sorted.map((d): ChatMessage => {
    const messageId = str(d.messageId) ?? String(d._id ?? "");
    const parent = str(d.parentMessageId);
    const group = parent ? (siblings.get(parent) ?? []) : [];
    const branch = group.length > 1 ? { index: group.indexOf(messageId) + 1, of: group.length } : null;
    if (branch) branched = true;
    const byUser = d.isCreatedByUser === true;
    const feedback = isRecord(d.feedback) ? str(d.feedback.rating) : null;
    return {
      messageId,
      parentMessageId: parent,
      role: byUser ? "user" : "assistant",
      sender: str(d.sender) ?? (byUser ? "User" : "Assistant"),
      model: str(d.model),
      endpoint: str(d.endpoint),
      createdAt: iso(d.createdAt),
      parts: messageParts(d),
      files: fileNames(d),
      error: d.error === true,
      unfinished: d.unfinished === true,
      tokenCount: typeof d.tokenCount === "number" ? d.tokenCount : null,
      feedback,
      branch,
    };
  });
  return { messages, branched };
}

/** Compact plain-text transcript, capped so it fits in a model prompt. */
export function toTranscript(thread: ChatThread, maxChars = 24_000): string {
  const c = thread.conversation;
  const header = [
    `Conversation "${c.title}" (${c.conversationId})`,
    `Owner: ${c.user ? `${c.user.name || "(no name)"} <${c.user.email}>` : `deleted account ${c.userId}`}`,
    `Messages: ${c.messageCount}${thread.branched ? " (contains edited or regenerated alternatives)" : ""}`,
  ].join("\n");

  const lines: string[] = [];
  let used = header.length;
  let omitted = 0;
  for (const m of thread.messages) {
    const who = m.role === "user" ? "User" : `Assistant${m.model ? ` (${m.model})` : ""}`;
    const flags = [m.error && "error", m.unfinished && "unfinished", m.branch && `alternative ${m.branch.index}/${m.branch.of}`]
      .filter(Boolean)
      .join(", ");
    const body = m.parts
      .map((p) => (p.kind === "text" ? p.text : `[${p.label ?? p.kind}] ${p.text}`))
      .join("\n")
      .trim();
    const line = `${who}${flags ? ` [${flags}]` : ""}: ${body || "(empty)"}`;
    if (used + line.length > maxChars) {
      omitted++;
      continue;
    }
    used += line.length + 2;
    lines.push(line);
  }
  const tail = omitted || thread.truncated ? `\n\n(${omitted ? `${omitted} messages omitted to fit. ` : ""}${thread.truncated ? "Only the first part of this conversation was loaded." : ""})` : "";
  return `${header}\n\n${lines.join("\n\n")}${tail}`;
}

/* ------------------------------ database -------------------------------- */

async function ownersOf(userIds: string[]): Promise<Map<string, NonNullable<ChatOwner>>> {
  const oids = [...new Set(userIds)].filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  const owners = new Map<string, NonNullable<ChatOwner>>();
  if (!oids.length) return owners;
  const docs = await (await collection("users"))
    .find({ _id: { $in: oids } }, { projection: { name: 1, username: 1, email: 1 } })
    .toArray();
  for (const u of docs) {
    owners.set(String(u._id), {
      id: String(u._id),
      name: str(u.name) ?? str(u.username) ?? "",
      email: str(u.email) ?? "",
    });
  }
  return owners;
}

function toSummary(doc: Document, owners: Map<string, NonNullable<ChatOwner>>, messageCount: number): ChatSummary {
  const userId = String(doc.user ?? "");
  return {
    conversationId: String(doc.conversationId ?? ""),
    title: str(doc.title) ?? "New Chat",
    userId,
    user: owners.get(userId) ?? null,
    endpoint: str(doc.endpoint) ?? str(doc.endpointType),
    model: str(doc.model) ?? str(doc.agent_id) ?? str(doc.spec),
    messageCount,
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt) ?? iso(doc.createdAt),
    archived: doc.isArchived === true,
    temporary: doc.isTemporary === true,
  };
}

const SUMMARY_PROJECTION = {
  conversationId: 1,
  title: 1,
  user: 1,
  endpoint: 1,
  endpointType: 1,
  model: 1,
  agent_id: 1,
  spec: 1,
  createdAt: 1,
  updatedAt: 1,
  isArchived: 1,
  isTemporary: 1,
} as const;

export type ListConversationsOptions = { userId?: string; search?: string; limit?: number; skip?: number };

export async function listConversations(opts: ListConversationsOptions = {}) {
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 25) || 25, 1), 100);
  const skip = Math.max(Math.trunc(opts.skip ?? 0) || 0, 0);
  const filter: Filter<Document> = {};

  const userId = opts.userId?.trim();
  if (userId) {
    if (!ObjectId.isValid(userId)) throw new HttpError(400, "Invalid user id");
    filter.user = userId;
  }
  const search = opts.search?.trim();
  if (search) filter.title = new RegExp(escapeRegex(search.slice(0, 200)), "i");

  const conversations = await collection("conversations");
  const [docs, total] = await Promise.all([
    conversations
      .find(filter, { projection: SUMMARY_PROJECTION, maxTimeMS: 10_000 })
      .sort({ updatedAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .toArray(),
    conversations.countDocuments(filter, { maxTimeMS: 10_000 }),
  ]);

  const ids = docs.map((d) => String(d.conversationId ?? "")).filter(Boolean);
  const [owners, counts] = await Promise.all([
    ownersOf([...docs.map((d) => String(d.user ?? "")), ...(userId ? [userId] : [])]),
    ids.length
      ? (await collection("messages"))
          .aggregate<{ _id: string; n: number }>(
            [{ $match: { conversationId: { $in: ids } } }, { $group: { _id: "$conversationId", n: { $sum: 1 } } }],
            { maxTimeMS: 10_000 },
          )
          .toArray()
      : [],
  ]);
  const countById = new Map(counts.map((c) => [c._id, c.n]));

  return {
    conversations: docs.map((d) => toSummary(d, owners, countById.get(String(d.conversationId)) ?? 0)),
    total,
    limit,
    skip,
    /** The account the list is filtered to, when a user filter is set. */
    user: userId ? (owners.get(userId) ?? { id: userId, name: "", email: "" }) : null,
  };
}

/** One conversation with its messages, oldest first. */
export async function getConversation(conversationId: string): Promise<ChatThread> {
  assertConversationId(conversationId);
  const convo = await (await collection("conversations")).findOne(
    { conversationId },
    { projection: SUMMARY_PROJECTION, sort: { updatedAt: -1 } },
  );
  if (!convo) throw new HttpError(404, "Conversation not found");

  const messages = await collection("messages");
  const filter = { conversationId, user: String(convo.user ?? "") };
  const [docs, messageCount, owners] = await Promise.all([
    messages
      .find(filter, { maxTimeMS: 10_000 })
      .sort({ createdAt: 1, _id: 1 })
      .limit(MAX_MESSAGES)
      .toArray(),
    messages.countDocuments(filter, { maxTimeMS: 10_000 }),
    ownersOf([String(convo.user ?? "")]),
  ]);

  const { messages: thread, branched } = toThread(docs);
  return {
    conversation: toSummary(convo, owners, messageCount),
    messages: thread,
    truncated: messageCount > docs.length,
    branched,
  };
}

/** A conversation as compact plain text (for the assistant). */
export async function getConversationTranscript(conversationId: string, maxChars?: number): Promise<string> {
  return toTranscript(await getConversation(conversationId), maxChars);
}

/**
 * Deletes a conversation with its messages, stored tool calls and share links.
 * This is a database-level delete: LibreChat's search index (Meilisearch) keeps
 * the entry until LibreChat next syncs it.
 */
export async function deleteConversation(conversationId: string) {
  assertConversationId(conversationId);
  const conversations = await collection("conversations");
  const convo = await conversations.findOne({ conversationId }, { projection: { user: 1, title: 1 } });
  if (!convo) throw new HttpError(404, "Conversation not found");

  const existing = new Set(
    (await (await db()).listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name),
  );
  const deleted: Record<string, number> = {};
  // Dependents first, so a failure part-way never leaves messages without their conversation row.
  for (const name of ["messages", "toolcalls", "sharedlinks"]) {
    if (!existing.has(name)) continue;
    const res = await (await collection(name)).deleteMany({ conversationId });
    if (res.deletedCount) deleted[name] = res.deletedCount;
  }
  const res = await conversations.deleteMany({ conversationId });
  deleted.conversations = res.deletedCount;

  return {
    conversationId,
    title: str(convo.title) ?? "New Chat",
    userId: String(convo.user ?? ""),
    deleted,
  };
}
