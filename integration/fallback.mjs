// Run with `npm run test:fallback` and the OpenCode 2.4.5 CLI on PATH.
// The chosen provider answers 429 (quota); JAI Auto must finish the same prompt on another model.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const directory = await mkdtemp(path.join(os.tmpdir(), "jai-fallback-"));
const servers = [];
const requests = [];
const exclude = process.argv.includes("--exclude");

async function provider(id, model) {
  const server = http.createServer(async (req, res) => {
    let input = "";
    for await (const chunk of req) input += chunk;
    requests.push({ id, body: JSON.parse(input) });
    if (id === "left") {
      res.writeHead(429, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "You exceeded your current quota", type: "insufficient_quota", code: "insufficient_quota" } }));
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const [part, finish] of [[{ role: "assistant", content: "FALLBACK_OK" }, null], [{}, "stop"]]) {
      res.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model,
        choices: [{ index: 0, delta: part, finish_reason: finish }] })}\n\n`);
    }
    res.end("data: [DONE]\n\n");
  });
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { package: "@opencode/ai/providers/openai-compatible",
    settings: { apiKey: "local-test", baseURL: `http://127.0.0.1:${server.address().port}/v1` },
    models: { [model]: { name: model, capabilities: { tools: true, input: ["text"], output: ["text"] },
      limit: { context: 100000, output: 2000 } } } };
}

try {
  const options = { profiles: { "jai-left/alpha": "deep", "jai-right/beta": "fast" }, claudeUsage: false };
  if (exclude) options.exclude = ["jai-left/*"];
  await writeFile(path.join(directory, "opencode.json"), JSON.stringify({
    policies: [
      { action: "provider.use", resource: "*", effect: "deny" },
      ...["jai-left", "jai-right"].map(resource => ({ action: "provider.use", resource, effect: "allow" })),
    ],
    plugins: [{ package: fileURLToPath(new URL("../", import.meta.url)).replaceAll("\\", "/"), options }],
    providers: { "jai-left": await provider("left", "alpha"), "jai-right": await provider("right", "beta") },
  }));
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^OPENCODE_|(?:API_KEY|ACCESS_TOKEN|AUTH_TOKEN)$/.test(key)) delete env[key];
  }
  for (const key of ["CONFIG", "DATA", "STATE", "CACHE"]) env[`XDG_${key}_HOME`] = path.join(directory, key);
  const args = ["run", "--standalone", "--model", "jai-right/jai-auto", "--title", "LocalFallback", "Diagnose the regression."];
  const windows = process.platform === "win32";
  const child = spawn(windows ? "cmd.exe" : "opencode", windows ? ["/d", "/c", "opencode", ...args] : args,
    { cwd: directory, env, windowsHide: true, timeout: 90000, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", data => { output += data; });
  child.stderr.on("data", data => { output += data; });
  const [code] = await once(child, "close");
  const trace = `${output}\nrequests: ${JSON.stringify(requests.map(r => [r.id, r.body.model]))}`;
  assert.equal(code, 0, trace);
  assert.deepEqual(requests.map(r => r.id), exclude ? ["right"] : ["left", "right"], trace);
  assert.match(output, /FALLBACK_OK/, trace);
  const notes = JSON.stringify(requests[0].body.messages).match(/\[JAI Auto\] routing to [^ ]+/g);
  assert.deepEqual(notes, [exclude ? "[JAI Auto] routing to jai-right/beta" : "[JAI Auto] routing to jai-left/alpha"], trace);
  console.log(exclude ? "Excluded provider never called." : "Quota error on left/alpha; the same prompt finished on right/beta.");
} finally {
  for (const server of servers) { server.closeAllConnections(); server.close(); }
  await rm(directory, { recursive: true, force: true, maxRetries: 4 });
}
