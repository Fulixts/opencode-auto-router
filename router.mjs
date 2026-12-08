const priorities = {
  lookup: ["fast", "balanced", "deep"],
  implementation: ["balanced", "deep", "fast"],
  diagnosis: ["deep", "balanced", "fast"],
};

function inferStage(text) {
  if (/\b(planning|planej\w*|planeamento|planear\w*)\b|\b(?:a|an|uma?|the|o) (?:implementation |migration )?(?:plan|plano)\b|^(?:please )?plan\b/u.test(text)) return "diagnosis";
  if (/\b(parou de funcionar|nao funciona mais|deixou de funcionar|stopped working|no longer works)\b/u.test(text)) return "diagnosis";
  const study = /\b(analis\w*|analys\w*|analyz\w*|examin\w*|explor\w*|estud\w*|audit\w*)\b/u.test(text);
  if (study && /\b(repo|repos|repositor\w*|codebase|codigo\w*|code|arquitetura|architecture)\b/u.test(text)) return "diagnosis";
  if (/\b(debug|diagnos\w*|investig\w*|architect\w*|arquitet\w*|regress\w*|performance|desempenho|otimiz\w*|optimi[sz]\w*|fps|travando|stutter\w*|desincroniz\w*|dessincroniz\w*|desync|deadlock|race condition|intermit\w*|root cause|causa raiz)\b/u.test(text)) return "diagnosis";
  if (/\b(implement\w*|refactor\w*|refator\w*|corrig\w*|crie|create|build|fix|edit\w*|alter\w*|adicion\w*|add)\b/u.test(text)) return "implementation";
  if (/\b(?:revis(?:ar|e|ando|ou|amos|ais|am)|compar(?:ar|e|es|ing|ed|ando|ou|amos|ais|am)|avali(?:ar|e|ando|ou|amos|ais|am)|review(?:|s|ing|ed)|assess(?:|ing|ed))\b/u.test(text)) return "diagnosis";
  if (/\b(find|list\w*|locat\w*|localiz\w*|onde|where|busc\w*|procure|resum\w*|explic\w*|expliqu\w*|explain\w*|como funciona|how does)\b/u.test(text)) return "lookup";
  return "implementation";
}

export function chooseModel({ text = "", candidates, previous, needsTools, needsImage, contextTokens = 0, stage }) {
  const eligible = candidates.filter(model =>
    (!needsTools || model.tools === true) &&
    (!needsImage || model.image === true) &&
    (!contextTokens || model.context >= contextTokens)
  );
  if (!eligible.length) return { model: null, reason: "no-compatible-model" };

  const normalized = text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();
  const prior = eligible.find(model => model.providerID === previous?.providerID && model.id === previous?.id);
  if (prior && !stage && /^(continua|continue|prossiga|go on|keep going)[.!?\s]*$/u.test(normalized)) {
    return { model: prior, reason: "continuation" };
  }
  const task = Object.hasOwn(priorities, stage) ? stage : inferStage(normalized);
  for (const profile of priorities[task]) {
    const matches = eligible.filter(model => (model.profile ?? "balanced") === profile);
    if (matches.length) {
      if (matches.includes(prior)) return { model: prior, reason: task };
      // Most quota headroom wins inside the preferred profile; unknown usage counts as half used.
      const sorted = [...matches].sort((a, b) => (a.headroom ?? 50) - (b.headroom ?? 50));
      return { model: sorted[0], reason: task };
    }
  }
  return { model: null, reason: "no-compatible-profile" };
}
