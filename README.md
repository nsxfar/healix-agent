# 🧬 Healix Agent

Healix Agent is an autonomous QA testing framework that converts natural-language browser scenarios into observable, resumable Playwright runs. It combines **LangGraph**, **Google Gemini**, **Playwright**, **Zod**, and optional **LangSmith** tracing.

Healix separates browser execution from independent verification, supports human-in-the-loop guidance, records artifacts for every run, and exposes step-level prompts, responses, retry behavior, fallback decisions, latency, token usage, and estimated cost in HTML and JSON reports.

## Why Healix

- Natural-language success criteria instead of fully hand-written browser scripts
- Independent actor/verifier roles for more reliable pass/fail decisions
- Deterministic element references generated from Playwright observations
- LangGraph state machine with retry, recovery, HITL, checkpointing, and resume
- Action plans for safe sequential form filling and other same-page operations
- Persistent run reports with screenshots, video, Playwright trace, prompts, responses, and metrics
- Origin allowlists and redaction-oriented handling for sensitive test data

## Architecture

```text
START ─► init ─► observe ─► reason ──(low conf / human_help)──► hitl (interrupt)
                   ▲          │                                      │
                   │          ├──(finish_check)──► verify ──(pass)──► report ─► END
                   │          │                      │
                   │          ▼                      └─(fail & budget)─► observe
                   └──────── act ◄─(retry)─ recover
```

- **Actor / Judge Separation**: `reason` drives the browser; `verify` independently evaluates every `successCriteria` item against observed evidence, console errors, and network errors.
- **Uses** Playwright `ariaSnapshot()` + deterministic `ref` IDs (`e1`, `e2`, ...) and LangGraph run-scoped state instead of brittle markdown lessons.
- **Dual Traceability**:
  - **LangSmith**: LLM prompts, structured decisions, graph transitions, latency, token usage.
  - **Playwright Artifacts**: `trace.zip`, video recording, per-step screenshots, `report.json`, and `report.html` correlated by `runId`.
- **Native HITL**: Uses LangGraph `interrupt()` + `Command({ resume })` with natural-language guidance support.
- **Node-specific models**: Configurable Reasoner, Recovery, and Verifier model chains with LangChain retry and fallback primitives.
- **Resilience**: Request timeout, structured-output retry, model retry, and model fallback chains.
- **Observability**: Run metrics, step history, LLM prompts/responses, token usage, estimated cost, screenshots, video, and trace artifacts.

## Setup

```bash
npm install
npx playwright install chromium
cp .env.example .env
# Set GOOGLE_API_KEY, node-specific model variables, and LANGCHAIN_API_KEY
```

## Run

```bash
# Typecheck & unit tests
npm run typecheck
npm test

# Run a scenario
npm run run -- scenarios/example.json
```

Public demo scenario:
```bash
npm run run -- scenarios/saucedemo.json
```

Challenging SPA scenario:
```bash
npm run run -- scenarios/toolshop-challenging.json
```

Inspect Playwright trace for any run:
```bash
npx playwright show-trace runs/<runId>/trace.zip
```

## Local Ollama provider

The project can use a local Ollama model instead of Gemini:

```dotenv
LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3:4b
GOOGLE_API_KEY=
```

With `LLM_PROVIDER=ollama`, Reasoner, Recovery, and Verifier use `qwen3:4b`.
Start Ollama first, then run:

```bash
npm run run -- scenarios/example.json
```

## Local LM Studio provider

Start the `google/gemma-4-e4b` model in LM Studio and enable the local server (OpenAI-compatible API):

```dotenv
LLM_PROVIDER=lmstudio
LM_STUDIO_BASE_URL=http://127.0.0.1:1234/v1
LM_STUDIO_MODEL=google/gemma-4-e4b
LM_STUDIO_MAX_TOKENS=2048
GOOGLE_API_KEY=
```

For local LM Studio, use a longer request timeout when needed:

```dotenv
LLM_TIMEOUT_MS=120000
```

With `LLM_PROVIDER=lmstudio`, Reasoner, Recovery, and Verifier use the configured LM Studio model.

Resume an interrupted run:
```bash
npm run resume -- <runId> scenarios/example.json
```

For HITL pauses, the active terminal can answer the resume prompt directly.
After closing or losing the terminal, use the run ID and scenario file with the
resume command; the browser will reopen at the checkpointed URL and wait for
your approval, guidance, or abort response.

## Node-specific models

- Reasoner: `gemini-3.5-flash-lite`
- Recovery: `gemini-3.5-flash-lite`
- Verifier: `gemini-3.6-flash`

These can be overridden with `REASONER_MODEL`, `RECOVERY_MODEL`, and `VERIFIER_MODEL`.
Fallback chains can be overridden with comma-separated `REASONER_FALLBACK_MODELS`, `RECOVERY_FALLBACK_MODELS`, and `VERIFIER_FALLBACK_MODELS`.

## Graph and browser limits

- `MAX_STEPS` limits browser actions performed by the agent.
- `GRAPH_RECURSION_LIMIT` limits LangGraph node transitions and defaults to `100`.
- The two values are independent: Graph recursion counts graph steps, not browser action count.

## LLM resilience

- `LLM_TIMEOUT_MS` controls each structured model request timeout and defaults to `30000`.
- `LLM_MAX_RETRIES` controls transient retry attempts per model and defaults to `2`.
- `LLM_STRUCTURED_VALIDATION_RETRIES` controls Zod validation retries per model and defaults to `2`.
