// Shared run state and reducers used by all LangGraph nodes.

import { Annotation } from '@langchain/langgraph';
import { TestScenario } from '../schemas/scenario.js';
import { AgentDecision, VerificationResult } from '../schemas/actions.js';
import { LlmCallRecord, RunArtifacts, StepRecord } from '../schemas/report.js';
import { PageObservation } from '../browser/observer.js';
import { ExecutionOutcome } from '../browser/executor.js';

export const AgentStateAnnotation = Annotation.Root({
  runId: Annotation<string>(),
  startedAt: Annotation<string>(),
  scenario: Annotation<TestScenario>(),

  observation: Annotation<PageObservation | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  currentDecision: Annotation<AgentDecision | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  lastOutcome: Annotation<ExecutionOutcome | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),

  steps: Annotation<StepRecord[]>({
    reducer: (prev, next) => prev.concat(next),
    default: () => [],
  }),
  llmCalls: Annotation<LlmCallRecord[]>({
    reducer: (prev, next) => prev.concat(next),
    default: () => [],
  }),
  consoleErrors: Annotation<string[]>({
    reducer: (prev, next) => prev.concat(next),
    default: () => [],
  }),
  networkErrors: Annotation<string[]>({
    reducer: (prev, next) => prev.concat(next),
    default: () => [],
  }),

  stepCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  retryCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  recoveryCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  verifyCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),

  humanGuidance: Annotation<string | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
  needsHitl: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false,
  }),
  aborted: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false,
  }),

  verification: Annotation<VerificationResult | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  blockedReason: Annotation<string | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined,
  }),
  finalStatus: Annotation<'pass' | 'fail' | 'interrupted' | 'error'>({
    reducer: (_prev, next) => next,
    default: () => 'fail',
  }),
  summary: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  artifacts: Annotation<RunArtifacts | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
});

export type AgentState = typeof AgentStateAnnotation.State;
