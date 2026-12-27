import { test } from "node:test";
import assert from "node:assert/strict";
import { detectQuestion, extractQuestion } from "./detect-question.ts";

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

test("handles real meeting transcripts: fillers, commas, names, fragments", () => {
  assert.equal(detectQuestion("So, what is your greatest strength"), true);
  assert.equal(detectQuestion("John, could you explain your approach"), true);
  assert.equal(detectQuestion("okay so how do you handle conflict"), true);
  assert.equal(detectQuestion("Do you have any experience with React"), true);
  assert.equal(detectQuestion("What's your notice period"), true);
  assert.equal(detectQuestion("about your experience with React?"), true);
  assert.equal(detectQuestion("tell me about your experience with react"), true);
});

test("false for statements and tiny fragments", () => {
  assert.equal(detectQuestion("Hi?"), false);
  assert.equal(detectQuestion("I worked at Acme for three years."), false);
  assert.equal(detectQuestion("My name is John and I enjoy building things."), false);
  assert.equal(detectQuestion("That sounds interesting to me."), false);
  assert.equal(detectQuestion("We should talk about the roadmap later."), false);
  assert.equal(detectQuestion("I think what you said makes sense."), false);
});

test("extracts the question even when speech continues afterwards", () => {
  assert.equal(
    extractQuestion(
      "We started with a small team. What is your greatest strength? Anyway, let us keep going.",
    ),
    "What is your greatest strength?",
  );
  assert.equal(
    extractQuestion("So, can you walk me through your last project then we moved on"),
    "can you walk me through your last project then we moved on",
  );
  assert.equal(extractQuestion("I worked at Acme for three years."), "");
});
