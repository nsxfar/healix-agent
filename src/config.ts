// Central application configuration with environment parsing and Zod validation.

import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config();

const ConfigSchema = z.object({
  googleApiKey: z.string().default(''),
  llmProvider: z.enum(['gemini', 'ollama', 'lmstudio']).default('gemini'),
  ollamaBaseUrl: z.string().url().default('http://127.0.0.1:11434'),
  ollamaModel: z.string().default('qwen3:4b'),
  lmStudioBaseUrl: z.string().url().default('http://127.0.0.1:1234/v1'),
  lmStudioModel: z.string().default('google/gemma-4-e4b'),
  lmStudioMaxTokens: z.coerce.number().int().positive().default(2048),
  geminiModel: z.string().default('gemini-3.5-flash-lite'),
  reasonerModel: z.string().default('gemini-3.5-flash-lite'),
  reasonerFallbackModels: z.array(z.string()).default(['gemini-3.6-flash', 'gemini-helium']),
  recoveryModel: z.string().default('gemini-3.5-flash-lite'),
  recoveryFallbackModels: z.array(z.string()).default(['gemini-3.6-flash', 'gemini-helium']),
  verifierModel: z.string().default('gemini-3.6-flash'),
  verifierFallbackModels: z.array(z.string()).default(['gemini-3.5-flash-lite', 'gemini-helium']),
  geminiTemperature: z.coerce.number().min(0).max(2).default(0.1),
  googleApiBaseUrl: z.string().optional(),
  llmTimeoutMs: z.coerce.number().int().positive().default(30000),
  llmMaxRetries: z.coerce.number().int().nonnegative().default(2),
  llmStructuredValidationRetries: z.coerce.number().int().nonnegative().default(2),

  langsmithTracing: z.coerce.boolean().default(false),
  langsmithProject: z.string().default('healix-agent'),
  langsmithEndpoint: z.string().url().optional(),
  langsmithApiKey: z.string().default(''),
  langsmithAgentId: z.string().optional(),
  langsmithAgentEnvironment: z.string().optional(),

  headless: z.coerce.boolean().default(true),
  viewportWidth: z.coerce.number().int().positive().default(1280),
  viewportHeight: z.coerce.number().int().positive().default(720),
  actionTimeoutMs: z.coerce.number().int().positive().default(8000),
  navigationTimeoutMs: z.coerce.number().int().positive().default(30000),

  maxSteps: z.coerce.number().int().positive().default(30),
  graphRecursionLimit: z.coerce.number().int().positive().default(100),
  maxRetriesPerAction: z.coerce.number().int().nonnegative().default(2),
  maxRecoveries: z.coerce.number().int().nonnegative().default(5),
  maxVerifyRetries: z.coerce.number().int().nonnegative().default(2),
  confidenceThreshold: z.coerce.number().min(0).max(1).default(0.55),

  hitlMode: z.enum(['never', 'on-low-confidence', 'always']).default('on-low-confidence'),
  outputDir: z.string().default(path.resolve(process.cwd(), 'runs')),
  checkpointDir: z.string().default(path.resolve(process.cwd(), 'runs')),
});

export type AppConfig = z.infer<typeof ConfigSchema>;

function parseModelList(value: string | undefined, defaults: string[]): string[] {
  if (!value) return defaults;
  const parsed = value.split(',').map((model) => model.trim()).filter(Boolean);
  return parsed.length > 0 ? parsed : defaults;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const langsmithTracing =
    process.env.LANGSMITH_TRACING ??
    process.env.LANGCHAIN_TRACING_V2 ??
    'false';
  const langsmithApiKey =
    process.env.LANGSMITH_API_KEY ??
    process.env.LANGCHAIN_API_KEY ??
    '';
  const langsmithEndpoint =
    process.env.LANGSMITH_ENDPOINT ??
    process.env.LANGCHAIN_ENDPOINT;
  const langsmithProject =
    process.env.LANGSMITH_PROJECT ??
    process.env.LANGCHAIN_PROJECT ??
    'healix-agent';

  process.env.LANGCHAIN_TRACING_V2 = String(
    langsmithTracing.toLowerCase() === 'true'
  );
  process.env.LANGSMITH_TRACING = String(
    langsmithTracing.toLowerCase() === 'true'
  );
  if (langsmithApiKey) process.env.LANGCHAIN_API_KEY = langsmithApiKey;
  if (langsmithApiKey) process.env.LANGSMITH_API_KEY = langsmithApiKey;
  if (langsmithEndpoint) {
    process.env.LANGCHAIN_ENDPOINT = langsmithEndpoint;
    process.env.LANGSMITH_ENDPOINT = langsmithEndpoint;
  }
  process.env.LANGCHAIN_PROJECT = langsmithProject;
  process.env.LANGSMITH_PROJECT = langsmithProject;

  const parsed = ConfigSchema.parse({
    googleApiKey: process.env.GOOGLE_API_KEY ?? '',
    llmProvider: process.env.LLM_PROVIDER ?? 'gemini',
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434',
    ollamaModel: process.env.OLLAMA_MODEL ?? 'qwen3:4b',
    lmStudioBaseUrl: process.env.LM_STUDIO_BASE_URL ?? 'http://127.0.0.1:1234/v1',
    lmStudioModel: process.env.LM_STUDIO_MODEL ?? 'google/gemma-4-e4b',
    lmStudioMaxTokens: process.env.LM_STUDIO_MAX_TOKENS ?? 2048,
    geminiModel: process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
    reasonerModel: process.env.REASONER_MODEL ?? 'gemini-3.5-flash-lite',
    reasonerFallbackModels: parseModelList(
      process.env.REASONER_FALLBACK_MODELS,
      ['gemini-3.6-flash', 'gemini-helium']
    ),
    recoveryModel: process.env.RECOVERY_MODEL ?? 'gemini-3.5-flash-lite',
    recoveryFallbackModels: parseModelList(
      process.env.RECOVERY_FALLBACK_MODELS,
      ['gemini-3.6-flash', 'gemini-helium']
    ),
    verifierModel: process.env.VERIFIER_MODEL ?? 'gemini-3.6-flash',
    verifierFallbackModels: parseModelList(
      process.env.VERIFIER_FALLBACK_MODELS,
      ['gemini-3.5-flash-lite', 'gemini-helium']
    ),
    geminiTemperature: process.env.GEMINI_TEMPERATURE ?? 0.1,
    googleApiBaseUrl: process.env.GOOGLE_API_BASE_URL || undefined,
    llmTimeoutMs: process.env.LLM_TIMEOUT_MS ?? 30000,
    llmMaxRetries: process.env.LLM_MAX_RETRIES ?? 2,
    llmStructuredValidationRetries: process.env.LLM_STRUCTURED_VALIDATION_RETRIES ?? 2,

    langsmithTracing: langsmithTracing,
    langsmithProject: langsmithProject,
    langsmithEndpoint: langsmithEndpoint,
    langsmithApiKey: langsmithApiKey,
    langsmithAgentId: process.env.LANGSMITH_AGENT_ID,
    langsmithAgentEnvironment: process.env.LANGSMITH_AGENT_ENVIRONMENT,

    headless: process.env.HEADLESS !== 'false',
    viewportWidth: process.env.VIEWPORT_WIDTH ?? 1280,
    viewportHeight: process.env.VIEWPORT_HEIGHT ?? 720,
    actionTimeoutMs: process.env.ACTION_TIMEOUT_MS ?? 8000,
    navigationTimeoutMs: process.env.NAVIGATION_TIMEOUT_MS ?? 30000,

    maxSteps: process.env.MAX_STEPS ?? 30,
    graphRecursionLimit: process.env.GRAPH_RECURSION_LIMIT ?? 100,
    maxRetriesPerAction: process.env.MAX_RETRIES_PER_ACTION ?? 2,
    maxRecoveries: process.env.MAX_RECOVERIES ?? 5,
    maxVerifyRetries: process.env.MAX_VERIFY_RETRIES ?? 2,
    confidenceThreshold: process.env.CONFIDENCE_THRESHOLD ?? 0.55,

    hitlMode: process.env.HITL_MODE ?? 'on-low-confidence',
    outputDir: process.env.OUTPUT_DIR
      ? path.resolve(process.cwd(), process.env.OUTPUT_DIR)
      : path.resolve(process.cwd(), 'runs'),
    checkpointDir: process.env.CHECKPOINT_DIR
      ? path.resolve(process.cwd(), process.env.CHECKPOINT_DIR)
      : process.env.OUTPUT_DIR
        ? path.resolve(process.cwd(), process.env.OUTPUT_DIR)
        : path.resolve(process.cwd(), 'runs'),
    ...overrides,
  });

  return parsed;
}
