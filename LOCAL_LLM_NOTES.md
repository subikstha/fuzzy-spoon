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
  - Appended `LOCAL_LLM_BASE_URL=http://127.0.0.1:1234/v1`, `LOCAL_LLM_MODEL=qwen2.5-coder-3b-instruct`, and `LOCAL_LLM_API_KEY=lm-studio`, while keeping the existing `GOOGLE_GENERATIVE_AI_API_KEY` line intact.
- **Why:**
  - Cloudflare's local dev runtime (`@cloudflare/vite-plugin` / `workerd`) injects `.dev.vars` into `this.env`.
  - Using `127.0.0.1` instead of `localhost` avoids Windows IPv6 (`::1`) vs. IPv4 (`127.0.0.1`) connection failures when LM Studio listens on IPv4.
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

## 6. Hardware & LM Studio Setup Notes (GTX 1650 Ti — 4 GB VRAM)

- **Chosen model:** `qwen2.5-coder-3b-instruct` (`Q4_K_M` GGUF, ~1.9–2.2 GB weights) fits comfortably inside 4 GB VRAM alongside Windows display overhead and leaves room for the KV cache required by `src/tools.ts` schemas. *(Avoid standard `gemma3:4b`, which lacks native tool calling in Ollama, and avoid 1B–1.5B models for complex nested diagram schemas.)*
- **LM Studio load settings:**
  - **Context Length:** `4096`–`8192` (prevents KV-cache overflow into slow system RAM).
  - **GPU Offload:** Max layers on GPU.
  - **Flash Attention:** Enabled if available.
- **LM Studio server settings:**
  - Start the server on port **`1234`** (`http://127.0.0.1:1234`).
  - Confirm the exact **API Model Identifier** under the **Developer** tab (or via `http://127.0.0.1:1234/v1/models`) and ensure `LOCAL_LLM_MODEL` in `.dev.vars` matches it.
