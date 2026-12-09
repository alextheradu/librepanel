import { BSON, ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import {
  HIDDEN,
  assertWritable,
  canonical,
  containsHidden,
  diffDocument,
  etagOf,
  idCandidates,
  isReadOnlyCollection,
  isSensitiveField,
  maskDocument,
  parseEjson,
  parseFilter,
  parseSort,
  prepareInsert,
  previewOf,
  toEjson,
} from "./dbbrowser";

const oid = new ObjectId("507f1f77bcf86cd799439011");

/** What the editor round trip does: masked doc -> Extended JSON text -> parsed again. */
const roundTrip = (doc: Record<string, unknown>) =>
  parseEjson(JSON.stringify(toEjson(doc), null, 2), "doc") as Record<string, unknown>;

describe("write policy", () => {
  it("keeps configs and system collections read-only", () => {
    expect(isReadOnlyCollection("configs")).toBe(true);
    expect(isReadOnlyCollection("system.views")).toBe(true);
    expect(isReadOnlyCollection("users")).toBe(false);
    expect(() => assertWritable("configs")).toThrow(/read-only/);
    expect(() => assertWritable("system.profile")).toThrow(/read-only/);
    expect(() => assertWritable("conversations")).not.toThrow();
  });
});

describe("masking", () => {
  it("knows the credential fields named in the spec", () => {
    expect(isSensitiveField("users", "password")).toBe(true);
    expect(isSensitiveField("users", "totpSecret")).toBe(true);
    expect(isSensitiveField("users", "backupCodes")).toBe(true);
    expect(isSensitiveField("sessions", "refreshTokenHash")).toBe(true);
    expect(isSensitiveField("tokens", "token")).toBe(true);
    expect(isSensitiveField("keys", "value")).toBe(true);
    expect(isSensitiveField("pluginauths", "value")).toBe(true);
  });

  it("masks by name at the top level of credential collections only", () => {
    expect(isSensitiveField("users", "pendingTotpSecret")).toBe(true);
    expect(isSensitiveField("users", "refreshToken")).toBe(true);
    expect(isSensitiveField("users", "email")).toBe(false);
    expect(isSensitiveField("users", "_id")).toBe(false);
    // Token accounting in other collections is not a credential.
    expect(isSensitiveField("balances", "tokenCredits")).toBe(false);
    expect(isSensitiveField("transactions", "tokenValue")).toBe(false);
    expect(isSensitiveField("messages", "tokenCount")).toBe(false);
  });

  it("replaces credentials with the marker and leaves the rest intact", () => {
    const doc = {
      _id: oid,
      email: "a@b.co",
      password: "$2a$10$abcdefghijklmnopqrstuv",
      totpSecret: "JBSWY3DPEHPK3PXP",
      backupCodes: [{ codeHash: "x", used: false }],
      twoFactorEnabled: true,
      emptyPassword: null,
    };
    const masked = maskDocument("users", doc);
    expect(masked.password).toBe(HIDDEN);
    expect(masked.totpSecret).toBe(HIDDEN);
    expect(masked.backupCodes).toBe(HIDDEN);
    expect(masked.email).toBe("a@b.co");
    expect(masked._id).toBe(oid);
    expect(JSON.stringify(toEjson(masked))).not.toContain("$2a$10$");
    expect(JSON.stringify(toEjson(masked))).not.toContain("JBSWY3DPEHPK3PXP");
    // The original is not modified.
    expect(doc.password).toBe("$2a$10$abcdefghijklmnopqrstuv");
  });

  it("masks well-known secret keys at any depth in any collection", () => {
    const masked = maskDocument("mcpservers", {
      _id: oid,
      config: { url: "https://x", oauth: { client_id: "id", client_secret: "shh" }, list: [{ apiKey: "k1", name: "n" }] },
    });
    expect(JSON.stringify(masked)).not.toContain("shh");
    expect(JSON.stringify(masked)).not.toContain("k1");
    expect((masked.config as { oauth: { client_id: string } }).oauth.client_id).toBe("id");
    expect(containsHidden(masked.config)).toBe(true);
    expect(containsHidden({ a: [1, { b: "fine" }] })).toBe(false);
  });
});

describe("Extended JSON", () => {
  it("parses $oid and $date into BSON values", () => {
    const parsed = parseEjson('{"_id":{"$oid":"507f1f77bcf86cd799439011"},"at":{"$date":"2026-01-02T03:04:05.000Z"}}', "x") as {
      _id: ObjectId;
      at: Date;
    };
    expect(parsed._id).toBeInstanceOf(ObjectId);
    expect(String(parsed._id)).toBe("507f1f77bcf86cd799439011");
    expect(parsed.at).toBeInstanceOf(Date);
    expect(parsed.at.toISOString()).toBe("2026-01-02T03:04:05.000Z");
  });

  it("reports invalid JSON as a 400", () => {
    expect(() => parseEjson("{nope", "The filter")).toThrow(/The filter is not valid JSON/);
    try {
      parseEjson("{nope", "The filter");
    } catch (e) {
      expect((e as { status: number }).status).toBe(400);
    }
  });

  it("round-trips the value types LibreChat stores without changing them", () => {
    const doc = {
      _id: oid,
      user: new ObjectId("507f1f77bcf86cd799439012"),
      createdAt: new Date("2026-03-04T05:06:07.890Z"),
      tokenCredits: 5_000_000,
      rate: 0.25,
      big: 9_007_199_254_740_000,
      flag: true,
      none: null,
      tags: ["a", "b"],
      nested: { n: 1, when: new Date(0), id: oid },
      bin: new BSON.Binary(Buffer.from([1, 2, 3])),
      dec: BSON.Decimal128.fromString("12.5"),
    };
    expect(canonical(roundTrip(doc))).toBe(canonical(doc));
    expect(etagOf(roundTrip(doc))).toBe(etagOf(doc));
  });
});

describe("filter and sort", () => {
  it("treats empty input as match-all, newest first", () => {
    expect(parseFilter("")).toEqual({});
    expect(parseFilter("   ")).toEqual({});
    expect(parseFilter(null)).toEqual({});
    expect(parseSort("")).toEqual({ _id: -1 });
  });

  it("accepts ordinary queries", () => {
    expect(parseFilter('{"role":"ADMIN","createdAt":{"$gte":{"$date":"2026-01-01T00:00:00Z"}}}')).toMatchObject({ role: "ADMIN" });
    expect(parseFilter('{"$or":[{"a":1},{"b":{"$in":[1,2]}}]}')).toEqual({ $or: [{ a: 1 }, { b: { $in: [1, 2] } }] });
    expect(parseSort('{"createdAt":-1,"email":1}')).toEqual({ createdAt: -1, email: 1 });
  });

  it("rejects server-side JavaScript and write stages anywhere in the tree", () => {
    expect(() => parseFilter('{"$where":"sleep(1000)"}')).toThrow(/\$where is not allowed/);
    expect(() => parseFilter('{"$or":[{"a":1},{"$where":"1"}]}')).toThrow(/\$where/);
    expect(() => parseFilter('{"$expr":{"$function":{"body":"function(){return true}","args":[],"lang":"js"}}}')).toThrow(/\$function/);
    expect(() => parseFilter('{"a":{"b":[{"$accumulator":{}}]}}')).toThrow(/\$accumulator/);
    expect(() => parseFilter('{"$out":"x"}')).toThrow(/\$out/);
    expect(() => parseFilter('{"$merge":{"into":"x"}}')).toThrow(/\$merge/);
  });

  it("rejects filters that are not objects, too deep, or too large", () => {
    expect(() => parseFilter("[1,2]")).toThrow(/must be a JSON object/);
    expect(() => parseFilter('"users"')).toThrow(/must be a JSON object/);
    const deep = `${'{"a":'.repeat(60)}1${"}".repeat(60)}`;
    expect(() => parseFilter(deep)).toThrow(/nested too deeply/);
    const wide = JSON.stringify({ a: { $in: Array.from({ length: 6000 }, (_, i) => i) } });
    expect(() => parseFilter(wide)).toThrow(/too large/);
  });

  it("only sorts by plain field names with 1 or -1", () => {
    expect(() => parseSort('{"a":"desc"}')).toThrow(/must be 1 or -1/);
    expect(() => parseSort('{"$natural":1}')).toThrow(/not a field name/);
    expect(() => parseSort("[]")).toThrow(/must be a JSON object/);
    expect(() => parseSort('{"a":{"$meta":"textScore"}}')).toThrow(/must be 1 or -1/);
  });
});

describe("document edits", () => {
  const stored = {
    _id: oid,
    name: "Bob",
    email: "bob@example.com",
    password: "$2a$10$realhash",
    role: "USER",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    plugins: [],
  };
  const shown = () => maskDocument("users", stored);
  const edit = (mutate: (d: Record<string, unknown>) => void) => {
    const d = roundTrip(shown());
    mutate(d);
    return d;
  };

  it("writes nothing when nothing changed", () => {
    expect(diffDocument("users", shown(), roundTrip(shown()))).toEqual({ set: {}, unset: [] });
  });

  it("sets only the fields that differ", () => {
    const change = diffDocument("users", shown(), edit((d) => {
      d.name = "Robert";
      d.note = "vip";
    }));
    expect(change).toEqual({ set: { name: "Robert", note: "vip" }, unset: [] });
  });

  it("unsets a removed field", () => {
    const change = diffDocument("users", shown(), edit((d) => delete d.plugins));
    expect(change).toEqual({ set: {}, unset: ["plugins"] });
  });

  it("never writes the marker over a credential, and never unsets one", () => {
    // Marker left in place.
    expect(diffDocument("users", shown(), edit(() => {})).set).not.toHaveProperty("password");
    // Line deleted in the editor: the stored hash stays.
    const change = diffDocument("users", shown(), edit((d) => delete d.password));
    expect(change.unset).not.toContain("password");
    expect(change.set).not.toHaveProperty("password");
  });

  it("refuses a new value for a credential", () => {
    expect(() => diffDocument("users", shown(), edit((d) => (d.password = "plaintext")))).toThrow(/credential and cannot be changed/);
    expect(() => diffDocument("users", shown(), edit((d) => (d.totpSecret = "NEW")))).toThrow(/credential and cannot be changed/);
  });

  it("refuses to change _id", () => {
    expect(() => diffDocument("users", shown(), edit((d) => (d._id = new ObjectId())))).toThrow(/_id` cannot be changed/);
    expect(() => diffDocument("users", shown(), edit((d) => (d._id = String(oid))))).toThrow(/_id` cannot be changed/);
    expect(() => diffDocument("users", shown(), edit((d) => delete d._id))).toThrow(/_id` cannot be changed/);
  });

  it("refuses to edit a field that has hidden values inside it", () => {
    const server = { _id: oid, config: { url: "https://a", oauth: { client_secret: "shh" } }, title: "x" };
    const masked = maskDocument("mcpservers", server);
    const edited = roundTrip(masked);
    (edited.config as { url: string }).url = "https://b";
    expect(() => diffDocument("mcpservers", masked, edited)).toThrow(/contains hidden credentials/);
    // A sibling field is still editable.
    const other = roundTrip(masked);
    other.title = "y";
    expect(diffDocument("mcpservers", masked, other)).toEqual({ set: { title: "y" }, unset: [] });
  });

  it("refuses operator-style and dotted field names", () => {
    expect(() => diffDocument("users", shown(), edit((d) => (d.$set = { role: "ADMIN" })))).toThrow(/cannot start with "\$"/);
    expect(() => diffDocument("users", shown(), edit((d) => (d["a.b"] = 1)))).toThrow(/cannot be empty or contain/);
    expect(() => diffDocument("users", shown(), edit((d) => (d.meta = { $where: "x" })))).toThrow(/cannot start with "\$"/);
    expect(() => diffDocument("users", shown(), [1, 2])).toThrow(/must be a JSON object/);
  });

  it("keeps BSON types when a value is typed as Extended JSON", () => {
    const edited = parseEjson(
      JSON.stringify({ ...(toEjson(shown()) as object), owner: { $oid: "507f1f77bcf86cd799439099" }, expiresAt: { $date: "2027-01-01T00:00:00Z" } }),
      "doc",
    );
    const change = diffDocument("users", shown(), edited);
    expect(change.set.owner).toBeInstanceOf(ObjectId);
    expect(change.set.expiresAt).toBeInstanceOf(Date);
  });
});

describe("inserts", () => {
  it("accepts a plain document", () => {
    expect(prepareInsert("conversationtags", { tag: "x", user: "u1" })).toEqual({ tag: "x", user: "u1" });
  });
  it("rejects marker text, operator keys and non-objects", () => {
    expect(() => prepareInsert("users", { email: "a@b.co", password: HIDDEN })).toThrow(/marker/);
    expect(() => prepareInsert("users", { $set: { a: 1 } })).toThrow(/cannot start with "\$"/);
    expect(() => prepareInsert("users", [{ a: 1 }])).toThrow(/must be a JSON object/);
    expect(() => prepareInsert("users", { _id: null, a: 1 })).toThrow(/_id/);
  });
});

describe("ids and previews", () => {
  it("tries an id as every type it could be", () => {
    const hex = idCandidates("507f1f77bcf86cd799439011");
    expect(hex[0]).toBeInstanceOf(ObjectId);
    expect(hex).toContain("507f1f77bcf86cd799439011");
    expect(idCandidates("BANS:abc")).toEqual(["BANS:abc"]);
    expect(idCandidates("42")).toEqual(["42", 42]);
    expect(() => idCandidates("")).toThrow(/Invalid document id/);
    expect(() => idCandidates("x".repeat(600))).toThrow(/Invalid document id/);
  });

  it("summarises a document on one line without dumping it", () => {
    const text = previewOf({
      _id: oid,
      email: "a@b.co",
      n: 3,
      when: new Date("2026-01-01T00:00:00.000Z"),
      list: [1, 2],
      obj: { a: 1 },
      long: "x".repeat(500),
      password: HIDDEN,
    });
    expect(text).toContain('email: "a@b.co"');
    expect(text).toContain("n: 3");
    expect(text).toContain("when: 2026-01-01T00:00:00.000Z");
    expect(text).toContain("list: [2 items]");
    expect(text).toContain("obj: {1 field}");
    expect(text).not.toContain("_id");
    expect(text.length).toBeLessThan(400);
  });
});

describe("credential fields cannot be probed through queries", () => {
  it("rejects filters that match on a hidden field of the collection", () => {
    expect(() => parseFilter('{"password":{"$regex":"^\\\\$2b"}}', "users")).toThrow(/credential fields/);
    expect(() => parseFilter('{"$or":[{"email":"a@b.c"},{"totpSecret":{"$exists":true}}]}', "users")).toThrow(/credential fields/);
    expect(() => parseFilter('{"value":"x"}', "keys")).toThrow(/credential fields/);
    expect(() => parseFilter('{"metadata.oauth_client_secret":{"$exists":true}}', "actions")).toThrow(/credential fields/);
    // The same key is fine in a collection where it is not a credential.
    expect(parseFilter('{"value":"x"}', "banners")).toEqual({ value: "x" });
  });

  it("rejects $expr references to hidden fields, by path, by name or through the whole document", () => {
    expect(() => parseFilter('{"$expr":{"$toInt":"$password"}}', "users")).toThrow(/credential fields/);
    expect(() => parseFilter('{"$expr":{"$gt":[{"$strLenCP":"$$ROOT.password"},0]}}', "users")).toThrow(/credential fields/);
    expect(() => parseFilter('{"$expr":{"$eq":[{"$getField":"password"},"x"]}}', "users")).toThrow(/credential fields/);
    expect(() => parseFilter('{"$expr":{"$gt":[{"$size":{"$objectToArray":"$$ROOT"}},3]}}', "users")).toThrow(/whole document/);
    expect(parseFilter('{"$expr":{"$gt":["$tokenCredits",0]}}', "balances")).toBeTruthy();
  });

  it("does not mistake ordinary values for field references", () => {
    expect(parseFilter('{"title":"password reset help"}', "conversations")).toEqual({ title: "password reset help" });
    expect(parseFilter('{"email":"secret@example.com"}', "users")).toEqual({ email: "secret@example.com" });
  });

  it("rejects sorting by a hidden field", () => {
    expect(() => parseSort('{"password":1}', "users")).toThrow(/credential fields/);
    expect(parseSort('{"email":1}', "users")).toEqual({ email: 1 });
  });

  it("masks credentials under loosely named nested keys, and header and env maps", () => {
    const masked = maskDocument("actions", {
      _id: "a1",
      metadata: { oauth_client_secret: "s3cret", domain: "api.example.com" },
      config: { headers: { Authorization: "Bearer abc", "X-Trace": "1" }, env: { FOO: "bar" }, url: "https://x.example" },
    });
    expect(JSON.stringify(masked)).not.toMatch(/s3cret|Bearer abc|"bar"/);
    expect(masked.metadata).toMatchObject({ domain: "api.example.com" });
    expect((masked.config as { url: string }).url).toBe("https://x.example");
  });
});
