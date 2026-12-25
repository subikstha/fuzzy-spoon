import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { useAgent } from "agents/react";
import { useAgentChat } from "agents/ai-react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import Canvas from "./components/Canvas";
import ChatPanel from "./components/chat/ChatPanel";
import "./App.css";
import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  newElementWith,
} from "@excalidraw/excalidraw";
import { serializeCanvasState } from "./context/canvas-state";

const sessionId = crypto.randomUUID();

// Recursively drop null valued fields. Our tool schemas use nullable
// rather than optional so OpenAI strict mode stays on, which means the
// agent always sends every field. The Excalidraw skeleton helper expects
// undefined for "use the default," not null, and chokes on `label: null`
// or `start: null`. Recursion is required because nested objects (label,
// start, end) also carry nullable fields like fontSize and textAlign.
function stripNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripNulls);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== null) out[k] = stripNulls(v);
    }
    return out;
  }
  return value;
}

export default function App() {
  const [excalidrawAPI, setExcalidrawAPI] =
    useState<ExcalidrawImperativeAPI | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  const excalidrawAPIRef = useRef<ExcalidrawImperativeAPI | null>(null);
  // NOTE: This ref according to Scott is like to make the canvas ready

  useEffect(() => {
    excalidrawAPIRef.current = excalidrawAPI;
  }, [excalidrawAPI]);

  const handleApiReady = useCallback((api: ExcalidrawImperativeAPI) => {
    setExcalidrawAPI(api);
  }, []);

  const agent = useAgent({ agent: "design-agent", name: sessionId });
  // NOTE: Whenever the AIAgentChat from agent.ts gets a tool call response, and if the tool does not have an execute function
  // NOTE: it sends via websocket a message to the connected clients to tell via onToolCall that it has to be handled on the client
  const { messages, sendMessage, status } = useAgentChat({
    agent,
    onToolCall: async ({ toolCall, addToolOutput }) => {
      const api = excalidrawAPIRef.current;
      if (!api) {
        addToolOutput({
          toolCallId: toolCall.toolCallId,
          output: { error: "canvas not ready" },
        });
        return;
      }

      if (toolCall.toolName === "queryCanvas") {
        addToolOutput({
          toolCallId: toolCall.toolCallId,
          output: {
            summary: serializeCanvasState(api.getSceneElements() as any),
          },
        });
        return;
      }

      if (toolCall.toolName === "addElements") {
        const { elements } = toolCall.input as {
          elements: Record<string, unknown>[];
        };
        console.log("Elements", elements);
        // Strip null fields before handing to convertToExcalidrawElements.
        // Our nullable schema forces the model to send every field, but
        // Excalidraw expects undefined (not null) for "use the default."
        // Null `points`, `startBinding`, `endBinding` will crash the helper.
        const cleaned = elements.map(stripNulls);
        const newOnes = convertToExcalidrawElements(cleaned as never, {
          regenerateIds: false,
        });
        const next = [...api.getSceneElements(), ...newOnes];
        api.updateScene({
          elements: next,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        api.scrollToContent(next, { fitToContent: true });
        addToolOutput({
          toolCallId: toolCall.toolCallId,
          output: { added: newOnes.length },
        });
        return;
      }

      if (toolCall.toolName === "updateElements") {
        const { updates } = toolCall.input as {
          updates: { id: string; fields: Record<string, unknown> }[];
        };
        const byId = new Map(updates.map((u) => [u.id, stripNulls(u.fields)]));
        const next = api.getSceneElements().map((el) => {
          const fields = byId.get(el.id);
          return fields && Object.keys(fields).length > 0
            ? newElementWith(el, fields as never)
            : el;
        });
        api.updateScene({
          elements: next,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        addToolOutput({
          toolCallId: toolCall.toolCallId,
          output: { updated: byId.size },
        });
        return;
      }

      if (toolCall.toolName === "removeElements") {
        const { ids } = toolCall.input as { ids: string[] };
        const remove = new Set(ids);
        const next = api.getSceneElements().filter((el) => !remove.has(el.id));
        api.updateScene({
          elements: next,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        addToolOutput({
          toolCallId: toolCall.toolCallId,
          output: { removed: remove.size },
        });
        return;
      }
    },
  });

  // Wrap sendMessage so every outgoing user message also carries a snapshot
  // of the current canvas state in a data-canvas-state part. The worker
  // reads this off the latest user message and serializes it into the
  // system prompt. This is the lesson 6 transport for canvas awareness; a
  // later lesson will replace it with a client side tool the agent can
  // call directly when it actually needs the info.
  const sendWithCanvas = useMemo(
    () => (msg: { role: "user"; parts: { type: "text"; text: string }[] }) => {
      const elements = excalidrawAPI?.getSceneElements() ?? [];
      sendMessage({
        ...msg,
        parts: [
          ...msg.parts,
          { type: "data-canvas-state", data: { elements } } as never, // This what we are putting, so that the LLM sees the elements in the data-canvas-state
        ],
      });
    },
    [sendMessage, excalidrawAPI],
  );
  // NOTE: We are sending each message with the raw canvas but also putting it in the system prompt as TOON
  // NOTE: This sendWithCanvas is what is used to send the canvas along with whatever new message the user sends to the agent
  // NOTE: The last thing that we need to do is take the canvas from the 'data-canvas-part' and pass it into the agent and that will complete the transformation

  // useEffect(() => {
  //   if (!excalidrawAPI) return;

  //   for (const message of messages) {
  //     if (message.role !== "assistant") continue;
  //     for (const part of message.parts ?? []) {
  //       if (
  //         part.type !== "tool-generateDiagram" &&
  //         part.type !== "tool-modifyDiagram"
  //       ) {
  //         continue;
  //       }
  //       if (part.state !== "output-available") continue;
  //       if (appliedToolCalls.current.has(part.toolCallId)) continue;
  //       if (part.type === "tool-generateDiagram") {
  //         appliedToolCalls.current.add(part.toolCallId);
  //         const output = part.output as { elements?: any };
  //         const skeletonElements = output.elements;

  //         if (Array.isArray(skeletonElements) && skeletonElements.length > 0) {
  //           const elements = convertToExcalidrawElements(skeletonElements, {
  //             regenerateIds: false,
  //           });
  //           excalidrawAPI.updateScene({ elements });
  //           excalidrawAPI.scrollToContent(elements, { fitToContent: true });
  //         }
  //       } else if (part.type === "tool-modifyDiagram") {
  //         appliedToolCalls.current.add(part.toolCallId);
  //         const output = part.output as {
  //           elementId?: string;
  //           updates?: Record<string, any>;
  //         };

  //         if (output?.elementId && output.updates) {
  //           const current = excalidrawAPI.getSceneElements();
  //           const next = current.map((el) => {
  //             return el.id === output.elementId
  //               ? newElementWith(el, output.updates as any)
  //               : el;
  //           });

  //           excalidrawAPI.updateScene({
  //             elements: next,
  //             captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  //           });
  //         }
  //       }
  //     }
  //   }
  // }, [messages, excalidrawAPI]);

  return (
    <div className={`app ${theme}`}>
      <div className="canvas-container">
        <Canvas onApiReady={handleApiReady} onThemeChange={setTheme} />
      </div>
      <ChatPanel
        messages={messages}
        sendMessage={sendMessage}
        status={status}
      />
    </div>
  );
}
