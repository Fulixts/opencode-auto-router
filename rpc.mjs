import { Rpc } from "@opencode/plugin/rpc";

const empty = { type: "object", additionalProperties: false };
const model = {
  type: "object",
  properties: {
    key: { type: "string" },
    providerID: { type: "string" },
    name: { type: "string" },
    enabled: { type: "boolean" },
    profile: { type: "string" },
  },
  required: ["key", "providerID", "name", "enabled", "profile"],
  additionalProperties: false,
};

// Shared by the server part (implements it) and the Desktop GUI (calls it).
export const JaiAuto = Rpc.define({
  id: "jai-auto",
  methods: {
    models: {
      input: empty,
      output: { type: "object", properties: { models: { type: "array", items: model } }, required: ["models"], additionalProperties: false },
    },
    toggle: {
      input: {
        type: "object",
        properties: { keys: { type: "array", items: { type: "string" } }, enabled: { type: "boolean" } },
        required: ["keys", "enabled"],
        additionalProperties: false,
      },
      output: empty,
    },
    // Diagnostic: the last rate-limit headers/frames seen per provider, to learn each provider's format.
    capture: {
      input: empty,
      output: { type: "object", properties: { entries: { type: "array", items: { type: "object" } } }, required: ["entries"] },
    },
  },
  events: { changed: { schema: empty } },
});
