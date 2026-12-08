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

test("planning and code investigation prefer deep models over balanced implementation", () => {
  const balanced = { ...fast, id: "general", profile: "balanced" };
  const candidates = [balanced, fast, deep];
  for (const prompt of ["Crie um plano de migração", "Faça o planejamento", "Plan the implementation", "Analise o repositório", "Explore the codebase"]) {
    assert.equal(route(prompt, { candidates }), deep, prompt);
  }
  assert.equal(route("Onde fica o código?", { candidates }), fast);
  assert.equal(route("Adicione um botão", { candidates }), balanced);
  assert.equal(route("Analise o código", { candidates: [fast, balanced] }), balanced);
});

test("informal regression reports prefer diagnosis over a previous balanced model", () => {
  const muse = { ...fast, id: "muse", profile: "balanced" };
  const options = { candidates: [muse, deep], previous: muse };
  for (const prompt of [
    "Na versão 0.4.4 parou de funcionar o modo online. Na versão 0.4.0 eu tava conseguindo jogar numa boa. Depois do buiild ele não funciona mais.",
    "Corrige o login, não funciona mais depois da atualização",
    "After the update the online mode stopped working",
  ]) {
    assert.equal(route(prompt, options), deep, prompt);
  }
  assert.equal(route("Adicione a versão 0.4.4 ao changelog", options), muse);
});

test("within the preferred profile, the provider with most quota headroom wins", () => {
  const busy = { ...deep, providerID: "busy", id: "opus", headroom: 90 };
  const free = { ...deep, providerID: "free", id: "astra", headroom: 10 };
  const unknown = { ...deep, providerID: "u", id: "u1" };
  assert.equal(route("Investigue a regressão", { candidates: [busy, free] }), free);
  assert.equal(route("Investigue a regressão", { candidates: [busy, unknown] }), unknown);
  assert.equal(route("Investigue a regressão", { candidates: [unknown, free] }), free);
  assert.equal(route("Investigue a regressão", { candidates: [busy, free], previous: busy }), busy);
});

test("review and comparison route to diagnosis; explain routes to lookup", () => {
  assert.equal(route("Revise este código"), deep);
  assert.equal(route("Compare essas duas abordagens"), deep);
  assert.equal(route("Explique como funciona o roteador"), fast);
  assert.equal(route("Explain how the router works"), fast);
});

test("implementation requests mentioning sharing or ratings stay implementation; bare explique is lookup", () => {
  const muse = { ...fast, id: "muse", profile: "balanced" };
  const options = { candidates: [muse, deep], previous: muse };
  assert.equal(route("Adicione um botão de compartilhar", options), muse);
  assert.equal(route("Crie uma tela de avaliações", options), muse);
  assert.equal(route("Explique o roteador"), fast);
});

test("performance and sync work routes to diagnosis even without implementation verbs", () => {
  const muse = { ...fast, id: "muse", profile: "balanced" };
  const options = { candidates: [muse, deep], previous: muse };
  assert.equal(route("pode introduzir essas paradas que ele trouxe? eu queria que voce tentasse melhorar a performance do jogo tambem... sei que ele e travado em 60 FPS por conta do switch... mas talvez deixar o jogo rodar a mais de 60 fps pelo menos em animacoes locais... sei que tem que ter igualdade ali na jogabilidade do online, pra ficar justo e tals... e realmente quero manter isso para nao ter nada desincronizado", options), deep);
  assert.equal(route("Melhore a performance do jogo"), deep);
  assert.equal(route("O jogo está travando no modo online"), deep);
});

test("continuations retain only a compatible prior model", () => {
  assert.equal(route("Continua!", { previous: deep }), deep);
  assert.equal(route("continua", { previous: fast, needsImage: true }), deep);
  assert.equal(route("list", { contextTokens: 101 }), deep);
  assert.equal(route("list", { contextTokens: 501 }), null);
  assert.equal(route("list", { candidates: [{ ...fast, tools: false }], needsTools: true }), null);
});
