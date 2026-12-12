# Switching from a Cloud LLM to a Local LLM

Reference notes for migrating this project from Google Gemini (`@ai-sdk/google`) to a local OpenAI-compatible LLM server such as **Ollama** or **LM Studio**.

---

## 1. Current Cloud Setup Overview

All LLM provider configuration lives in the Cloudflare Worker backend; the React frontend and Excalidraw canvas do not reference any model directly.

- `src/agent.ts` — Imports `createGoogleGenerativeAI` from `@ai-sdk/google` and calls `google("gemini-3.5-flash-lite")` inside `DesignAgent.onChatMessage()` with `streamText(...)`, `tools`, and `stopWhen: stepCountIs(5)`.
- `src/worker.ts` — Declares `GOOGLE_GENERATIVE_AI_API_KEY: string` in the Worker `Env` interface.
- `src/tools.ts` — Defines `generateDiagram` (nested array of Excalidraw element objects) and `modifyDiagram` (all-nullable `updates` fields for strict JSON schema mode).
- `package.json` — Already includes `@ai-sdk/openai` (`^3.0.50`) and `ai` (`^6.0.146`) alongside `@ai-sdk/google` (`^3.0.0`).
- `.dev.vars` / `.dev.vars.example` — Stores local Worker environment variables/secrets.

---

## 2. Required Code & Config Changes

### Step 1: Update `src/agent.ts`

Replace `@ai-sdk/google` with `createOpenAI` from `@ai-sdk/openai` (already installed in `package.json`), pointing `baseURL` at your local server's OpenAI-compatible `/v1` endpoint.

> **Important `@ai-sdk/openai` v3 gotcha:** Calling `provider(modelId)` defaults to OpenAI's `/responses` endpoint (`createResponsesModel`), which local servers often do not implement or only partially support. Call `provider.chat(modelId)` instead so requests go to `/chat/completions`, and always pass a non-empty `apiKey` string (e.g. `"ollama"` or `"lm-studio"`), because `@ai-sdk/openai` validates that `apiKey` is present.

```ts
import { AIChatAgent } from "@cloudflare/ai-chat";
import { streamText, convertToModelMessages, stepCountIs } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { tools } from "./tools";

interface Env {
  LOCAL_LLM_BASE_URL?: string;
  LOCAL_LLM_MODEL?: string;
  LOCAL_LLM_API_KEY?: string;
}

// Keep SYSTEM_PROMPT as-is

export class DesignAgent extends AIChatAgent<Env> {
  async onChatMessage() {
    const localProvider = createOpenAI({
      baseURL: this.env.LOCAL_LLM_BASE_URL || "http://127.0.0.1:11434/v1",
      apiKey: this.env.LOCAL_LLM_API_KEY || "local-dev",
    });

    const modelId = this.env.LOCAL_LLM_MODEL || "qwen3:8b";

    const result = streamText({
      model: localProvider.chat(modelId),
      system: SYSTEM_PROMPT,
      messages: await convertToModelMessages(this.messages),
      tools,
      stopWhen: stepCountIs(5),
    });

    return result.toUIMessageStreamResponse();
  }
}
```

*(Alternative: install `@ai-sdk/openai-compatible` or a dedicated provider such as `ai-sdk-ollama` if you need provider-specific features like Ollama's `num_ctx` or thinking-mode toggles.)*

### Step 2: Update `Env` in `src/worker.ts`

Keep `Env` in `src/worker.ts` aligned with `src/agent.ts`:

```ts
interface Env {
  DesignAgent: DurableObjectNamespace;
  LOCAL_LLM_BASE_URL?: string;
  LOCAL_LLM_MODEL?: string;
  LOCAL_LLM_API_KEY?: string;
}
```

### Step 3: Update `.dev.vars` (and `.dev.vars.example`)

Configure the local endpoint and model name in `.dev.vars`:

**For Ollama:**
```ini
LOCAL_LLM_BASE_URL=http://127.0.0.1:11434/v1
LOCAL_LLM_MODEL=qwen3:8b
LOCAL_LLM_API_KEY=ollama
```

**For LM Studio:**
```ini
LOCAL_LLM_BASE_URL=http://127.0.0.1:1234/v1
LOCAL_LLM_MODEL=your-loaded-model-id
LOCAL_LLM_API_KEY=lm-studio
```

### Step 4: Optional Cleanup in `package.json`

- Remove `@ai-sdk/google` if you are permanently switching to local models, **or**
- Keep both `@ai-sdk/google` and `@ai-sdk/openai` and toggle between cloud and local using an environment variable (e.g., `LLM_PROVIDER=local` vs `google`).

---

## 3. Project-Specific Gotchas & Checklist

- **Model must support tool calling + structured nested JSON:** `DesignAgent` depends on multi-step tool calls (`generateDiagram` and `modifyDiagram` in `src/tools.ts`). Choose a tool-capable model (e.g., **Qwen 3 / Qwen 2.5**, **Llama 3.1/3.2/3.3**, **Mistral Small / Nemo**, or **Gemma 3/4** with tool support) at **7B–14B+ parameters** where possible. Very small models (1B–3B) frequently emit raw JSON in text instead of structured tool calls or drop required coordinates.
- **Strict JSON schema compatibility:** `modifyDiagram` uses `.nullable()` on every property inside `updates` for OpenAI strict mode. If a local server rejects strict schema flags, pass:
  ```ts
  providerOptions: {
    openai: { strictJsonSchema: false },
  }
  ```
  inside `streamText(...)` (or use `@ai-sdk/openai-compatible`).
- **Use `127.0.0.1` instead of `localhost` on Windows:** `npm run dev` runs inside Cloudflare's local `workerd` runtime via `@cloudflare/vite-plugin` (`vite.config.ts`). On Windows, `localhost` may resolve to IPv6 `::1` while Ollama/LM Studio binds to IPv4 `127.0.0.1`, causing connection refused errors.
- **Increase context length (`n_ctx`):** The system prompt + Excalidraw Zod schemas + multi-turn chat history consume significant tokens. Configure at least **8k–16k** context length in Ollama or LM Studio (small default context sizes like 2k/4k can truncate schemas or tool outputs).
- **Adjust CLI test timeouts if needed:** `scripts/test-agent.mjs` has a `60000` ms (60s) WebSocket timeout. Larger local models on modest hardware may need a higher timeout.
- **Local dev vs. cloud deployment:** A deployed Cloudflare Worker (`wrangler deploy`) cannot reach `127.0.0.1` on your local machine unless exposed via a tunnel (such as `cloudflared`) or switched back to a hosted endpoint / Cloudflare Workers AI.

---

## 4. Ollama vs. LM Studio Comparison

Both tools run local GGUF models (via `llama.cpp`, plus MLX support on Apple Silicon) and expose an OpenAI-compatible HTTP API (`/v1/chat/completions`), so both work with the changes above.

| Feature | Ollama | LM Studio |
| :--- | :--- | :--- |
| **Primary UX** | CLI + lightweight background daemon (with a simple desktop app) | Full desktop GUI + `lms` CLI |
| **Model Discovery & Quantization** | Curated registry (`ollama.com/library`) with simple tags (`qwen3:8b`) | Direct Hugging Face search with granular quantization picker (`Q4_K_M`, `Q6_K`, `Q8_0`, etc.) |
| **Tuning & Prompt Debugging** | Configured via `Modelfile` or API request parameters | Visual sliders for GPU layers, context length, flash attention, KV cache, plus **live request/response & tool-call logs** |
| **Tool-Calling Visibility** | Works out of the box for supported library models; custom templates require editing a `Modelfile` | Easy to inspect exact incoming schemas, Jinja templates, and raw tool-call JSON in the Developer / Local Server tab |
| **Resource Overhead & Automation** | Low-overhead headless service; easy to script in dev workflows, Docker, or CI evals | Heavier Electron app when GUI is open (though `lms server start` can run headlessly) |
| **License** | Open-source (MIT) | Free for personal and most workplace use, closed-source |

### Which One Should You Choose?

- **Pick Ollama** if you want a **lightweight, CLI-first, scriptable** workflow alongside `npm run dev`, `npm run agent`, and automated evals.
- **Pick LM Studio** if you want **visual hardware tuning and live request inspection**—especially helpful when debugging why a local model fails `generateDiagram` or `modifyDiagram` tool calls or when fitting a model into tight VRAM.

---

## 5. Actual Changes Applied in This Repository (and Why)

Below is a record of the exact edits made to configure this project for **LM Studio** (`qwen2.5-coder-3b-instruct`) while preserving a fallback to Google Gemini.

### 1. `src/agent.ts`
- **What changed:**
  - Kept `createGoogleGenerativeAI` from `@ai-sdk/google` and added `createOpenAI` from `@ai-sdk/openai` (already installed in `package.json`).
  - Updated `interface Env` so `GOOGLE_GENERATIVE_AI_API_KEY` is optional (`?`) and added optional `LOCAL_LLM_BASE_URL`, `LOCAL_LLM_MODEL`, and `LOCAL_LLM_API_KEY`.
  - Extracted `createModel(env: Env)` and updated `DesignAgent.onChatMessage()` to call `streamText({ model: createModel(this.env), ... })`.
  - When `env.LOCAL_LLM_BASE_URL` is set, `createModel` returns `localProvider.chat(env.LOCAL_LLM_MODEL || "qwen2.5-coder-3b-instruct")`; otherwise it falls back to `google("gemini-3.5-flash-lite")`.
- **Why:**
  - **Conditional switching without losing Gemini:** Checking `env.LOCAL_LLM_BASE_URL` lets you switch between LM Studio and Gemini purely via `.dev.vars` without editing TypeScript again.
  - **Using `.chat(...)` instead of `localProvider(...)`:** In `@ai-sdk/openai` v3, calling `localProvider(modelId)` defaults to the OpenAI Responses API (`/responses`), whereas `.chat(modelId)` uses `/chat/completions`, which LM Studio and Ollama support reliably.
  - **Passing a fallback `apiKey` (`"lm-studio"`):** `@ai-sdk/openai` throws if `apiKey` is empty/undefined, even when talking to a local server that does not enforce authentication.
  - **Reusing existing dependencies:** `@ai-sdk/openai` (`^3.0.50`) was already in `package.json`, so no new packages needed to be installed.

### 2. `src/worker.ts`
- **What changed:**
  - Updated `interface Env` to make `GOOGLE_GENERATIVE_AI_API_KEY` optional and added `LOCAL_LLM_BASE_URL?: string`, `LOCAL_LLM_MODEL?: string`, and `LOCAL_LLM_API_KEY?: string`.
- **Why:**
  - `src/worker.ts` defines the top-level Cloudflare Worker `ExportedHandler<Env>` binding contract. Keeping `Env` synchronized with `src/agent.ts` prevents TypeScript mismatches and ensures Wrangler/Vite exposes the local LLM environment variables to the Worker.

### 3. `.dev.vars`
- **What changed:**
  - Initially configured `LOCAL_LLM_BASE_URL`, `LOCAL_LLM_MODEL`, and `LOCAL_LLM_API_KEY` for LM Studio on `127.0.0.1:1234/v1`, then updated `.dev.vars` to point at **Ollama** running on a separate Linux laptop over Wi-Fi (`http://192.168.1.26:11434/v1` with `qwen3:4b-instruct-2507-q4_K_M` and `LOCAL_LLM_API_KEY=ollama`), keeping the LM Studio lines commented out and preserving the existing `GOOGLE_GENERATIVE_AI_API_KEY`.
- **Why:**
  - Cloudflare's local dev runtime (`@cloudflare/vite-plugin` / `workerd`) injects `.dev.vars` into `this.env`, so switching between LM Studio, remote LAN Ollama, and Gemini only requires editing `.dev.vars` (no TypeScript changes needed).
  - Using `127.0.0.1` for same-machine servers avoids Windows IPv6 (`::1`) vs. IPv4 (`127.0.0.1`) connection failures; using the LAN IP (`192.168.1.26`) connects to the Linux Ollama host over Wi-Fi.
  - Preserving `GOOGLE_GENERATIVE_AI_API_KEY` lets you revert to Gemini at any time simply by commenting out the `LOCAL_LLM_*` lines.

### 4. `.dev.vars.example`
- **What changed:**
  - Added `GOOGLE_GENERATIVE_AI_API_KEY` and commented examples for `LOCAL_LLM_BASE_URL`, `LOCAL_LLM_MODEL`, and `LOCAL_LLM_API_KEY`.
- **Why:**
  - Documents the supported environment variables for future setup without committing real API keys to git (`.dev.vars` is gitignored).

### Files Intentionally Left Unchanged
- **`package.json`** — Already includes `@ai-sdk/openai`; `@ai-sdk/google` was kept for the Gemini fallback.
- **`src/tools.ts`** — Kept `generateDiagram` and `modifyDiagram` schemas intact; only the model/provider layer needed to change.
- **Frontend (`src/App.tsx`, `src/components/**`)** — The React/Excalidraw UI communicates only with `DesignAgent` over WebSockets and is completely model-agnostic.

---

## 6. Hardware, Model Selection & Setup Notes

### Local Laptop (GTX 1650 Ti — 4 GB VRAM, LM Studio)
- **Why `qwen2.5-coder` output raw JSON in chat:** `qwen2.5-coder-0.5b-instruct` and `qwen2.5-coder-3b-instruct` are tuned primarily for code completion rather than agentic tool calling, so they often dump raw JSON into chat text instead of emitting `<tool_call>` blocks.
- **Better 3B–4B tool-calling options for 4 GB VRAM:**
  - `Qwen3-4B-Instruct-2507` (`Q4_K_M`, ~2.5–2.7 GB weights) — non-thinking variant with strong native tool calling; clamp **Context Length = `4096`** and enable **Flash Attention**.
  - `Qwen2.5-3B-Instruct` (non-coder, ~1.9–2.1 GB) or `Llama-3.2-3B-Instruct` (~2.0 GB) — more VRAM headroom for `8192` context, though weaker on complex multi-step nested schemas than Qwen3 4B.
- **LM Studio tips:** Check for the **hammer icon ("Trained for tool use")**, set **Temperature = `0.1`–`0.2`**, start the server on port `1234`, and refresh `http://localhost:5173` after changing models so old raw-JSON turns aren't left in session history.

### Remote Linux Laptop over Wi-Fi (GTX 1060 — 6 GB VRAM, Ollama)
- **Chosen model:** `qwen3:4b-instruct-2507-q4_K_M` (~2.5 GB weights).
  - Carries Ollama's `tools` capability (check with `ollama show qwen3:4b-instruct-2507-q4_K_M`).
  - Runs in non-thinking mode (fast tool calls without `<think>` token delay).
  - Noticeably stronger at nested Excalidraw schemas (`generateDiagram` / `modifyDiagram`) and multi-turn tool use than `llama-3.2-3b-instruct`, while leaving plenty of 6 GB VRAM headroom for an `8192` context window.
  - *(Higher-IQ 7B alternative like `qwen2.5:7b` at ~4.7 GB is a tight fit on 6 GB VRAM and needs Flash Attention + `q8_0` KV cache to avoid spilling to system RAM.)*
- **Linux `systemd` configuration (`sudo systemctl edit ollama.service`):**
  ```ini
  [Service]
  Environment="OLLAMA_HOST=0.0.0.0:11434"
  Environment="OLLAMA_CONTEXT_LENGTH=8192"
  Environment="OLLAMA_FLASH_ATTENTION=1"
  Environment="OLLAMA_KV_CACHE_TYPE=q8_0"
  ```
  Then run `sudo systemctl daemon-reload && sudo systemctl restart ollama` and allow TCP port `11434` in the Linux firewall (e.g., `sudo ufw allow 11434/tcp`).
- **Verification:**
  - From Windows PowerShell: `Invoke-RestMethod http://192.168.1.26:11434/api/tags`
  - On Linux while generating: `ollama ps` (confirm **`100% GPU`** and **`8192`** context)
  - On Windows: restart `npm run dev` after editing `.dev.vars` and refresh `http://localhost:5173`.
