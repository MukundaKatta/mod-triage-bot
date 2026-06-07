/**
 * Tests for the rule-based triage classifier.
 *
 * Run with Node's built-in test runner (no external test framework needed):
 *   node --test
 *
 * Node strips TypeScript types on the fly, so the source is imported directly
 * with its `.ts` extension (required by Node's type-stripping resolver).
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, type PostSignals } from "../src/classifier.ts";

/** A "clean" baseline; spread over it and override only what a test needs. */
function baseSignals(overrides: Partial<PostSignals> = {}): PostSignals {
  return {
    title: "A perfectly normal title",
    body: "This is a reasonably long and ordinary post body with no issues.",
    authorKarma: 1000,
    accountAgeDays: 500,
    isNewAccount: false,
    hasFlair: true,
    flairText: "Discussion",
    reportReasons: [],
    ...overrides,
  };
}

test("clean post is approved", () => {
  const d = classify(baseSignals());
  assert.equal(d.category, "clean");
  assert.equal(d.action, "approve");
  assert.equal(d.priority, 1);
  assert.equal(d.mod_note, "");
});

test("harassment text is removed at top priority", () => {
  const d = classify(baseSignals({ body: "kys you worthless piece" }));
  assert.equal(d.category, "harassment");
  assert.equal(d.action, "remove");
  assert.equal(d.priority, 5);
  assert.equal(d.confidence, 90);
});

test("harassment can be triggered by report reasons alone", () => {
  const d = classify(baseSignals({ reportReasons: ["Targeted harassment"] }));
  assert.equal(d.category, "harassment");
  assert.equal(d.action, "remove");
});

test("harassment outranks spam when both match", () => {
  const d = classify(baseSignals({ body: "kill yourself, also buy now click here" }));
  assert.equal(d.category, "harassment");
});

test("spam patterns are removed", () => {
  const d = classify(baseSignals({ title: "Make money fast, click here!" }));
  assert.equal(d.category, "spam");
  assert.equal(d.action, "remove");
  assert.equal(d.priority, 4);
  assert.equal(d.confidence, 85);
});

test("shortlink spam is detected", () => {
  const d = classify(baseSignals({ body: "see bit.ly/whatever for details" }));
  assert.equal(d.category, "spam");
});

test("new low-karma account with self-promo is treated as spam", () => {
  const d = classify(
    baseSignals({
      isNewAccount: true,
      authorKarma: 5,
      body: "check out my channel, link in bio",
    })
  );
  assert.equal(d.category, "spam");
  assert.equal(d.confidence, 70);
  assert.equal(d.reason, "New low-karma account with self-promo.");
});

test("misinformation text is flagged for review", () => {
  const d = classify(baseSignals({ body: "this is the secret cure they don't want you to know" }));
  assert.equal(d.category, "misinformation");
  assert.equal(d.action, "review");
  assert.equal(d.priority, 4);
});

test("misinformation can be triggered by report reasons", () => {
  const d = classify(baseSignals({ reportReasons: ["spreading false claims"] }));
  assert.equal(d.category, "misinformation");
});

test("self-promo from low-karma (non-new) account is reviewed", () => {
  const d = classify(
    baseSignals({ authorKarma: 100, body: "please subscribe to my newsletter today" })
  );
  assert.equal(d.category, "self_promo");
  assert.equal(d.action, "review");
  assert.equal(d.priority, 3);
});

test("self-promo from high-karma account is NOT flagged", () => {
  const d = classify(
    baseSignals({ authorKarma: 5000, body: "check out my channel, it is great" })
  );
  assert.equal(d.category, "clean");
});

test("three or more community reports => rule_violation review", () => {
  const d = classify(baseSignals({ reportReasons: ["a", "b", "c"] }));
  assert.equal(d.category, "rule_violation");
  assert.equal(d.action, "review");
  assert.equal(d.mod_note, "Review: 3 reports");
});

test("two reports do not by themselves trigger rule_violation", () => {
  const d = classify(baseSignals({ reportReasons: ["a", "b"] }));
  assert.equal(d.category, "clean");
});

test("short post with no flair is low-effort", () => {
  const d = classify(baseSignals({ body: "hi", hasFlair: false }));
  assert.equal(d.category, "low_effort");
  assert.equal(d.action, "review");
  assert.equal(d.priority, 2);
});

test("short post WITH flair is not low-effort", () => {
  const d = classify(baseSignals({ body: "hi", hasFlair: true }));
  assert.equal(d.category, "clean");
});

test("classification is case-insensitive", () => {
  const lower = classify(baseSignals({ title: "buy now" }));
  const upper = classify(baseSignals({ title: "BUY NOW" }));
  assert.equal(lower.category, "spam");
  assert.equal(upper.category, "spam");
});

test("every decision carries sane confidence and priority bounds", () => {
  const cases: PostSignals[] = [
    baseSignals(),
    baseSignals({ body: "kys" }),
    baseSignals({ title: "click here earn $1000" }),
    baseSignals({ body: "secret cure doctors hate" }),
    baseSignals({ authorKarma: 10, body: "follow me on my store" }),
    baseSignals({ reportReasons: ["x", "y", "z"] }),
    baseSignals({ body: "hi", hasFlair: false }),
  ];
  for (const c of cases) {
    const d = classify(c);
    assert.ok(d.confidence >= 0 && d.confidence <= 100, `confidence in range: ${d.confidence}`);
    assert.ok(d.priority >= 1 && d.priority <= 5, `priority in range: ${d.priority}`);
    assert.ok(typeof d.reason === "string" && d.reason.length > 0, "reason is non-empty");
    assert.ok(typeof d.mod_note === "string", "mod_note is a string");
  }
});
