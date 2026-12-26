// Selects the next browser action or control signal from the current observation.

import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { AppConfig } from '../../config.js';
import { AgentDecision, AgentDecisionSchema } from '../../schemas/actions.js';
import { buildReasonPrompt, REASONER_SYSTEM_PROMPT } from '../../llm/prompts.js';
import { ConfiguredChatModel, invokeStructuredFallback } from '../../llm/factory.js';
import { AgentState } from '../state.js';
import { LlmCallRecord } from '../../schemas/report.js';

function isRepeatingLoop(state: AgentState, candidate: AgentDecision): boolean {
  const recent = state.steps.filter((s) => s.phase === 'act').slice(-3);
  if (recent.length < 3) return false;
  return recent.every(
    (s) =>
      s.action === candidate.action &&
      (s.targetRef ?? '') === (candidate.targetRef ?? '') &&
      (s.value ?? '') === (candidate.value ?? '')
  );
}

export function createReasonNode(models: ConfiguredChatModel[], config: AppConfig) {
  return async (state: AgentState): Promise<Partial<AgentState>> => {
    if (!state.observation) {
      throw new Error('Reason node invoked without an active observation.');
    }

    // Budget guardrail: force verification when maxSteps reached
    if (state.stepCount >= config.maxSteps) {
      return {
        currentDecision: {
          action: 'finish_check',
          confidence: 1,
          reasoning: `Reached maxSteps (${config.maxSteps}); triggering final verification.`,
        },
        needsHitl: false,
      };
    }

    const prompt = buildReasonPrompt({
      scenario: state.scenario,
      observation: state.observation,
      history: state.steps,
      humanGuidance: state.humanGuidance,
    });

    const llmResult = await invokeStructuredFallback<AgentDecision>(
      models,
      AgentDecisionSchema,
      [
      new SystemMessage(REASONER_SYSTEM_PROMPT),
      new HumanMessage(prompt),
      ],
      config
    );
    const decision = llmResult.output;
    const llmCall: LlmCallRecord = {
      node: 'reason',
      timestamp: new Date().toISOString(),
      durationMs: llmResult.durationMs,
      primaryModel: models[0]?.name ?? 'unknown',
      usedModel: llmResult.model,
      fallbackUsed: llmResult.fallbackUsed,
      retryCount: llmResult.retryCount,
      validationRetryCount: llmResult.validationRetryCount,
      timeoutCount: llmResult.timeoutCount,
      inputTokens: llmResult.inputTokens,
      outputTokens: llmResult.outputTokens,
      totalTokens: llmResult.totalTokens,
      estimatedCostUsd: llmResult.estimatedCostUsd,
      success: true,
      prompt: llmResult.prompt,
      response: llmResult.response,
    };

    // Loop detection guardrail
    if (isRepeatingLoop(state, decision)) {
      return {
        currentDecision: {
          action: config.hitlMode === 'never' ? 'finish_check' : 'human_help',
          confidence: 0.2,
          reasoning: `Detected repeated action loop (${decision.action} on ${decision.targetRef ?? decision.value ?? 'unknown'}).`,
        },
        needsHitl: config.hitlMode !== 'never',
        humanGuidance: undefined,
        llmCalls: [llmCall],
        steps: [{
          stepNumber: state.stepCount,
          timestamp: llmCall.timestamp,
          phase: 'reason',
          url: state.observation.url,
          pageTitle: state.observation.title,
          action: 'human_help',
          confidence: 0.2,
          reasoning: `Detected repeated action loop (${decision.action} on ${decision.targetRef ?? decision.value ?? 'unknown'}).`,
          success: true,
          durationMs: llmResult.durationMs,
        }],
      };
    }

    const lowConfidence =
      decision.action !== 'finish_check' && decision.confidence < config.confidenceThreshold;

    const loginBlocked =
      state.networkErrors.some((error) => /423 .*\/users\/login/i.test(error)) ||
      state.observation.alerts.some((alert) => /locked|too many failed attempts/i.test(alert)) ||
      state.observation.ariaSnapshot.match(/locked|too many failed attempts/i);

    if (loginBlocked) {
      return {
        currentDecision: {
          action: 'finish_check',
          confidence: 1,
          reasoning: 'Login is blocked by HTTP 423 or an account-lock message.',
        },
        needsHitl: false,
        blockedReason: 'ACCOUNT_LOCKED',
        humanGuidance: undefined,
        llmCalls: [llmCall],
        steps: [{
          stepNumber: state.stepCount,
          timestamp: llmCall.timestamp,
          phase: 'reason',
          url: state.observation.url,
          pageTitle: state.observation.title,
          action: 'finish_check',
          confidence: 1,
          reasoning: 'Login blocked: HTTP 423 or account lock detected.',
          success: false,
          durationMs: llmResult.durationMs,
        }],
      };
    }

    const shouldHitl =
      config.hitlMode === 'always' ||
      (config.hitlMode === 'on-low-confidence' &&
        (decision.action === 'human_help' || lowConfidence));

    return {
      currentDecision: decision,
      needsHitl: shouldHitl,
      humanGuidance: undefined,
      llmCalls: [llmCall],
      steps: [{
        stepNumber: state.stepCount,
        timestamp: llmCall.timestamp,
        phase: 'reason',
        url: state.observation.url,
        pageTitle: state.observation.title,
        action: decision.action,
        targetRef: decision.targetRef,
        value: decision.value,
        confidence: decision.confidence,
        reasoning: decision.reasoning,
        success: true,
        durationMs: llmResult.durationMs,
      }],
    };
  };
}
