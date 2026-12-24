// Executes reasoned browser actions and applies navigation safety constraints.

import { Page, Locator } from 'playwright';
import { AgentActionStep, AgentDecision } from '../schemas/actions.js';
import { PageObservation } from './observer.js';
import { BrowserSession } from './session.js';

export interface ExecutionOutcome {
  success: boolean;
  error?: string;
  durationMs: number;
  screenshotPath?: string;
  resolvedLocator?: string;
}

export interface ActionPlanOutcome {
  success: boolean;
  durationMs: number;
  outcomes: ExecutionOutcome[];
  error?: string;
}

export class ActionExecutor {
  constructor(
    private readonly session: BrowserSession,
    private readonly actionTimeoutMs: number
  ) {}

  async executePlan(
    actionPlan: AgentActionStep[],
    observation: PageObservation,
    allowedOrigins?: string[]
  ): Promise<ActionPlanOutcome> {
    const start = Date.now();
    const outcomes: ExecutionOutcome[] = [];

    for (const step of actionPlan) {
      if (
        step.action === 'navigate' ||
        step.action === 'click' ||
        step.action === 'press'
      ) {
        return {
          success: false,
          durationMs: Date.now() - start,
          outcomes,
          error: `Unsafe action ${step.action} in same-page actionPlan.`,
        };
      }

      const decision: AgentDecision = {
        action: step.action,
        targetRef: step.targetRef,
        fallbackLocator: step.fallbackLocator,
        value: step.value,
        confidence: 1,
        reasoning: 'Sequential same-page action from actionPlan.',
      };
      const outcome = await this.execute(decision, observation, allowedOrigins);
      outcomes.push(outcome);
      if (!outcome.success) {
        return {
          success: false,
          durationMs: Date.now() - start,
          outcomes,
          error: outcome.error,
        };
      }
    }

    return {
      success: true,
      durationMs: Date.now() - start,
      outcomes,
    };
  }

  async execute(
    decision: AgentDecision,
    observation: PageObservation,
    allowedOrigins?: string[]
  ): Promise<ExecutionOutcome> {
    const start = Date.now();
    const page = this.session.getPage();

    try {
      const resolvedLocator = this.resolveLocatorString(decision, observation);
      await this.perform(page, decision, resolvedLocator, allowedOrigins);

      // Brief settle for SPA transitions
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      await page.waitForTimeout(250);

      const screenshotPath = await this.session.captureScreenshot(`step-${decision.action}`);
      return {
        success: true,
        durationMs: Date.now() - start,
        screenshotPath,
        resolvedLocator,
      };
    } catch (primaryErr) {
      // Try fallbackLocator if provided and distinct
      if (decision.fallbackLocator) {
        try {
          await this.perform(page, decision, decision.fallbackLocator, allowedOrigins);
          await page.waitForLoadState('domcontentloaded').catch(() => undefined);
          await page.waitForTimeout(250);

          const screenshotPath = await this.session.captureScreenshot(`step-${decision.action}-fallback`);
          return {
            success: true,
            durationMs: Date.now() - start,
            screenshotPath,
            resolvedLocator: decision.fallbackLocator,
          };
        } catch {
          // Fall through and report primary error
        }
      }

      const screenshotPath = await this.session
        .captureScreenshot(`error-${decision.action}`)
        .catch(() => undefined);

      return {
        success: false,
        error: primaryErr instanceof Error ? primaryErr.message : String(primaryErr),
        durationMs: Date.now() - start,
        screenshotPath,
      };
    }
  }

  private resolveLocatorString(decision: AgentDecision, observation: PageObservation): string {
    if (decision.action === 'navigate' || decision.action === 'wait') {
      return '';
    }
    if (decision.targetRef && observation.refMap[decision.targetRef]) {
      return observation.refMap[decision.targetRef];
    }
    if (decision.fallbackLocator) {
      return decision.fallbackLocator;
    }
    throw new Error(
      `Cannot resolve targetRef "${decision.targetRef ?? 'undefined'}" and no fallbackLocator was provided.`
    );
  }

  private getLocator(page: Page, selector: string): Locator {
    return page.locator(selector).first();
  }

  private async perform(
    page: Page,
    decision: AgentDecision,
    selector: string,
    allowedOrigins?: string[]
  ): Promise<void> {
    const timeout = this.actionTimeoutMs;

    switch (decision.action) {
      case 'click':
        await this.getLocator(page, selector).click({ timeout });
        break;

      case 'fill': {
        if (decision.value === undefined) throw new Error('fill action requires value');
        await this.getLocator(page, selector).fill(decision.value, { timeout });
        break;
      }

      case 'select': {
        if (decision.value === undefined) throw new Error('select action requires value');
        await this.getLocator(page, selector).selectOption(decision.value, { timeout });
        break;
      }

      case 'check':
        await this.getLocator(page, selector).check({ timeout });
        break;

      case 'uncheck':
        await this.getLocator(page, selector).uncheck({ timeout });
        break;

      case 'hover':
        await this.getLocator(page, selector).hover({ timeout });
        break;

      case 'press': {
        if (!decision.value) throw new Error('press action requires key value');
        await this.getLocator(page, selector).press(decision.value, { timeout });
        break;
      }

      case 'scroll':
        await this.getLocator(page, selector).scrollIntoViewIfNeeded({ timeout });
        break;

      case 'navigate': {
        if (!decision.value) throw new Error('navigate action requires URL value');
        if (allowedOrigins && allowedOrigins.length > 0) {
          const target = new URL(decision.value);
          const allowed = allowedOrigins.some((origin) => {
            try {
              return new URL(origin).origin === target.origin;
            } catch {
              return false;
            }
          });
          if (!allowed) {
            throw new Error(`Navigation blocked by allowedOrigins policy: ${target.origin}`);
          }
        }
        await page.goto(decision.value, { waitUntil: 'domcontentloaded' });
        break;
      }

      case 'wait': {
        const ms = Math.min(Math.max(Number(decision.value) || 1000, 100), 10000);
        await page.waitForTimeout(ms);
        break;
      }

      default:
        throw new Error(`Unsupported browser action: ${decision.action}`);
    }
  }
}
