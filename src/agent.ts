import { AIChatAgent } from "@cloudflare/ai-chat";
import { convertToModelMessages, type UIMessage } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { streamAgent } from "./agent-core";
import { ExcalidrawElement } from "./schemas";

interface Env {
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  LOCAL_LLM_BASE_URL?: string;
  LOCAL_LLM_MODEL?: string;
  LOCAL_LLM_API_KEY?: string;
  TAVILY_API_KEY?: string;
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

type CanvasStatePart = { type: "data-canvas-state"; data: { elements: any[] } };

function extractCanvasState(messages: UIMessage[]): ExcalidrawElement[] {
  const last = messages.at(-1); // The last message on the array is always the user message when the message comes to the agent
  const part = last?.parts.find(
    (p): p is CanvasStatePart =>
      (p as { type?: string }).type === "data-canvas-state",
  );
  console.log("This is the canvas-state part", part);
  return part?.data.elements ?? [];
}

export class DesignAgent extends AIChatAgent<Env> {
  async onChatMessage() {
    const canvasState = extractCanvasState(this.messages);
    const result = streamAgent({
      model: createModel(this.env),
      messages: await convertToModelMessages(this.messages),
      env: { TAVILY_API_KEY: this.env.TAVILY_API_KEY },
      // canvasState,
    });

    return result.toUIMessageStreamResponse();
  }
}
