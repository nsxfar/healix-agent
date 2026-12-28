// Runs the reasoned browser action and records execution outcome and screenshots.

import { ActionExecutor } from '../../browser/executor.js';
import { BrowserSession } from '../../browser/session.js';
import { AgentState } from '../state.js';

export function createActNode(session: BrowserSession, actionTimeoutMs: number) {
  const executor = new ActionExecutor(session, actionTimeoutMs);

  return async (state: AgentState): Promise<Partial<AgentState>> => {
    if (!state.currentDecision || !state.observation) {
      throw new Error('Act node requires currentDecision and observation.');
    }

    const decision = state.currentDecision;
    const plan = decision.actionPlan;
    const planOutcome = plan && plan.length >= 2
      ? await executor.executePlan(plan, state.observation, state.scenario.allowedOrigins)
      : null;
    const outcome = planOutcome
      ? {
          success: planOutcome.success,
          durationMs: planOutcome.durationMs,
          error: planOutcome.error,
          screenshotPath: session.toArtifactReference(
            planOutcome.outcomes.find((item) => item.screenshotPath)?.screenshotPath
          ),
        }
      : await executor.execute(
          decision,
          state.observation,
          state.scenario.allowedOrigins
        );
    const errors = session.drainErrors();
    const executedSteps = planOutcome?.outcomes.length ? planOutcome.outcomes.length : 1;
    const nextStepNumber = state.stepCount + executedSteps;

    const planSteps = planOutcome?.outcomes.length
      ? planOutcome.outcomes.map((item, index) => {
          const planned = plan?.[index];
          return {
            stepNumber: state.stepCount + index + 1,
            timestamp: new Date().toISOString(),
            phase: 'act' as const,
            url: state.observation?.url ?? '',
            pageTitle: state.observation?.title ?? '',
            action: planned?.action ?? 'fill',
            targetRef: planned?.targetRef,
            value: planned?.value,
            confidence: 1,
            reasoning: 'Sequential same-page action from actionPlan.',
            success: item.success,
            error: item.error,
            durationMs: item.durationMs,
            screenshotPath: session.toArtifactReference(item.screenshotPath),
            consoleErrors: errors.consoleErrors,
            networkErrors: errors.networkErrors,
          };
        })
      : [{
          stepNumber: state.stepCount + 1,
          timestamp: new Date().toISOString(),
          phase: 'act' as const,
          url: state.observation.url,
          pageTitle: state.observation.title,
          action: decision.actionPlan ? 'action_plan' : decision.action,
          targetRef: decision.targetRef,
          value: decision.value,
          confidence: decision.confidence,
          reasoning: decision.reasoning,
          success: outcome.success,
          error: outcome.error,
          durationMs: outcome.durationMs,
          screenshotPath: session.toArtifactReference(outcome.screenshotPath),
          consoleErrors: errors.consoleErrors,
          networkErrors: errors.networkErrors,
        }];

    return {
      stepCount: nextStepNumber,
      lastOutcome: outcome,
      retryCount: outcome.success ? 0 : state.retryCount + 1,
      consoleErrors: errors.consoleErrors,
      networkErrors: errors.networkErrors,
      steps: planSteps,
    };
  };
}
