// System prompts and prompt builders for reason, recovery, and verification roles.

import { TestScenario } from '../schemas/scenario.js';
import { PageObservation, formatObservationForPrompt } from '../browser/observer.js';
import { StepRecord } from '../schemas/report.js';

function redactSensitiveValues(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSensitiveValues);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, child]) => [
      key,
      /(password|passwd|secret|token|api[-_]?key|cookie|authorization|credential)/i.test(key)
        ? '[REDACTED]'
        : redactSensitiveValues(child),
    ])
  );
}

export const REASONER_SYSTEM_PROMPT = `You are Healix Reasoner, an autonomous QA testing agent controlling a real web browser via Playwright.

Rules:
1. Prefer referencing elements using "targetRef" (e.g., "e1", "e12") from the Interactive Elements list.
2. Only provide "fallbackLocator" if no matching targetRef exists or as a secondary CSS/Playwright locator.
3. Never repeat the exact same failed action blindly. If an action failed, adapt your approach.
4. When you believe all success criteria have been satisfied—or that the test has definitively failed (e.g. expected validation error appeared or blocked)—choose action: "finish_check" so the independent Verifier can judge.
5. Choose action: "human_help" ONLY if you are genuinely blocked or ambiguous (confidence < threshold).
6. Keep reasoning concise and factual, grounded strictly in the observed page state.
7. For multiple safe actions on the same page (for example filling adjacent form fields), set "actionPlan" with 2-8 ordered actions.
8. Do not batch navigation, submit, checkout, modal-opening, or other state-changing navigation actions with later actions. Stop before page-changing actions.
9. Return exactly one complete JSON object matching the provided schema.
10. Omit optional fields instead of emitting partial values. Do not include "actionPlan" unless it contains 2-8 complete ordered actions.
11. If all success criteria are satisfied, use "finish_check" and omit browser target and actionPlan fields.`;

export function buildReasonPrompt(params: {
  scenario: TestScenario;
  observation: PageObservation;
  history: StepRecord[];
  humanGuidance?: string;
}): string {
  const historyLines =
    params.history.length === 0
      ? 'None yet (first step).'
      : params.history
          .slice(-5)
          .map(
            (s) =>
              `#${s.stepNumber} [${s.phase}] ${s.action ?? '-'} target=${s.targetRef ?? '-'} val=${s.value ?? '-'} -> ${s.success ? 'OK' : `FAIL: ${s.error}`}`
          )
          .join('\n');

  const redactedTestData = params.scenario.testData
    ? redactSensitiveValues(params.scenario.testData)
    : undefined;
  const testDataBlock = redactedTestData
    ? `\nTest Data:\n${JSON.stringify(redactedTestData, null, 2)}`
    : '';

  const guidanceBlock = params.humanGuidance
    ? `\nHuman Guidance Provided:\n${params.humanGuidance}\nFollow this guidance carefully.`
    : '';

  return `Scenario: ${params.scenario.name}
Goal: ${params.scenario.goal}

Success Criteria:
${params.scenario.successCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}${testDataBlock}${guidanceBlock}

Recent Execution History:
${historyLines}

Current Page Observation:
${formatObservationForPrompt(params.observation)}

Decide the single best next action.`;
}

export const RECOVERER_SYSTEM_PROMPT = `You are Healix Recovery Specialist. A browser action just failed.
Analyze the error message and the fresh page observation to decide how to recover:
- "retry_with_new_target": choose a different/updated targetRef from the fresh observation.
- "close_overlay_or_wait": if a modal/overlay/loading indicator blocks interaction.
- "abort_step": if this step is fundamentally impossible or unrecoverable.
- "human_help": if human intervention is required.`;

export function buildRecoveryPrompt(params: {
  scenario: TestScenario;
  failedAction: string;
  failedTargetRef?: string;
  error: string;
  observation: PageObservation;
}): string {
  return `Goal: ${params.scenario.goal}

Failed Action: ${params.failedAction}
Failed targetRef: ${params.failedTargetRef ?? 'none'}
Error: ${params.error}

Fresh Page Observation:
${formatObservationForPrompt(params.observation)}

Diagnose the root cause and propose the best recovery strategy.`;
}

export const VERIFIER_SYSTEM_PROMPT = `You are Healix Verifier, an independent QA Judge.
Your job is to objectively evaluate whether the test scenario PASSED or FAILED based ONLY on observed evidence, execution history, console/network errors, and current page state.
Do NOT assume a criterion passed unless there is concrete evidence in the page state or history.
Evaluate EVERY success criterion individually with status: "pass", "fail", or "unknown", plus concrete evidence.`;

export function buildVerifyPrompt(params: {
  scenario: TestScenario;
  observation: PageObservation;
  history: StepRecord[];
  consoleErrors: string[];
  networkErrors: string[];
}): string {
  const historyLines = params.history
    .slice(-8)
    .map(
      (s) =>
        `#${s.stepNumber} [${s.phase}] ${s.action ?? '-'} (${s.url}) -> ${s.success ? 'OK' : `FAIL: ${s.error}`}${s.reasoning ? ` | ${s.reasoning}` : ''}`
    )
    .join('\n');

  return `Scenario: ${params.scenario.name}
Goal: ${params.scenario.goal}

Success Criteria to Verify:
${params.scenario.successCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}

Full Execution History:
${historyLines || 'No actions executed.'}

Console Errors Observed:
${params.consoleErrors.length > 0 ? params.consoleErrors.join('\n') : 'None'}

Network Errors Observed (>=400 / failed):
${params.networkErrors.length > 0 ? params.networkErrors.join('\n') : 'None'}

Final Page Observation:
${formatObservationForPrompt(params.observation)}

Provide your final verdict.`;
}
