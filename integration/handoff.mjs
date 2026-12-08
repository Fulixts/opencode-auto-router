// Run with `npm run test:integration` and the OpenCode 2.4.5 CLI on PATH.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const directory = await mkdtemp(path.join(os.tmpdir(), "jai-handoff-"));
const servers = [];
const requests = [];
const findings = "The observed marker is violet-317.";
const evidence = "observed-on-disk-6347";
const prompt = "Diagnose the sample.";
const queue = process.argv.includes("--queue");

async function provider(id, model) {
  const server = http.createServer(async (req, res) => {
    let input = "";
    for await (const chunk of req) input += chunk;
    const body = JSON.parse(input);
    requests.push({ id, body });
    const tool = [
      { id: "call_read", name: "read", args: { path: path.join(directory, "sample.txt") } },
      { id: "call_jai", name: "jai_handoff", args: { stage: "lookup", findings } },
    ][requests.length - 1];
    const delta = tool ? { tool_calls: [{ index: 0, id: tool.id, type: "function",
      function: { name: tool.name, arguments: JSON.stringify(tool.args) } }] }
      : { content: "HANDOFF_OK" };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const [part, finish] of [[{ role: "assistant", ...delta }, null], [{}, tool ? "tool_calls" : "stop"]]) {
      const event = { id: "chatcmpl-local", object: "chat.completion.chunk", created: 1, model,
        choices: [{ index: 0, delta: part, finish_reason: finish }] };
      res.write(`data: ${JSON.stringify(event)}\n\n`);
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
  await writeFile(path.join(directory, "sample.txt"), evidence);
  const profiles = { "jai-left/alpha": "deep", "jai-right/beta": "fast" };
  const plugins = [{ package: fileURLToPath(new URL("../", import.meta.url)).replaceAll("\\", "/"), options: { profiles, claudeUsage: false } }];
  if (queue) {
    // Directory plugin layout, with the same installed SDK as the project.
    const fixture = path.join(directory, ".opencode/plugins/queue-probe");
    const { mkdir, symlink } = await import("node:fs/promises");
    await mkdir(fixture, { recursive: true });
    await writeFile(path.join(fixture, "index.js"), await readFile(new URL("queue-probe.mjs", import.meta.url)));
    await symlink(fileURLToPath(new URL("../node_modules", import.meta.url)), path.join(fixture, "node_modules"), "junction");
  }
  await writeFile(path.join(directory, "opencode.json"), JSON.stringify({
    policies: [
      { action: "provider.use", resource: "*", effect: "deny" },
      ...["jai-left", "jai-right"].map(resource => ({ action: "provider.use", resource, effect: "allow" })),
    ],
    plugins,
    providers: { "jai-left": await provider("left", "alpha"), "jai-right": await provider("right", "beta") },
  }));
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^OPENCODE_|(?:API_KEY|ACCESS_TOKEN|AUTH_TOKEN)$/.test(key)) delete env[key];
  }
  for (const key of ["CONFIG", "DATA", "STATE", "CACHE"]) env[`XDG_${key}_HOME`] = path.join(directory, key);
  const args = ["run", "--standalone", "--model", "jai-left/jai-auto", "--title", "LocalHandoff", prompt];
  const windows = process.platform === "win32";
  const child = spawn(windows ? "cmd.exe" : "opencode", windows ? ["/d", "/c", "opencode", ...args] : args,
    { cwd: directory, env, windowsHide: true, timeout: 90000, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", data => { output += data; });
  child.stderr.on("data", data => { output += data; });
  const [code] = await once(child, "close");
  assert.equal(code, 0, output);
  assert.deepEqual((queue ? requests.slice(0, 3) : requests).map(({ id, body }) => [id, body.model]), [["left", "alpha"], ["left", "alpha"], ["right", "beta"]], output);
  const [first, , second] = requests;
  assert.ok(first.body.tools.some(t => t.function?.name === "jai_handoff"));
  const history = second.body.messages;
  assert.ok(history.some(m => m.role === "tool" && m.tool_call_id === "call_read" && JSON.stringify(m.content).includes(evidence)));
  assert.ok(history.some(m => m.role === "user" && JSON.stringify(m.content).includes(prompt)));
  assert.ok(history.some(m => m.role === "assistant" && m.tool_calls?.some(t => t.id === "call_jai")));
  assert.ok(history.some(m => m.role === "tool" && m.tool_call_id === "call_jai" &&
    JSON.stringify(m.content).includes(findings) && JSON.stringify(m.content).includes("jai-right/beta")));
  assert.match(output, /HANDOFF_OK/);
  if (queue) {
    assert.deepEqual(JSON.parse(await readFile(path.join(directory, "queue-probe.json"), "utf8")),
      { providerID: "jai-left", id: "jai-auto", variant: "alpha" });
    assert.ok(!JSON.stringify(requests[1].body.messages).includes("QUEUE_PROBE"));
    assert.equal(requests.length, 4);
    assert.equal(requests[3].id, "right");
    assert.ok(requests[3].body.messages.some(m => m.role === "user" && JSON.stringify(m.content).includes("QUEUE_PROBE")));
    console.log("Queued user message delivered in request four, after the active turn completed.");
  }
  console.log("One prompt: left/alpha → jai_handoff → right/beta; user history, tool call and result verified.");
} finally {
  for (const server of servers) { server.closeAllConnections(); server.close(); }
  await rm(directory, { recursive: true, force: true, maxRetries: 4 });
}
