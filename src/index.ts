// CLI entry point: loads a scenario, starts the browser run, and handles HITL resume requests.

import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { Command } from '@langchain/langgraph';
import { loadConfig } from './config.js';
import { TestScenarioSchema } from './schemas/scenario.js';
import { BrowserSession } from './browser/session.js';
import { createChatModelChain, getProviderModelDisplay } from './llm/factory.js';
import { buildHealixGraph } from './graph/workflow.js';
import { HitlInterruptPayload } from './graph/nodes/hitl.js';
import { FileCheckpointSaver } from './checkpointers/file.js';
import { writeRunReports } from './reporting/html-report.js';
import { RunReport } from './schemas/report.js';

function promptCli(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: process.stdin.isTTY === true,
    });
    process.stdout.write(`\n[HITL] ${question}\n> `);
    process.stdout.write('');
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

export function extractInterruptPayload(
  result: unknown
): HitlInterruptPayload | undefined {
  if (!result || typeof result !== 'object') return undefined;
  const state = result as {
    __interrupt__?: Array<{ value?: unknown }>;
    interrupt?: unknown;
  };
  const candidates = state.__interrupt__ ?? (
    state.interrupt && typeof state.interrupt === 'object'
      ? [state.interrupt as { value?: unknown }]
      : []
  );
  for (const candidate of candidates) {
    if (candidate?.value && typeof candidate.value === 'object') {
      const payload = candidate.value as Partial<HitlInterruptPayload>;
      if (payload.type === 'human_help_required') {
        return payload as HitlInterruptPayload;
      }
    }
  }
  return undefined;
}

async function runScenario(scenarioPath: string, existingRunId?: string) {
  const config = loadConfig();
  const absPath = path.resolve(process.cwd(), scenarioPath);
  const raw = JSON.parse(fs.readFileSync(absPath, 'utf-8'));
  const scenario = TestScenarioSchema.parse(raw);

  const runId = existingRunId ?? `${scenario.id}-${Date.now()}`;
  const startedAt = new Date().toISOString();
  const session = new BrowserSession(config, runId);
  const reasonerModels = createChatModelChain(
    config,
    config.reasonerModel,
    config.reasonerFallbackModels
  );
  const recoveryModels = createChatModelChain(
    config,
    config.recoveryModel,
    config.recoveryFallbackModels
  );
  const verifierModels = createChatModelChain(
    config,
    config.verifierModel,
    config.verifierFallbackModels
  );
  const checkpointer = new FileCheckpointSaver(
    path.join(config.checkpointDir, runId, 'checkpoints.json')
  );
  const threadConfig = {
    recursionLimit: config.graphRecursionLimit,
    configurable: { thread_id: runId },
    runName: `healix:${scenario.id}`,
    tags: ['healix-agent', scenario.id, ...(scenario.tags ?? [])],
    metadata: {
      runId,
      scenarioId: scenario.id,
      agentId: config.langsmithAgentId ?? 'healix',
      environment: config.langsmithAgentEnvironment ?? 'local',
      reasonerModel: config.reasonerModel,
      recoveryModel: config.recoveryModel,
      verifierModel: config.verifierModel,
    },
  };

  console.log(`\n🧬 Healix Agent starting run: ${runId}`);
  console.log(`📋 Scenario: ${scenario.name}`);
  console.log(`🎯 Goal: ${scenario.goal}`);
  console.log(`🧠 Provider: ${config.llmProvider}`);
  if (config.llmProvider === 'lmstudio') {
    console.log(`🤖 LM Studio model: ${config.lmStudioModel}`);
  } else if (config.llmProvider === 'ollama') {
    console.log(`🤖 Ollama model: ${config.ollamaModel}`);
  } else {
    console.log(`🤖 Reasoner: ${config.reasonerModel} -> ${config.reasonerFallbackModels.join(' -> ')}`);
    console.log(`🛠 Recovery: ${config.recoveryModel} -> ${config.recoveryFallbackModels.join(' -> ')}`);
    console.log(`🔎 Verifier: ${config.verifierModel} -> ${config.verifierFallbackModels.join(' -> ')}`);
  }

  await session.start();

  const app = buildHealixGraph({
    reasonerModels,
    recoveryModels,
    verifierModels,
    session,
    config,
    checkpointer,
  });
  try {
    let result;
    if (existingRunId) {
      const checkpoint = await checkpointer.getTuple(threadConfig);
      const checkpointValues = checkpoint?.checkpoint.channel_values as
        | { observation?: { url?: string } }
        | undefined;
      const resumeUrl = checkpointValues?.observation?.url ?? scenario.startUrl;
      await session.getPage().goto(resumeUrl, { waitUntil: 'domcontentloaded' });

      console.log('\n' + '='.repeat(60));
      console.log('🔄 RESUMING HITL RUN');
      console.log(`Run: ${runId}`);
      console.log(`Restored URL: ${resumeUrl}`);
      console.log('='.repeat(60));

      const answer = await promptCli(
        'Enter natural-language guidance, press [Enter] to approve, or type "abort": '
      );
      result = await app.invoke(
        new Command({
          resume:
            answer.trim().toLowerCase() === 'abort'
              ? { action: 'abort' }
              : answer.trim().length > 0
                ? { action: 'guide', guidance: answer.trim() }
                : { action: 'approve' },
        }),
        threadConfig
      );
    } else {
      result = await app.invoke({ runId, startedAt, scenario }, threadConfig);
    }

    // Handle LangGraph HITL interrupts interactively in CLI
    while (extractInterruptPayload(result)) {
      const payload = extractInterruptPayload(result)!;

      process.stdout.write('\n' + '='.repeat(60) + '\n');
      process.stdout.write('🆘 HUMAN-IN-THE-LOOP PAUSE\n');
      process.stdout.write('Enter your response in this terminal:\n');
      console.log(`URL: ${payload.url}`);
      console.log(`Proposed: ${payload.proposedAction ?? '-'} (${payload.proposedTargetRef ?? '-'})`);
      console.log(`Confidence: ${payload.confidence !== undefined ? (payload.confidence * 100).toFixed(0) + '%' : '-'}`);
      console.log(`Reasoning: ${payload.reasoning ?? '-'}`);
      console.log('Elements:');
      payload.availableElements.forEach((e) =>
        console.log(`  [${e.ref}] <${e.tag}> ${e.name}`)
      );
      console.log('='.repeat(60));

      const answer = await promptCli(
        'Enter natural-language guidance, press [Enter] to approve, or type "abort": '
      );

      result = await app.invoke(
        new Command({
          resume:
            answer.trim().toLowerCase() === 'abort'
              ? { action: 'abort' }
              : answer.trim().length > 0
                ? { action: 'guide', guidance: answer.trim() }
                : { action: 'approve' },
        }),
        threadConfig
      );
    }

    console.log('\n' + '='.repeat(60));
    console.log(`🏁 FINAL STATUS: ${String(result.finalStatus).toUpperCase()}`);
    console.log(`📝 Summary: ${result.summary}`);
    if (result.artifacts) {
      console.log(`📊 HTML Report: ${path.resolve(process.cwd(), result.artifacts.reportHtmlPath)}`);
      console.log(`📄 JSON Report: ${path.resolve(process.cwd(), result.artifacts.reportJsonPath)}`);
      console.log(`🔍 Playwright Trace: ${path.resolve(session.runDir, result.artifacts.traceZipPath)}`);
    }
    console.log('='.repeat(60) + '\n');

    process.exitCode = result.finalStatus === 'pass' ? 0 : 1;
  } catch (err) {
    const stopped = await session.stop().catch(() => ({
      traceZipPath: session.traceZipPath,
      videoPath: undefined,
    }));
    const checkpoint = await checkpointer.getTuple(threadConfig).catch(() => undefined);
    const checkpointValues = checkpoint?.checkpoint.channel_values as
      | {
          steps?: RunReport['steps'];
          llmCalls?: RunReport['llmCalls'];
          consoleErrors?: string[];
          networkErrors?: string[];
          recoveryCount?: number;
          verifyCount?: number;
          hitlCount?: number;
          blockedReason?: string;
        }
      | undefined;
    const message = err instanceof Error ? err.message : String(err);
    const errorCode =
      /429|quota|rate limit/i.test(message)
        ? 'MODEL_QUOTA_EXCEEDED'
        : /401|403|api[_ -]?key|auth/i.test(message)
          ? 'MODEL_AUTH_ERROR'
          : /page\.evaluate|playwright|browser|chromium/i.test(message)
            ? 'BROWSER_ERROR'
            : /missing|not set|config/i.test(message)
              ? 'CONFIG_ERROR'
              : 'UNEXPECTED_ERROR';
    const retryable = errorCode === 'MODEL_QUOTA_EXCEEDED' || errorCode === 'BROWSER_ERROR';
    const llmCalls = checkpointValues?.llmCalls ?? [];
    const isAuthenticationBlock = checkpointValues?.blockedReason === 'ACCOUNT_LOCKED';
    const failureClass =
      isAuthenticationBlock
        ? 'authentication'
        : errorCode === 'UNEXPECTED_ERROR'
          ? 'infrastructure'
          : 'agent';
    const finishedAt = new Date().toISOString();
    const report: RunReport = {
      runId,
      scenarioId: scenario.id,
      scenarioName: scenario.name,
      goal: scenario.goal,
      startUrl: scenario.startUrl,
      status: isAuthenticationBlock ? 'fail' : 'error',
      startedAt,
      finishedAt,
      durationMs: Math.max(0, new Date(finishedAt).getTime() - new Date(startedAt).getTime()),
      model: getProviderModelDisplay(config),
      langsmithProject: config.langsmithProject,
      summary: isAuthenticationBlock
        ? 'Login blocked by account lock or authentication failure.'
        : `[${errorCode}] ${message}`,
      errorCode,
      retryable,
      failureClass,
      criteriaVerdicts: [],
      steps: checkpointValues?.steps ?? [],
      llmCalls,
      metrics: {
        browserActionCount: checkpointValues?.steps?.filter((step) => step.phase === 'act').length ?? 0,
        browserActionSuccessCount: checkpointValues?.steps?.filter((step) => step.phase === 'act' && step.success).length ?? 0,
        browserActionFailureCount: checkpointValues?.steps?.filter((step) => step.phase === 'act' && !step.success).length ?? 0,
        llmCallCount: llmCalls.length,
        llmRetryCount: llmCalls.reduce((count, call) => count + call.retryCount, 0),
        llmFallbackCount: llmCalls.filter((call) => call.fallbackUsed).length,
        llmValidationRetryCount: llmCalls.reduce((count, call) => count + call.validationRetryCount, 0),
        llmTimeoutCount: llmCalls.reduce((count, call) => count + call.timeoutCount, 0),
        llmDurationMs: llmCalls.reduce((count, call) => count + call.durationMs, 0),
        llmInputTokens: llmCalls.reduce((count, call) => count + call.inputTokens, 0),
        llmOutputTokens: llmCalls.reduce((count, call) => count + call.outputTokens, 0),
        llmTotalTokens: llmCalls.reduce((count, call) => count + call.totalTokens, 0),
        llmEstimatedCostUsd: llmCalls.every((call) => call.estimatedCostUsd !== null)
          ? llmCalls.reduce((sum, call) => sum + (call.estimatedCostUsd ?? 0), 0)
          : null,
        recoveryCount: checkpointValues?.recoveryCount ?? 0,
        verificationCount: checkpointValues?.verifyCount ?? 0,
        hitlCount: checkpointValues?.steps?.filter((step) => step.phase === 'hitl').length ?? 0,
        consoleErrorCount: 0,
        networkErrorCount: 0,
      },
      artifacts: {
        runDir: path.relative(process.cwd(), session.runDir).replace(/\\/g, '/') || '.',
        traceZipPath: session.toArtifactReference(stopped.traceZipPath) ?? 'trace.zip',
        videoPath: session.toArtifactReference(stopped.videoPath),
        reportJsonPath: path.join(
          path.relative(process.cwd(), session.runDir).replace(/\\/g, '/') || '.',
          'report.json'
        ).replace(/\\/g, '/'),
        reportHtmlPath: path.join(
          path.relative(process.cwd(), session.runDir).replace(/\\/g, '/') || '.',
          'report.html'
        ).replace(/\\/g, '/'),
      },
    };
    writeRunReports(report);
    throw err;
  }
}

async function main() {
  const [, , command, target] = process.argv;

  if (command === 'run' && target) {
    await runScenario(target);
    return;
  }
  if (command === 'resume' && target) {
    const [, , , runId, scenarioPath] = process.argv;
    if (!runId || !scenarioPath) {
      throw new Error('Resume usage: healix-agent resume <runId> <scenario.json>');
    }
    await runScenario(scenarioPath, runId);
    return;
  }

  console.log('Usage:');
  console.log('  npm run run -- scenarios/example.json');
  console.log('  npm run resume -- <runId> scenarios/example.json');
  process.exitCode = 1;
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
