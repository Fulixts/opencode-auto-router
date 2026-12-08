import assert from "node:assert/strict";
import test from "node:test";
import { chooseModel } from "./router.mjs";

const fast = { providerID: "one", id: "a", profile: "fast", tools: true, context: 100 };
const deep = { providerID: "two", id: "b", profile: "deep", image: true, tools: true, context: 500 };
const route = (text, options) => chooseModel({ text, candidates: [fast, deep], ...options }).model;

test("classifies locally and changes providers at an explicit stage boundary", () => {
  assert.equal(route("Onde fica o arquivo?"), fast);
  assert.equal(route("Investigue a regressão"), deep);
  assert.equal(route("Onde fica o arquivo?", { stage: "diagnosis", previous: fast }), deep);
});

test("continuations retain only a compatible prior model", () => {
  assert.equal(route("Continua!", { previous: deep }), deep);
  assert.equal(route("continua", { previous: fast, needsImage: true }), deep);
  assert.equal(route("list", { contextTokens: 101 }), deep);
  assert.equal(route("list", { contextTokens: 501 }), null);
  assert.equal(route("list", { candidates: [{ ...fast, tools: false }], needsTools: true }), null);
});
