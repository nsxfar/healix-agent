// Serializes run results into JSON and escaped, human-readable HTML reports.

import fs from 'fs';
import path from 'path';
import { RunReport } from '../schemas/report.js';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function generateHtmlReport(report: RunReport): string {
  const statusColor =
    report.status === 'pass'
      ? '#16a34a'
      : report.status === 'interrupted'
        ? '#d97706'
        : '#dc2626';
  const testResultLabel =
    report.status === 'pass'
      ? 'TEST PASSED'
      : report.status === 'fail'
        ? 'TEST FAILED'
        : report.status === 'interrupted'
          ? 'TEST INTERRUPTED'
          : 'TEST RESULT UNKNOWN';

  const criteriaRows = report.criteriaVerdicts
    .map(
      (c) => `
      <tr>
        <td>${escapeHtml(c.criterion)}</td>
        <td><span class="badge ${c.status}">${c.status.toUpperCase()}</span></td>
        <td>${escapeHtml(c.reasoning)}</td>
        <td><ul>${c.evidence.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul></td>
      </tr>`
    )
    .join('');

  const stepRows = report.steps
    .map((s) => {
      const relShot = s.screenshotPath
        ? (path.isAbsolute(s.screenshotPath)
            ? path.relative(report.artifacts.runDir, s.screenshotPath)
            : s.screenshotPath)
            .replace(/\\/g, '/')
        : '';
      const shotHtml = relShot
        ? `<a href="${escapeHtml(relShot)}" target="_blank"><img src="${escapeHtml(relShot)}" class="thumb" /></a>`
        : '-';
      return `
      <tr class="${s.success ? '' : 'row-fail'}">
        <td>${s.stepNumber}</td>
        <td>${escapeHtml(s.phase)}</td>
        <td><code>${escapeHtml(s.action ?? '-')}</code> ${s.targetRef ? `<code>${escapeHtml(s.targetRef)}</code>` : ''}</td>
        <td>${escapeHtml(s.value ?? '-')}</td>
        <td>${s.confidence !== undefined ? `${(s.confidence * 100).toFixed(0)}%` : '-'}</td>
        <td>${s.success ? '✅' : `❌ ${escapeHtml(s.error ?? '')}`}</td>
        <td>${escapeHtml(s.reasoning ?? '')}</td>
        <td>${s.durationMs} ms</td>
        <td>${shotHtml}</td>
      </tr>`;
    })
    .join('');

  const llmRows = report.llmCalls
    .map((call) => `
      <tr>
        <td>${escapeHtml(call.node)}</td>
        <td><code>${escapeHtml(call.primaryModel)}</code></td>
        <td><code>${escapeHtml(call.usedModel)}</code></td>
        <td>${call.durationMs} ms</td>
        <td>${call.retryCount}</td>
        <td>${call.validationRetryCount}</td>
        <td>${call.fallbackUsed ? 'Yes' : 'No'}</td>
        <td>${call.timeoutCount}</td>
        <td>${call.inputTokens}</td>
        <td>${call.outputTokens}</td>
        <td>${call.totalTokens}</td>
        <td>${call.estimatedCostUsd === null ? '-' : `$${call.estimatedCostUsd.toFixed(6)}`}</td>
        <td>${call.success ? '✅' : `❌ ${escapeHtml(call.error ?? '')}`}</td>
        <td><details><summary>Prompt</summary><pre>${escapeHtml(call.prompt)}</pre></details></td>
        <td><details><summary>Response</summary><pre>${escapeHtml(call.response ?? '-')}</pre></details></td>
      </tr>`)
    .join('');

  const traceRel = path.isAbsolute(report.artifacts.traceZipPath)
    ? path.relative(report.artifacts.runDir, report.artifacts.traceZipPath).replace(/\\/g, '/')
    : report.artifacts.traceZipPath.replace(/\\/g, '/');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Healix Agent Report - ${escapeHtml(report.scenarioName)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 24px; color: #1f2937; background: #f9fafb; }
    .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px 20px; margin-bottom: 20px; }
    .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
    .metric { border: 1px solid #e5e7eb; border-radius: 6px; padding: 10px; background: #f9fafb; }
    .metric strong { display: block; font-size: 20px; }
    pre { white-space: pre-wrap; word-break: break-word; max-height: 320px; overflow: auto; background: #f3f4f6; padding: 8px; }
    .status { display: inline-block; padding: 4px 12px; border-radius: 999px; color: #fff; font-weight: 700; background: ${statusColor}; }
    .badge { padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 600; color: #fff; }
    .badge.pass { background: #16a34a; }
    .badge.fail { background: #dc2626; }
    .badge.unknown { background: #6b7280; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th, td { border: 1px solid #e5e7eb; padding: 8px 10px; text-align: left; vertical-align: top; }
    th { background: #f3f4f6; }
    .row-fail { background: #fef2f2; }
    .thumb { max-width: 140px; border: 1px solid #d1d5db; border-radius: 4px; }
    code { background: #f3f4f6; padding: 2px 5px; border-radius: 4px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>🧬 Healix Agent Report: ${escapeHtml(report.scenarioName)}</h1>
    <p><span class="status">${escapeHtml(testResultLabel)}</span> &nbsp; <strong>Run Status:</strong> <code>${escapeHtml(report.status.toUpperCase())}</code> &nbsp; <strong>Run ID:</strong> <code>${escapeHtml(report.runId)}</code> &nbsp; <strong>Model:</strong> <code>${escapeHtml(report.model)}</code> &nbsp; <strong>Duration:</strong> ${report.durationMs} ms</p>
    <p><strong>Goal:</strong> ${escapeHtml(report.goal)}</p>
    <p><strong>Summary:</strong> ${escapeHtml(report.summary)}</p>
    <p><strong>Models:</strong> <code>${escapeHtml(report.model)}</code></p>
    ${report.status === 'error'
      ? `<p><strong>Error:</strong> <code>${escapeHtml(report.errorCode ?? 'UNEXPECTED_ERROR')}</code> &nbsp; <strong>Retryable:</strong> ${report.retryable ? 'Yes' : 'No'}</p>`
      : ''}
    ${report.failureClass
      ? `<p><strong>Failure Class:</strong> <code>${escapeHtml(report.failureClass.toUpperCase())}</code></p>`
      : ''}
    <p><strong>Traceability:</strong> Playwright trace: <code>${escapeHtml(traceRel)}</code> (open with <code>npx playwright show-trace ${escapeHtml(report.artifacts.traceZipPath)}</code>) | LangSmith Project: <code>${escapeHtml(report.langsmithProject)}</code></p>
  </div>

  <div class="card">
    <h2>Run Metrics</h2>
    <div class="metrics">
      <div class="metric"><strong>${report.metrics.browserActionCount}</strong>Browser actions</div>
      <div class="metric"><strong>${report.metrics.browserActionSuccessCount}/${report.metrics.browserActionFailureCount}</strong>Action pass/fail</div>
      <div class="metric"><strong>${report.metrics.llmCallCount}</strong>LLM calls</div>
      <div class="metric"><strong>${report.metrics.llmDurationMs} ms</strong>LLM total latency</div>
      <div class="metric"><strong>${report.metrics.llmInputTokens}</strong>Input tokens</div>
      <div class="metric"><strong>${report.metrics.llmOutputTokens}</strong>Output tokens</div>
      <div class="metric"><strong>${report.metrics.llmTotalTokens}</strong>Total tokens</div>
      <div class="metric"><strong>${report.metrics.llmEstimatedCostUsd === null ? '-' : `$${report.metrics.llmEstimatedCostUsd.toFixed(6)}`}</strong>Estimated cost</div>
      <div class="metric"><strong>${report.metrics.llmRetryCount}</strong>LLM retries</div>
      <div class="metric"><strong>${report.metrics.llmFallbackCount}</strong>Fallbacks</div>
      <div class="metric"><strong>${report.metrics.llmValidationRetryCount}</strong>Validation retries</div>
      <div class="metric"><strong>${report.metrics.recoveryCount}</strong>Recoveries</div>
      <div class="metric"><strong>${report.metrics.verificationCount}</strong>Verifications</div>
      <div class="metric"><strong>${report.metrics.hitlCount}</strong>HITL pauses</div>
      <div class="metric"><strong>${report.metrics.consoleErrorCount}</strong>Console errors</div>
      <div class="metric"><strong>${report.metrics.networkErrorCount}</strong>Network errors</div>
    </div>
  </div>

  <div class="card">
    <h2>LLM Calls (${report.llmCalls.length})</h2>
    <table>
      <thead><tr><th>Node</th><th>Primary</th><th>Used</th><th>Latency</th><th>Retries</th><th>Validation</th><th>Fallback</th><th>Timeout</th><th>Input</th><th>Output</th><th>Total</th><th>Est. cost</th><th>Result</th><th>Prompt</th><th>Response</th></tr></thead>
      <tbody>${llmRows || '<tr><td colspan="15">No LLM calls recorded.</td></tr>'}</tbody>
    </table>
  </div>

  <div class="card">
    <h2>Success Criteria Verdicts</h2>
    <table>
      <thead><tr><th>Criterion</th><th>Status</th><th>Reasoning</th><th>Evidence</th></tr></thead>
      <tbody>${criteriaRows || '<tr><td colspan="4">No criteria evaluated.</td></tr>'}</tbody>
    </table>
  </div>

  <div class="card">
    <h2>Execution Steps (${report.steps.length})</h2>
    <table>
      <thead><tr><th>#</th><th>Phase</th><th>Action</th><th>Value</th><th>Conf.</th><th>Result</th><th>Reasoning</th><th>Time</th><th>Screenshot</th></tr></thead>
      <tbody>${stepRows}</tbody>
    </table>
  </div>
</body>
</html>`;
}

export function writeRunReports(report: RunReport): void {
  fs.mkdirSync(report.artifacts.runDir, { recursive: true });
  fs.writeFileSync(report.artifacts.reportJsonPath, JSON.stringify(report, null, 2), 'utf-8');
  fs.writeFileSync(report.artifacts.reportHtmlPath, generateHtmlReport(report), 'utf-8');
}
