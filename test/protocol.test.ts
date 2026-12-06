import { test } from "node:test";
import assert from "node:assert/strict";
import { LIMITS, cleanText, parseClientMessage } from "../shared/protocol.ts";

const parse = (msg: unknown) => parseClientMessage(JSON.stringify(msg));

test("text is trimmed, squashed and stripped of invisible characters", () => {
  assert.equal(cleanText("  Asha \n\t Rao  ", 24), "Asha Rao");
  assert.equal(cleanText("A\u200bs\u202eha\u0007", 24), "Asha");
  assert.equal(cleanText("   ", 24), null);
  assert.equal(cleanText(42, 24), null);
});

test("length limits count characters, not UTF-16 units", () => {
  const name = "\u{1F381}".repeat(30);
  assert.equal([...(cleanText(name, LIMITS.name) as string)].length, LIMITS.name);
});

test("join codes are matched case-insensitively and must be four letters", () => {
  assert.deepEqual(parse({ t: "join", code: "bxkd", name: "Ravi", city: true }), { t: "join", code: "BXKD", name: "Ravi", city: true });
  assert.equal(parse({ t: "join", code: "BXK1", name: "Ravi", city: true }), null);
  assert.equal(parse({ t: "join", code: "BXKD", name: "", city: true }), null);
});

test("settings are clamped and unknown tunes refused", () => {
  assert.deepEqual(parse({ t: "settings", layers: 99 }), { t: "settings", layers: LIMITS.maxLayers });
  assert.deepEqual(parse({ t: "settings", layers: 0 }), { t: "settings", layers: LIMITS.minLayers });
  assert.equal(parse({ t: "settings", tune: "rickroll" }), null);
  assert.deepEqual(parse({ t: "settings", prize: "" }), { t: "settings", prize: "" });
});

test("tear points are rounded, clamped and capped", () => {
  assert.deepEqual(parse({ t: "tear", pts: [-5, 2000.4, 10.6, 999] }), { t: "tear", pts: [0, 1000, 11, 999], end: false });
  assert.equal(parse({ t: "tear", pts: [1, 2, 3] }), null);
  assert.equal(parse({ t: "tear", pts: Array.from({ length: LIMITS.tearPointsPerMessage * 2 + 2 }, () => 1) }), null);
  assert.equal(parse({ t: "tear", pts: [1, "2"] }), null);
});

test("a resume needs a well-formed seat id and token", () => {
  assert.ok(parse({ t: "resume", code: "BXKD", id: "abc123def0", token: "x".repeat(32) }));
  assert.equal(parse({ t: "resume", code: "BXKD", id: "../etc", token: "x".repeat(32) }), null);
  assert.equal(parse({ t: "resume", code: "BXKD", id: "abc123def0", token: "short" }), null);
});

test("junk is refused", () => {
  assert.equal(parseClientMessage("not json"), null);
  assert.equal(parseClientMessage("null"), null);
  assert.equal(parse({ t: "explode" }), null);
  assert.equal(parseClientMessage(JSON.stringify({ t: "wrap", text: "x".repeat(5000) })), null);
  assert.equal(parse({ t: "react", e: "poop" }), null);
});
