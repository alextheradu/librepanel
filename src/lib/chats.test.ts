import { describe, expect, it } from "vitest";
import { assertConversationId, messageParts, messageToPlainText, toThread, toTranscript, type ChatThread } from "./chats";

describe("conversation ids", () => {
  it("accepts UUIDs and rejects anything that could be a query", () => {
    expect(assertConversationId("3f2b8c1e-6d7a-4c1b-9e0f-1a2b3c4d5e6f")).toBe("3f2b8c1e-6d7a-4c1b-9e0f-1a2b3c4d5e6f");
    expect(() => assertConversationId("")).toThrow(/Invalid conversation id/);
    expect(() => assertConversationId('{"$ne":null}')).toThrow(/Invalid conversation id/);
    expect(() => assertConversationId("a/b")).toThrow(/Invalid conversation id/);
    expect(() => assertConversationId("x".repeat(200))).toThrow(/Invalid conversation id/);
  });
});

describe("messageParts", () => {
  it("uses plain text for older and user-written messages", () => {
    expect(messageParts({ text: "hello\n  world", isCreatedByUser: true })).toEqual([{ kind: "text", text: "hello\n  world" }]);
    expect(messageParts({ text: "" })).toEqual([]);
  });

  it("reads typed content parts, including the { value } form", () => {
    const parts = messageParts({
      text: "",
      content: [
        { type: "think", think: "let me check" },
        { type: "text", text: "Answer one." },
        { type: "text", text: { value: "Answer two." } },
        { type: "tool_call", tool_call: { id: "c1", name: "web_search", args: '{"q":"x"}', output: "result text" } },
        { type: "image_file", image_file: { file_id: "f1", filename: "cat.png" } },
        { type: "image_url", image_url: { url: `data:image/png;base64,${"A".repeat(5000)}` } },
        { type: "error", error: "Rate limited" },
        { type: "agent_update", agent_update: { agentId: "a1" } },
      ],
    });
    expect(parts.map((p) => p.kind)).toEqual(["think", "text", "text", "tool", "image", "image", "error", "other"]);
    expect(parts[1].text).toBe("Answer one.");
    expect(parts[2].text).toBe("Answer two.");
    expect(parts[3].label).toBe("Tool call: web_search");
    expect(parts[3].text).toContain('Input:\n{\n  "q": "x"\n}');
    expect(parts[3].text).toContain("Output:\nresult text");
    expect(parts[4].text).toBe("cat.png");
    // A data: URL is described, never passed through.
    expect(parts[5].text).toBe("inline image/png data");
    expect(JSON.stringify(parts)).not.toContain("AAAA");
    expect(parts[7].label).toBe("agent_update");
  });

  it("reads OpenAI-style function tool calls and object arguments", () => {
    const [part] = messageParts({
      content: [{ type: "tool_call", tool_call: { type: "function", function: { name: "lookup", arguments: { id: 7 }, output: { ok: true } } } }],
    });
    expect(part.label).toBe("Tool call: lookup");
    expect(part.text).toContain('"id": 7');
    expect(part.text).toContain('"ok": true');
  });

  it("falls back to text when content has no readable body", () => {
    const parts = messageParts({ text: "fallback body", content: [{ type: "think", think: "hmm" }] });
    expect(parts[0]).toEqual({ kind: "text", text: "fallback body" });
    expect(parts[1].kind).toBe("think");
  });

  it("marks the text of a failed message as an error", () => {
    expect(messageParts({ text: "Connection error.", error: true })).toEqual([{ kind: "error", label: "Error", text: "Connection error." }]);
  });

  it("caps very long bodies", () => {
    const [part] = messageParts({ text: "x".repeat(200_000) });
    expect(part.truncated).toBe(true);
    expect(part.text.length).toBeLessThan(61_000);
    expect(part.text).toContain("more characters not shown");
  });

  it("ignores malformed parts instead of throwing", () => {
    expect(messageParts({ content: [null, "str", 5, { type: "text" }, { nope: true }] })).toEqual([{ kind: "other", label: "part", text: "" }]);
    expect(messageParts({ content: "not an array", text: "ok" })).toEqual([{ kind: "text", text: "ok" }]);
  });

  it("keeps markup as literal text", () => {
    const text = messageToPlainText({ text: '<img src=x onerror="alert(1)"> **bold** [x](javascript:alert(1))' });
    expect(text).toBe('<img src=x onerror="alert(1)"> **bold** [x](javascript:alert(1))');
  });
});

describe("messageToPlainText", () => {
  it("labels non-text parts", () => {
    const text = messageToPlainText({
      content: [
        { type: "think", think: "plan" },
        { type: "text", text: "Done." },
        { type: "tool_call", tool_call: { name: "calc", args: "1+1", output: "2" } },
        { type: "image_file", image_file: { filename: "a.png" } },
      ],
    });
    expect(text).toBe("[reasoning] plan\n\nDone.\n\n[Tool call: calc]\nInput:\n1+1\n\nOutput:\n2\n\n[image: a.png]");
  });
});

describe("toThread", () => {
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));
  const docs = [
    { _id: "3", messageId: "m3", parentMessageId: "m1", isCreatedByUser: false, sender: "Kimi", model: "kimi-k3", text: "second answer", createdAt: at(30) },
    { _id: "1", messageId: "m1", parentMessageId: "00000000-0000-0000-0000-000000000000", isCreatedByUser: true, sender: "User", text: "hi", createdAt: at(10), files: [{ filename: "notes.pdf" }, { file_id: "f9" }, 7] },
    { _id: "2", messageId: "m2", parentMessageId: "m1", isCreatedByUser: false, sender: "Kimi", model: "kimi-k3", text: "first answer", createdAt: at(20), tokenCount: 12, feedback: { rating: "thumbsDown" } },
    { _id: "4", messageId: "m4", parentMessageId: "m3", isCreatedByUser: true, text: "thanks", createdAt: at(40), unfinished: true },
  ];

  it("orders by creation time and maps the fields", () => {
    const { messages } = toThread(docs);
    expect(messages.map((m) => m.messageId)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(messages[0]).toMatchObject({ role: "user", sender: "User", files: ["notes.pdf", "f9"], branch: null });
    expect(messages[1]).toMatchObject({ role: "assistant", model: "kimi-k3", tokenCount: 12, feedback: "thumbsDown" });
    expect(messages[3]).toMatchObject({ role: "user", sender: "User", unfinished: true });
    expect(messages[0].createdAt).toBe("2026-01-01T00:00:10.000Z");
  });

  it("numbers alternatives that answer the same parent", () => {
    const { messages, branched } = toThread(docs);
    expect(branched).toBe(true);
    expect(messages[1].branch).toEqual({ index: 1, of: 2 });
    expect(messages[2].branch).toEqual({ index: 2, of: 2 });
    expect(messages[3].branch).toBeNull();
  });

  it("reports a linear thread as not branched", () => {
    expect(toThread(docs.filter((d) => d.messageId !== "m3")).branched).toBe(false);
  });

  it("copes with missing ids and dates", () => {
    const { messages } = toThread([{ _id: "x", text: "orphan" }]);
    expect(messages[0]).toMatchObject({ messageId: "x", role: "assistant", sender: "Assistant", createdAt: null, parentMessageId: null });
  });
});

describe("toTranscript", () => {
  const thread = (n: number): ChatThread => ({
    conversation: {
      conversationId: "c1",
      title: "Trip plan",
      userId: "u1",
      user: { id: "u1", name: "Eve", email: "eve@example.com" },
      endpoint: "Gateway",
      model: "kimi-k3",
      messageCount: n,
      createdAt: null,
      updatedAt: null,
      archived: false,
      temporary: false,
    },
    ...toThread(
      Array.from({ length: n }, (_, i) => ({
        _id: String(i).padStart(4, "0"),
        messageId: `m${i}`,
        parentMessageId: i ? `m${i - 1}` : null,
        isCreatedByUser: i % 2 === 0,
        model: i % 2 ? "kimi-k3" : null,
        text: `message number ${i} ${"word ".repeat(40)}`,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      })),
    ),
    truncated: false,
  });

  it("names the owner and speakers", () => {
    const text = toTranscript(thread(2));
    expect(text).toContain('Conversation "Trip plan" (c1)');
    expect(text).toContain("Owner: Eve <eve@example.com>");
    expect(text).toContain("User: message number 0");
    expect(text).toContain("Assistant (kimi-k3): message number 1");
  });

  it("stays within the character budget and says what it dropped", () => {
    const text = toTranscript(thread(200), 3000);
    expect(text.length).toBeLessThan(3400);
    expect(text).toMatch(/\d+ messages omitted to fit/);
  });

  it("handles a deleted owner", () => {
    const t = thread(1);
    t.conversation.user = null;
    expect(toTranscript(t)).toContain("Owner: deleted account u1");
  });
});
