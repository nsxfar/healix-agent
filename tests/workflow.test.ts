import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentDecisionSchema,
  RecoveryDecisionSchema,
  VerificationResultSchema,
} from '../src/schemas/actions.js';
import { TestScenarioSchema } from '../src/schemas/scenario.js';
import { loadConfig } from '../src/config.js';
import { routeAfterHitl } from '../src/graph/workflow.js';
import { BrowserSession } from '../src/browser/session.js';
import path from 'node:path';

test('TestScenarioSchema validates valid scenario', () => {
  const parsed = TestScenarioSchema.parse({
    id: 'uc-1',
    name: 'Smoke',
    startUrl: 'https://example.com',
    goal: 'Check heading',
    successCriteria: ['Heading visible'],
  });
  assert.equal(parsed.id, 'uc-1');
  assert.equal(parsed.description, '');
});

test('AgentDecisionSchema validates structured action output', () => {
  const decision = AgentDecisionSchema.parse({
    action: 'click',
    targetRef: 'e3',
    confidence: 0.92,
    reasoning: 'Click More information link',
  });
  assert.equal(decision.action, 'click');
  assert.equal(decision.targetRef, 'e3');
});

test('AgentDecisionSchema validates same-page action plans', () => {
  const decision = AgentDecisionSchema.parse({
    action: 'fill',
    targetRef: 'e3',
    actionPlan: [
      { action: 'fill', targetRef: 'e3', value: 'Healix' },
      { action: 'fill', targetRef: 'e4', value: 'QA' },
      { action: 'fill', targetRef: 'e5', value: '34100' },
    ],
    confidence: 1,
    reasoning: 'Fill the adjacent checkout fields sequentially.',
  });
  assert.equal(decision.actionPlan?.length, 3);
});

test('RecoveryDecisionSchema validates recovery strategies', () => {
  const recovery = RecoveryDecisionSchema.parse({
    strategy: 'retry_with_new_target',
    newTargetRef: 'e4',
    rootCause: 'Element re-rendered',
    reasoning: 'Use fresh ref e4',
    confidence: 0.8,
  });
  assert.equal(recovery.strategy, 'retry_with_new_target');
});

test('VerificationResultSchema enforces pass/fail and criteria verdicts', () => {
  const result = VerificationResultSchema.parse({
    overallStatus: 'pass',
    confidence: 0.95,
    summary: 'All criteria met',
    criteriaVerdicts: [
      {
        criterion: 'Heading visible',
        status: 'pass',
        evidence: ['h1: Example Domain'],
        reasoning: 'Observed on page',
      },
    ],
  });
  assert.equal(result.overallStatus, 'pass');
  assert.equal(result.criteriaVerdicts.length, 1);
});

test('loadConfig applies defaults cleanly', () => {
  const cfg = loadConfig({
    geminiModel: 'gemini-2.5-flash',
    graphRecursionLimit: 100,
    llmTimeoutMs: 30000,
  });
  assert.equal(cfg.geminiModel, 'gemini-2.5-flash');
  assert.equal(cfg.maxSteps, 30);
  assert.equal(cfg.graphRecursionLimit, 100);
  assert.equal(cfg.llmTimeoutMs, 30000);
  assert.equal(cfg.llmMaxRetries, 2);
  assert.equal(cfg.llmStructuredValidationRetries, 2);
});

test('loadConfig uses node-specific Gemini model defaults', () => {
  const cfg = loadConfig();
  assert.equal(cfg.reasonerModel, 'gemini-3.5-flash-lite');
  assert.equal(cfg.recoveryModel, 'gemini-3.5-flash-lite');
  assert.equal(cfg.verifierModel, 'gemini-3.6-flash');
  assert.deepEqual(cfg.reasonerFallbackModels, ['gemini-3.6-flash', 'gemini-helium']);
  assert.deepEqual(cfg.recoveryFallbackModels, ['gemini-3.6-flash', 'gemini-helium']);
  assert.deepEqual(cfg.verifierFallbackModels, ['gemini-3.5-flash-lite', 'gemini-helium']);
});

test('loadConfig supports local Ollama provider', () => {
  const cfg = loadConfig({
    llmProvider: 'ollama',
    ollamaBaseUrl: 'http://127.0.0.1:11434',
    ollamaModel: 'qwen3:4b',
  });
  assert.equal(cfg.llmProvider, 'ollama');
  assert.equal(cfg.ollamaBaseUrl, 'http://127.0.0.1:11434');
  assert.equal(cfg.ollamaModel, 'qwen3:4b');
});

test('loadConfig supports local LM Studio provider', () => {
  const cfg = loadConfig({
    llmProvider: 'lmstudio',
    lmStudioBaseUrl: 'http://127.0.0.1:1234/v1',
    lmStudioModel: 'google/gemma-4-e4b',
    lmStudioMaxTokens: 2048,
  });
  assert.equal(cfg.llmProvider, 'lmstudio');
  assert.equal(cfg.lmStudioBaseUrl, 'http://127.0.0.1:1234/v1');
  assert.equal(cfg.lmStudioModel, 'google/gemma-4-e4b');
  assert.equal(cfg.lmStudioMaxTokens, 2048);
});

test('BrowserSession exposes privacy-safe artifact references', () => {
  const cfg = loadConfig({ outputDir: path.join('C:', 'private', 'runs') });
  const session = new BrowserSession(cfg, 'test-run');
  const screenshotPath = path.join(session.screenshotsDir, 'step-click.png');

  assert.equal(
    session.toArtifactReference(screenshotPath),
    'screenshots/step-click.png'
  );
});

test('loadConfig prefers modern LangSmith variables', () => {
  const previous = {
    LANGSMITH_TRACING: process.env.LANGSMITH_TRACING,
    LANGSMITH_API_KEY: process.env.LANGSMITH_API_KEY,
    LANGSMITH_ENDPOINT: process.env.LANGSMITH_ENDPOINT,
    LANGSMITH_PROJECT: process.env.LANGSMITH_PROJECT,
    LANGSMITH_AGENT_ID: process.env.LANGSMITH_AGENT_ID,
    LANGSMITH_AGENT_ENVIRONMENT: process.env.LANGSMITH_AGENT_ENVIRONMENT,
  };

  process.env.LANGSMITH_TRACING = 'true';
  process.env.LANGSMITH_API_KEY = 'test-langsmith-key';
  process.env.LANGSMITH_ENDPOINT = 'https://aws.api.smith.langchain.com';
  process.env.LANGSMITH_PROJECT = 'test-project';
  process.env.LANGSMITH_AGENT_ID = 'test-agent';
  process.env.LANGSMITH_AGENT_ENVIRONMENT = 'local';

  try {
    const cfg = loadConfig();
    assert.equal(cfg.langsmithTracing, true);
    assert.equal(cfg.langsmithApiKey, 'test-langsmith-key');
    assert.equal(cfg.langsmithEndpoint, 'https://aws.api.smith.langchain.com');
    assert.equal(cfg.langsmithProject, 'test-project');
    assert.equal(cfg.langsmithAgentId, 'test-agent');
    assert.equal(cfg.langsmithAgentEnvironment, 'local');
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('VerificationResultSchema rejects pass with failed criterion', () => {
  assert.throws(() => VerificationResultSchema.parse({
    overallStatus: 'pass',
    confidence: 0.9,
    summary: 'Contradictory verdict',
    criteriaVerdicts: [{
      criterion: 'Heading visible',
      status: 'fail',
      evidence: [],
      reasoning: 'Heading is missing',
    }],
  }));
});

test('VerificationResultSchema requires missing criteria on fail', () => {
  assert.throws(() => VerificationResultSchema.parse({
    overallStatus: 'fail',
    confidence: 0.9,
    summary: 'Failed',
    criteriaVerdicts: [],
  }));
});

test('Scenario accepts origin allowlist', () => {
  const parsed = TestScenarioSchema.parse({
    id: 'uc-safe',
    name: 'Safe navigation',
    startUrl: 'https://example.com',
    allowedOrigins: ['https://example.com'],
    goal: 'Verify page',
    successCriteria: ['Page loads'],
  });
  assert.deepEqual(parsed.allowedOrigins, ['https://example.com']);
});

test('HITL routes human_help approval back to reason', () => {
  const route = routeAfterHitl({
    aborted: false,
    humanGuidance: undefined,
    currentDecision: {
      action: 'human_help',
      confidence: 1,
      reasoning: 'Human guidance requested.',
    },
  } as any);
  assert.equal(route, 'reason');
});

test('HITL routes approve of browser action to act', () => {
  const route = routeAfterHitl({
    aborted: false,
    humanGuidance: undefined,
    currentDecision: {
      action: 'click',
      targetRef: 'e1',
      confidence: 0.4,
      reasoning: 'Approve this low-confidence click.',
    },
  } as any);
  assert.equal(route, 'act');
});


