// Diagnoses failed actions and proposes a bounded recovery strategy.

import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { AppConfig } from '../../config.js';
import { BrowserSession } from '../../browser/session.js';
import { SnapshotObserver } from '../../browser/observer.js';
import { RecoveryDecision, RecoveryDecisionSchema } from '../../schemas/actions.js';
import { buildRecoveryPrompt, RECOVERER_SYSTEM_PROMPT } from '../../llm/prompts.js';
import { ConfiguredChatModel, invokeStructuredFallback } from '../../llm/factory.js';
import { AgentState } from '../state.js';
import { LlmCallRecord } from '../../schemas/report.js';

export function createRecoverNode(models: ConfiguredChatModel[], session: BrowserSession, config: AppConfig) {
  return async (state: AgentState): Promise<Partial<AgentState>> => {
    const start = Date.now();
    const page = session.getPage();
    const observer = new SnapshotObserver(page);
    const freshObservation = await observer.observe();

    const failedDecision = state.currentDecision;
    const errorMsg = state.lastOutcome?.error ?? 'Unknown execution error';

    const prompt = buildRecoveryPrompt({
      scenario: state.scenario,
      failedAction: failedDecision?.action ?? 'unknown',
      failedTargetRef: failedDecision?.targetRef,
      error: errorMsg,
      observation: freshObservation,
    });

    const llmResult = await invokeStructuredFallback<RecoveryDecision>(
      models,
      RecoveryDecisionSchema,
      [
      new SystemMessage(RECOVERER_SYSTEM_PROMPT),
      new HumanMessage(prompt),
      ],
      config
    );
    const recovery = llmResult.output;
    const llmCall: LlmCallRecord = {
      node: 'recover',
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

    const nextRecoveryCount = state.recoveryCount + 1;
    const hitlRequested =
      recovery.strategy === 'human_help' && config.hitlMode !== 'never';

    const nextDecision =
      recovery.strategy === 'abort_step'
        ? {
            action: 'finish_check' as const,
            confidence: recovery.confidence,
            reasoning: `Recovery aborted step: ${recovery.rootCause}`,
          }
        : recovery.strategy === 'close_overlay_or_wait'
          ? {
              action: 'wait' as const,
              value: '1000',
              confidence: recovery.confidence,
              reasoning: recovery.reasoning,
            }
          : {
              action: recovery.newAction ?? (
                failedDecision?.action === 'click' ||
                failedDecision?.action === 'fill' ||
                failedDecision?.action === 'select' ||
                failedDecision?.action === 'check' ||
                failedDecision?.action === 'uncheck' ||
                failedDecision?.action === 'hover' ||
                failedDecision?.action === 'press' ||
                failedDecision?.action === 'scroll'
                  ? failedDecision.action
                  : 'click'
              ),
              targetRef: recovery.newTargetRef ?? failedDecision?.targetRef,
              value: recovery.value ?? failedDecision?.value,
              confidence: recovery.confidence,
              reasoning: `Recovery: ${recovery.reasoning}`,
            };

    return {
      observation: freshObservation,
      recoveryCount: nextRecoveryCount,
      currentDecision: nextDecision,
      needsHitl: hitlRequested,
      llmCalls: [llmCall],
      steps: [
        {
          stepNumber: state.stepCount,
          timestamp: new Date().toISOString(),
          phase: 'recover',
          url: freshObservation.url,
          pageTitle: freshObservation.title,
          action: recovery.strategy,
          targetRef: recovery.newTargetRef,
          confidence: recovery.confidence,
          reasoning: `${recovery.rootCause} -> ${recovery.reasoning}`,
          success: recovery.strategy !== 'abort_step',
          durationMs: Date.now() - start,
        },
      ],
    };
  };
}
