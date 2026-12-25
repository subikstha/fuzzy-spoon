import { tool } from "ai";
import { z } from "zod";
import { elementSchema } from "./element-schema";

const updateFields = z.object({
  x: z.number().nullable().describe("New x position, or null"),
  y: z.number().nullable().describe("New y position, or null"),
  width: z.number().nullable().describe("New width, or null"),
  height: z.number().nullable().describe("New height, or null"),
  text: z.string().nullable().describe("New label or text content, or null"),
  fontSize: z.number().nullable(),
  textAlign: z.enum(["left", "center", "right"]).nullable(),
  strokeColor: z.string().nullable().describe("Hex stroke color, or null"),
  backgroundColor: z.string().nullable().describe("Hex fill color, or null"),
  fillStyle: z.enum(["solid", "hachure", "cross-hatch"]).nullable(),
  strokeWidth: z.number().nullable(),
  roughness: z.number().nullable(),
  opacity: z.number().nullable(),
});

export const updateElements = tool({
  description: `Update one or more elements on the canvas by id. Pass null for every field you do not want to update`,
  inputSchema: z.object({
    updates: z.array(
      z.object({
        id: z.string(), // id of the elements that are getting updated
        fields: updateFields, // these are the fields that are getting updated
      }),
    ),
  }),
});
