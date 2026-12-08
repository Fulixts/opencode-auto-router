import { Plugin } from "@opencode/plugin";
import { writeFile } from "node:fs/promises";
import path from "node:path";

export default Plugin.define({
  id: "jai-test-queue-probe",
  async setup(ctx) {
    await ctx.tool.hook("execute.after", async ({ tool, sessionID, status }) => {
      if (tool !== "read" || status !== "completed") return;
      await ctx.session.prompt({ sessionID, text: "List queued items QUEUE_PROBE", delivery: "queue" });
      const { model } = await ctx.session.get({ sessionID });
      await writeFile(path.join(ctx.location.directory, "queue-probe.json"), JSON.stringify(model));
    });
  },
});
