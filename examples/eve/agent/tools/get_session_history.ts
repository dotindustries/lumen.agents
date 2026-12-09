import { defineTool } from "eve/tools";
import { z } from "zod";

import { getAgentSession, lumenSessionFrom } from "../lib/lumen";

export default defineTool({
  description:
    "Read the current Lumen agent session: its state and the conversation so far (your activities and messages from people). Use it when a person follows up and you need earlier context.",
  inputSchema: z.object({}),
  label: false,
  async execute(_input, ctx) {
    const session = lumenSessionFrom(ctx);
    const current = await getAgentSession(session.organizationId, session.agentSessionId);
    return {
      state: current.state,
      requestId: current.requestId,
      stepId: current.stepId,
      stopped: current.stopped ?? false,
      activities: current.activities.map(({ type, body, createdAt }) => ({ type, body, createdAt })),
    };
  },
});
