import { defineTool } from "eve/tools";
import { z } from "zod";

import { lumenSessionFrom, postActivity } from "../lib/lumen";

export default defineTool({
  description:
    "Finish the Lumen step with a short summary for the people on the request. Pass the final field values in `values` (field id to value). Lumen rejects the call if required fields are missing or invalid; fix them and call again. Only call this when the step is really done.",
  inputSchema: z.object({
    summary: z.string().min(1).describe("One or two sentences, in Markdown, on what you did and decided."),
    values: z
      .record(z.string(), z.unknown())
      .optional()
      .describe("Final field values for the step, keyed by field id."),
  }),
  label: false,
  endsTurn: true,
  async execute({ summary, values }, ctx) {
    const session = lumenSessionFrom(ctx);
    await postActivity(session.organizationId, session.agentSessionId, {
      type: "response",
      body: summary,
      ...(values ? { completion: values } : {}),
      idempotencyKey: `response:${ctx.callId}`,
    });
    return { completed: true };
  },
});
