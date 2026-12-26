// Report and step-artifact types shared by the graph and reporting layer.

import { CriterionVerdict } from './actions.js';

export interface StepRecord {
  stepNumber: number;
  timestamp: string;
  phase: 'observe' | 'reason' | 'act' | 'recover' | 'verify' | 'hitl';
  url: string;
  pageTitle: string;
  action?: string;
  targetRef?: string;
  value?: string;
  confidence?: number;
  reasoning?: string;
  success: boolean;
  error?: string;
  durationMs: number;
  screenshotPath?: string;
  consoleErrors?: string[];
  networkErrors?: string[];
}

export interface LlmCallRecord {
  node: 'reason' | 'recover' | 'verify';
  timestamp: string;
  durationMs: number;
  primaryModel: string;
  usedModel: string;
  fallbackUsed: boolean;
  retryCount: number;
  validationRetryCount: number;
  timeoutCount: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  success: boolean;
  prompt: string;
  response?: string;
  error?: string;
}

export interface RunMetrics {
  browserActionCount: number;
  browserActionSuccessCount: number;
  browserActionFailureCount: number;
  llmCallCount: number;
  llmRetryCount: number;
  llmFallbackCount: number;
  llmValidationRetryCount: number;
  llmTimeoutCount: number;
  llmDurationMs: number;
  llmInputTokens: number;
  llmOutputTokens: number;
  llmTotalTokens: number;
  llmEstimatedCostUsd: number | null;
  recoveryCount: number;
  verificationCount: number;
  hitlCount: number;
  consoleErrorCount: number;
  networkErrorCount: number;
}

export interface RunArtifacts {
  runDir: string;
  traceZipPath: string;
  videoPath?: string;
  reportJsonPath: string;
  reportHtmlPath: string;
}

export interface RunReport {
  runId: string;
  scenarioId: string;
  scenarioName: string;
  goal: string;
  startUrl: string;
  status: 'pass' | 'fail' | 'interrupted' | 'error';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  model: string;
  langsmithProject: string;
  langsmithRunUrl?: string;
  summary: string;
  errorCode?: 'MODEL_QUOTA_EXCEEDED' | 'MODEL_AUTH_ERROR' | 'BROWSER_ERROR' | 'CONFIG_ERROR' | 'UNEXPECTED_ERROR';
  retryable?: boolean;
  failureClass?: 'scenario' | 'authentication' | 'browser' | 'agent' | 'budget' | 'verification' | 'infrastructure';
  criteriaVerdicts: CriterionVerdict[];
  steps: StepRecord[];
  llmCalls: LlmCallRecord[];
  metrics: RunMetrics;
  artifacts: RunArtifacts;
}
