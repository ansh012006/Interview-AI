import { test } from "node:test";
import assert from "node:assert/strict";
import { detectQuestion } from "./detect-question.ts";

test("true for questions ending in ?", () => {
  assert.equal(detectQuestion("Can you tell me about your background?"), true);
  assert.equal(detectQuestion("Why should we hire you?"), true);
});

test("true for cue-phrase questions without ?", () => {
  assert.equal(detectQuestion("What is your greatest weakness"), true);
  assert.equal(detectQuestion("So walk me through your last project"), true);
  assert.equal(detectQuestion("Okay. Tell me about a time you failed."), true);
  assert.equal(detectQuestion("Describe how you would design a rate limiter"), true);
  assert.equal(detectQuestion("Why should we hire you"), true);
});

test("false for statements and tiny fragments", () => {
  assert.equal(detectQuestion("Hi?"), false);
  assert.equal(detectQuestion("I worked at Acme for three years."), false);
  assert.equal(detectQuestion("My name is John and I enjoy building things."), false);
  assert.equal(detectQuestion("That sounds interesting to me."), false);
  assert.equal(detectQuestion("We should talk about the roadmap later."), false);
});
