import { AIChatAgent } from "@cloudflare/ai-chat";
import { streamText, convertToModelMessages, stepCountIs } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { tools } from "./tools";
import { SYSTEM_PROMPT } from "./system-prompt";

interface Env {
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  LOCAL_LLM_BASE_URL?: string;
  LOCAL_LLM_MODEL?: string;
  LOCAL_LLM_API_KEY?: string;
}

function createModel(env: Env) {
  if (env.LOCAL_LLM_BASE_URL) {
    const localProvider = createOpenAI({
      baseURL: env.LOCAL_LLM_BASE_URL,
      apiKey: env.LOCAL_LLM_API_KEY || "lm-studio",
    });
    return localProvider.chat(
      env.LOCAL_LLM_MODEL || "qwen2.5-coder-3b-instruct",
    );
  }

  const google = createGoogleGenerativeAI({
    apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY,
  });
  return google("gemini-3.5-flash-lite");
}

export class DesignAgent extends AIChatAgent<Env> {
  async onChatMessage() {
    const result = streamText({
      model: createModel(this.env),
      system: SYSTEM_PROMPT,
      messages: await convertToModelMessages(this.messages),
      tools,
      stopWhen: stepCountIs(5),
    });

    return result.toUIMessageStreamResponse();
  }
}
