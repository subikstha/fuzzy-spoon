import { tool } from "ai";
import { z } from "zod";

export const removeElements = tool({
  description: `Remove elements from the canvas by id. Call queryCanvas first if you don't know what is there.`,
  inputSchema: z.object({
    ids: z.array(z.string()).describe("Array of element ids to remove"),
  }),
  strict: true,
});
