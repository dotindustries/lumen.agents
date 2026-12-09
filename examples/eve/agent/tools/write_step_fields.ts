import { defineTool } from "eve/tools";
import { z } from "zod";

import { lumenSessionFrom, writeStepFields } from "../lib/lumen";

export default defineTool({
  description:
    "Save values to fields of the Lumen step you are working on, without finishing the step. Keys are field ids from the step schema. Values must match the schema.",
  inputSchema: z.object({
    values: z.record(z.string(), z.unknown()).describe("Field id to value, matching the step schema."),
  }),
  label: { start: () => "Saving step fields" },
  async execute({ values }, ctx) {
    const session = lumenSessionFrom(ctx);
    const result = await writeStepFields(session.organizationId, session.agentSessionId, values, `fields:${ctx.callId}`);
    return { saved: Object.keys(result.values) };
  },
});
