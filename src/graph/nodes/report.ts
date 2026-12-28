// Stops browser resources, writes reports, and produces the terminal run status.

import path from 'path';
import { AppConfig } from '../../config.js';
import { BrowserSession } from '../../browser/session.js';
import { RunArtifacts, RunMetrics, RunReport } from '../../schemas/report.js';
import { writeRunReports } from '../../reporting/html-report.js';
import { AgentState } from '../state.js';
import { getProviderModelDisplay } from '../../llm/factory.js';

export function createReportNode(session: BrowserSession, config: AppConfig) {
  return async (state: AgentState): Promise<Partial<AgentState>> => {
    const finishedAt = new Date().toISOString();
    const durationMs = Math.max(
      0,
      new Date(finishedAt).getTime() - new Date(state.startedAt).getTime()
    );

    const { traceZipPath, videoPath } = await session.stop();
    const runDirReference = path.relative(process.cwd(), session.runDir).replace(/\\/g, '/') || '.';

    const artifacts: RunArtifacts = {
      runDir: runDirReference,
      traceZipPath: session.toArtifactReference(traceZipPath) ?? 'trace.zip',
      videoPath: session.toArtifactReference(videoPath),
      reportJsonPath: path.join(runDirReference, 'report.json').replace(/\\/g, '/'),
      reportHtmlPath: path.join(runDirReference, 'report.html').replace(/\\/g, '/'),
    };

    const status = state.aborted
      ? 'interrupted'
      : state.verification?.overallStatus ?? state.finalStatus;

    const summary =
      state.summary ||
      state.verification?.summary ||
      (status === 'pass' ? 'All success criteria verified.' : 'Test did not pass.');

    const browserActions = state.steps.filter((step) =>
      step.phase === 'act'
    );
    const consoleErrorCount = state.consoleErrors.length +
      state.steps.reduce((count, step) => count + (step.consoleErrors?.length ?? 0), 0);
    const networkErrorCount = state.networkErrors.length +
      state.steps.reduce((count, step) => count + (step.networkErrors?.length ?? 0), 0);
    const metrics: RunMetrics = {
      browserActionCount: browserActions.length,
      browserActionSuccessCount: browserActions.filter((step) => step.success).length,
      browserActionFailureCount: browserActions.filter((step) => !step.success).length,
      llmCallCount: state.llmCalls.length,
      llmRetryCount: state.llmCalls.reduce((count, call) => count + call.retryCount, 0),
      llmFallbackCount: state.llmCalls.filter((call) => call.fallbackUsed).length,
      llmValidationRetryCount: state.llmCalls.reduce((count, call) => count + call.validationRetryCount, 0),
      llmTimeoutCount: state.llmCalls.reduce((count, call) => count + call.timeoutCount, 0),
      llmDurationMs: state.llmCalls.reduce((count, call) => count + call.durationMs, 0),
      llmInputTokens: state.llmCalls.reduce((count, call) => count + call.inputTokens, 0),
      llmOutputTokens: state.llmCalls.reduce((count, call) => count + call.outputTokens, 0),
      llmTotalTokens: state.llmCalls.reduce((count, call) => count + call.totalTokens, 0),
      llmEstimatedCostUsd: state.llmCalls.every((call) => call.estimatedCostUsd !== null)
        ? state.llmCalls.reduce((sum, call) => sum + (call.estimatedCostUsd ?? 0), 0)
        : null,
      recoveryCount: state.recoveryCount,
      verificationCount: state.verifyCount,
      hitlCount: state.steps.filter((step) => step.phase === 'hitl').length,
      consoleErrorCount,
      networkErrorCount,
    };
    const failureClass =
      status === 'pass'
        ? undefined
        : state.blockedReason === 'ACCOUNT_LOCKED'
          ? 'authentication'
          : state.aborted
          ? 'infrastructure'
          : state.stepCount >= config.maxSteps
            ? 'budget'
            : state.recoveryCount > 0
              ? 'browser'
              : state.verification?.overallStatus === 'fail'
                ? 'scenario'
                : status === 'error'
                  ? 'infrastructure'
                  : 'agent';

    const report: RunReport = {
      runId: state.runId,
      scenarioId: state.scenario.id,
      scenarioName: state.scenario.name,
      goal: state.scenario.goal,
      startUrl: state.scenario.startUrl,
      status,
      startedAt: state.startedAt,
      finishedAt,
      durationMs,
      model: getProviderModelDisplay(config),
      langsmithProject: config.langsmithProject,
      summary,
      criteriaVerdicts: state.verification?.criteriaVerdicts ?? [],
      steps: state.steps,
      llmCalls: state.llmCalls,
      metrics,
      failureClass,
      artifacts,
    };

    writeRunReports(report);

    return {
      finalStatus: status,
      summary,
      artifacts,
    };
  };
}
