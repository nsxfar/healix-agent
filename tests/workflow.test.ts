import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentDecisionSchema,
  RecoveryDecisionSchema,
  VerificationResultSchema,
} from '../src/schemas/actions.js';
import { TestScenarioSchema } from '../src/schemas/scenario.js';
import { loadConfig } from '../src/config.js';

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
  const cfg = loadConfig({ geminiModel: 'gemini-2.5-flash' });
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
