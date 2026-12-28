// Independently judges the scenario against evidence and execution history.

import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { BrowserSession } from '../../browser/session.js';
import { SnapshotObserver } from '../../browser/observer.js';
import { VerificationResult, VerificationResultSchema } from '../../schemas/actions.js';
import { buildVerifyPrompt, VERIFIER_SYSTEM_PROMPT } from '../../llm/prompts.js';
import { ConfiguredChatModel, invokeStructuredFallback } from '../../llm/factory.js';
import { AgentState } from '../state.js';
import { AppConfig } from '../../config.js';
import { LlmCallRecord } from '../../schemas/report.js';

export function createVerifyNode(
  models: ConfiguredChatModel[],
  session: BrowserSession,
  config: AppConfig
) {
  return async (state: AgentState): Promise<Partial<AgentState>> => {
    const start = Date.now();
    const page = session.getPage();
    const observer = new SnapshotObserver(page);
    const freshObservation = await observer.observe();
    const errors = session.drainErrors();

    const allConsoleErrors = [...state.consoleErrors, ...errors.consoleErrors];
    const allNetworkErrors = [...state.networkErrors, ...errors.networkErrors];

    const prompt = buildVerifyPrompt({
      scenario: state.scenario,
      observation: freshObservation,
      history: state.steps,
      consoleErrors: allConsoleErrors,
      networkErrors: allNetworkErrors,
    });

    const llmResult = await invokeStructuredFallback<VerificationResult>(
      models,
      VerificationResultSchema,
      [
      new SystemMessage(VERIFIER_SYSTEM_PROMPT),
      new HumanMessage(prompt),
      ],
      config
    );
    const verification = llmResult.output;
    const llmCall: LlmCallRecord = {
      node: 'verify',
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

    const screenshotPath = await session
      .captureScreenshot(`verify-${verification.overallStatus}`)
      .catch(() => undefined);

    return {
      observation: freshObservation,
      consoleErrors: errors.consoleErrors,
      networkErrors: errors.networkErrors,
      verification,
      verifyCount: state.verifyCount + 1,
      finalStatus: verification.overallStatus,
      summary: verification.summary,
      llmCalls: [llmCall],
      steps: [
        {
          stepNumber: state.stepCount,
          timestamp: new Date().toISOString(),
          phase: 'verify',
          url: freshObservation.url,
          pageTitle: freshObservation.title,
          action: 'verify',
          confidence: verification.confidence,
          reasoning: verification.summary,
          success: verification.overallStatus === 'pass',
          durationMs: Date.now() - start,
          screenshotPath: session.toArtifactReference(screenshotPath),
        },
      ],
    };
  };
}
