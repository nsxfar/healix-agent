// Initializes the run by opening the scenario URL and recording the first step.

import { BrowserSession } from '../../browser/session.js';
import { AgentState } from '../state.js';

export function createInitNode(session: BrowserSession) {
  return async (state: AgentState): Promise<Partial<AgentState>> => {
    const start = Date.now();
    const page = session.getPage();
    if (state.scenario.allowedOrigins && state.scenario.allowedOrigins.length > 0) {
      const startUrl = new URL(state.scenario.startUrl);
      const allowed = state.scenario.allowedOrigins.some((origin) => {
        try {
          return new URL(origin).origin === startUrl.origin;
        } catch {
          return false;
        }
      });
      if (!allowed) {
        throw new Error(`Start URL blocked by allowedOrigins policy: ${startUrl.origin}`);
      }
    }
    await page.goto(state.scenario.startUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(300);

    const screenshotPath = await session.captureScreenshot('init').catch(() => undefined);
    const errors = session.drainErrors();

    return {
      stepCount: 0,
      retryCount: 0,
      recoveryCount: 0,
      verifyCount: 0,
      consoleErrors: errors.consoleErrors,
      networkErrors: errors.networkErrors,
      steps: [
        {
          stepNumber: 0,
          timestamp: new Date().toISOString(),
          phase: 'observe',
          url: page.url(),
          pageTitle: await page.title().catch(() => ''),
          action: 'navigate',
          value: state.scenario.startUrl,
          reasoning: 'Initial navigation to scenario startUrl',
          success: true,
          durationMs: Date.now() - start,
          screenshotPath: session.toArtifactReference(screenshotPath),
          consoleErrors: errors.consoleErrors,
          networkErrors: errors.networkErrors,
        },
      ],
    };
  };
}
