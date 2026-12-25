import { tool } from "ai";
import { z } from "zod";
import { getIndex } from "../rag/vector-store";

export function makeSearchKnowledge(env: any) {
  return tool({
    description: `Search private docs on things related to internal architecture`,
    inputSchema: z.object({
      query: z
        .string()
        .describe("Natural language query describing what you need to know"),
    }),
    // NOTE: The query description should be improved and also in the execute function, alongside the query, the user query can also be passed along according to scott
    execute: async ({ query }) => {
      try {
        const index = getIndex(env);
        const results = await index.query({
          data: query,
          topK: 3, // NOTE: topK is like how many do you want to send back, here it says top 3 results
          includeMetadata: true,
        });

        return {
          results: results.map((r) => ({
            source: r.metadata.source ?? r.id,
            content: r.metadata.content ?? "",
            // NOTE: we can also add a score which signifies how relevant it thought it was
          })),
        };
      } catch (e) {
        return { error: "oops something bad happened" };
      }
    },
  });
}
