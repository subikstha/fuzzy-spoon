import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "dotenv";
import { Eval } from "braintrust";
import { createOpenAI } from "@ai-sdk/openai";

import { runAgent } from "../src/agent-core";
import { buildMessages } from "./buildMessages";
import { schemaScorer } from "./scorers/schema";
import { labelKeywordScorer } from "./scorers/labelKeyword";
import { preservationScorer } from "./scorers/preservation";
import { structureScorer } from "./scorers/structure";

// LOCAL_LLM_BASE_URL?: string;
//   LOCAL_LLM_MODEL?: string;
//   LOCAL_LLM_API_KEY?: string;

config({ path: ".dev.vars" });

const llmAi = createOpenAI({
  apiKey: process.env.LOCAL_LLM_API_KEY,
  baseURL: process.env.LOCAL_LLM_BASE_URL,
});

const testCases = JSON.parse(
  readFileSync(join("evals", "datasets", "golden.json"), "utf-8"),
);

// Diagram Agent is the name that shows up in the BrainTrust dashboard
// Data function is basically the test cases
Eval<any, any, any>("Diagram Agent", {
  data: () =>
    testCases.map((tc) => ({
      input: tc,
      expected: tc,
      metadata: { id: tc.id, difficulty: tc.difficulty, category: tc.category },
    })),
  task: async (tc) => {
    const result = await runAgent({
      model: llmAi.chat(process.env.LOCAL_LLM_MODEL as string),
      messages: buildMessages(tc),
    });
    return { text: result.text, elements: result.elements };
  },
  scores: [
    schemaScorer,
    labelKeywordScorer,
    preservationScorer,
    structureScorer,
  ],
});
