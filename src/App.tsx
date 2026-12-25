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

// Drop null valued fields. Our tool schemas use nullable rather than
// optional so OpenAI strict mode stays on, which means the agent always
// sends every field. Excalidraw expects undefined for "use the default,"
// not null, and choking on `points: null` for a rectangle is a real bug.
function stripNulls(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null) out[k] = v;
  }
  return out;
}

export default function App() {
  const [excalidrawAPI, setExcalidrawAPI] =
    useState<ExcalidrawImperativeAPI | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  const appliedToolCalls = useRef(new Set());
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
          output: {
            error:
              "Canvas not ready. Let the user be notified to try again in a few seconds",
          },
        }); //NOTE: Here output is what we want the LLM to see
        return;
      }

      if (toolCall.toolName === "queryCanvas") {
        addToolOutput({
          toolCallId: toolCall.toolCallId,
          output: {
            summary: serializeCanvasState(api.getSceneElements() as any), // TOONifying the scene
          },
        });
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
        sendMessage={sendWithCanvas}
        status={status}
      />
    </div>
  );
}
