// Creates configured Gemini chat models for different agent roles.

import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatOllama } from '@langchain/ollama';
import { ChatOpenAI } from '@langchain/openai';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AppConfig } from '../config.js';
import { ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { BaseMessage } from '@langchain/core/messages';
import { RunnableLambda } from '@langchain/core/runnables';
import { LLMResult } from '@langchain/core/outputs';

export interface ConfiguredChatModel {
  name: string;
  model: BaseChatModel;
}

export interface LlmInvocationResult<T> {
  output: T;
  model: string;
  fallbackUsed: boolean;
  durationMs: number;
  retryCount: number;
  validationRetryCount: number;
  timeoutCount: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  prompt: string;
  response: string;
}

export function getProviderModelDisplay(config: AppConfig): string {
  if (config.llmProvider === 'lmstudio') {
    return `lmstudio=${config.lmStudioModel}`;
  }
  return config.llmProvider === 'ollama'
    ? `ollama=${config.ollamaModel}`
    : `reasoner=${config.reasonerModel} -> ${config.reasonerFallbackModels.join(' -> ')}; recovery=${config.recoveryModel} -> ${config.recoveryFallbackModels.join(' -> ')}; verifier=${config.verifierModel} -> ${config.verifierFallbackModels.join(' -> ')}`;
}

const MODEL_PRICING_USD_PER_MILLION: Record<string, { input: number; output: number }> = {
  'qwen3:4b': { input: 0, output: 0 },
  'qwen3-4b': { input: 0, output: 0 },
  'google/gemma-4-e4b': { input: 0, output: 0 },
  'gemini-3.5-flash-lite': { input: 0.30, output: 2.50 },
  'gemini-3.6-flash': { input: 0.75, output: 3.75 },
  'gemini-helium': { input: 1.50, output: 7.50 },
};

function estimateCostUsd(
  modelName: string,
  inputTokens: number,
  outputTokens: number
): number | null {
  const pricing = MODEL_PRICING_USD_PER_MILLION[modelName];
  if (!pricing) return null;
  return (
    (inputTokens / 1_000_000) * pricing.input +
    (outputTokens / 1_000_000) * pricing.output
  );
}

export function createChatModel(
  config: AppConfig,
  model = config.geminiModel
): BaseChatModel {
  if (config.llmProvider === 'lmstudio') {
    return new ChatOpenAI({
      configuration: {
        baseURL: config.lmStudioBaseUrl,
        apiKey: 'lm-studio',
      },
      model: config.lmStudioModel,
      temperature: config.geminiTemperature,
      maxTokens: config.lmStudioMaxTokens,
    });
  }

  if (config.llmProvider === 'ollama') {
    return new ChatOllama({
      baseUrl: config.ollamaBaseUrl,
      model: model === config.geminiModel && config.ollamaModel
        ? config.ollamaModel
        : model,
      temperature: config.geminiTemperature,
    });
  }

  if (!config.googleApiKey) {
    throw new Error(
      'GOOGLE_API_KEY is missing. Set it in .env or environment variables before running the agent.'
    );
  }

  return new ChatGoogleGenerativeAI({
    apiKey: config.googleApiKey,
    model,
    temperature: config.geminiTemperature,
    ...(config.googleApiBaseUrl ? { baseUrl: config.googleApiBaseUrl } : {}),
  });
}

export function createChatModelChain(
  config: AppConfig,
  primaryModel: string,
  fallbackModels: string[]
): ConfiguredChatModel[] {
  const modelNames = config.llmProvider === 'lmstudio'
    ? [config.lmStudioModel]
    : config.llmProvider === 'ollama'
      ? [config.ollamaModel]
      : [primaryModel, ...fallbackModels];
  return modelNames
    .filter((modelName, index, names) => names.indexOf(modelName) === index)
    .map((name) => ({
      name,
      model: createChatModel(config, name),
    }));
}

export async function invokeStructuredFallback<T>(
  models: ConfiguredChatModel[],
  schema: ZodTypeAny,
  messages: BaseMessage[],
  config?: Pick<AppConfig, 'llmTimeoutMs' | 'llmMaxRetries' | 'llmStructuredValidationRetries'>
): Promise<LlmInvocationResult<T>> {
  const timeoutMs = config?.llmTimeoutMs ?? 30000;
  const maxRetries = config?.llmMaxRetries ?? 2;
  const validationRetries = config?.llmStructuredValidationRetries ?? 2;
  const primaryName = models[0]?.name;
  const startedAt = Date.now();
  let retryCount = 0;
  let validationRetryCount = 0;
  let timeoutCount = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  const usageHandler = {
    handleLLMEnd(output: LLMResult) {
      for (const generationGroup of output.generations ?? []) {
        for (const generation of generationGroup) {
          const message = (generation as unknown as {
            message?: {
              usage_metadata?: {
                input_tokens?: number;
                output_tokens?: number;
                total_tokens?: number;
              };
            };
          }).message;
          const usage = message?.usage_metadata;
          if (!usage) continue;
          inputTokens += usage.input_tokens ?? 0;
          outputTokens += usage.output_tokens ?? 0;
          totalTokens += usage.total_tokens ??
            ((usage.input_tokens ?? 0) + (usage.output_tokens ?? 0));
        }
      }
    },
  };
  const prompt = messages.map((message) => {
    const content = typeof message.content === 'string'
      ? message.content
      : JSON.stringify(message.content);
    return `${message.constructor.name}: ${content}`;
  }).join('\n\n');

  const buildBranch = (configured: ConfiguredChatModel, branchIndex: number) => {
    const structuredModel = configured.model instanceof ChatOpenAI
      ? configured.model.withStructuredOutput(zodToJsonSchema(schema), {
          name: 'healix_output',
          method: 'jsonSchema',
          strict: false,
        })
      : configured.model.withStructuredOutput(schema);
    const instrumentedModel = structuredModel.withRetry({
      stopAfterAttempt: maxRetries + 1,
      onFailedAttempt: (error: unknown) => {
        retryCount++;
        if (/timeout|timed out|abort/i.test(error instanceof Error ? error.message : String(error))) {
          timeoutCount++;
        }
        console.warn(`LLM retry failed for ${configured.name}:`, error);
      },
    });

    const parser = RunnableLambda.from(async (rawOutput: unknown) => {
      const parsed = schema.safeParse(rawOutput);
      if (!parsed.success) throw parsed.error;
      return {
        output: parsed.data as T,
        model: configured.name,
        fallbackUsed: branchIndex > 0,
      };
    }).withRetry({
      stopAfterAttempt: validationRetries + 1,
      onFailedAttempt: (error: unknown) => {
        validationRetryCount++;
        console.warn(`Structured output validation retry failed for ${configured.name}:`, error);
      },
    });

    return instrumentedModel.pipe(parser);
  };

  if (models.length === 0) {
    throw new Error('At least one LLM model is required.');
  }

  const [primary, ...fallbacks] = models;
  const primaryChain = buildBranch(primary, 0);
  const fallbackChains = fallbacks.map((configured, index) =>
    buildBranch(configured, index + 1)
  );
  const chain = fallbackChains.length > 0
    ? primaryChain.withFallbacks(fallbackChains)
    : primaryChain;

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const envelope = await chain.invoke(messages, {
    signal: timeoutSignal,
    callbacks: [usageHandler],
  });
  const result = envelope as { output: T; model: string; fallbackUsed: boolean };
  if (envelope.model !== primaryName) {
    console.warn(`Model fallback used: ${primaryName} -> ${envelope.model}`);
  }
  return {
    ...result,
    durationMs: Date.now() - startedAt,
    retryCount,
    validationRetryCount,
    timeoutCount,
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd: estimateCostUsd(
      result.model,
      inputTokens,
      outputTokens
    ),
    prompt,
    response: JSON.stringify(result.output, null, 2),
  };
}
