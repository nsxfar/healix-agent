// Owns the Playwright browser/context lifecycle, tracing, videos, and screenshots.

import { chromium, Browser, BrowserContext, Page } from 'playwright';
import fs from 'fs';
import path from 'path';
import { AppConfig } from '../config.js';

export interface SessionErrors {
  consoleErrors: string[];
  networkErrors: string[];
}

export class BrowserSession {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private consoleErrors: string[] = [];
  private networkErrors: string[] = [];
  public readonly runDir: string;
  public readonly screenshotsDir: string;
  public readonly traceZipPath: string;
  private readonly videoDir: string;

  constructor(private readonly config: AppConfig, public readonly runId: string) {
    this.runDir = path.join(config.outputDir, runId);
    this.screenshotsDir = path.join(this.runDir, 'screenshots');
    this.videoDir = path.join(this.runDir, 'videos');
    this.traceZipPath = path.join(this.runDir, 'trace.zip');
  }

  async start(): Promise<Page> {
    fs.mkdirSync(this.screenshotsDir, { recursive: true });
    fs.mkdirSync(this.videoDir, { recursive: true });

    this.browser = await chromium.launch({
      headless: this.config.headless,
    });

    this.context = await this.browser.newContext({
      viewport: {
        width: this.config.viewportWidth,
        height: this.config.viewportHeight,
      },
      ignoreHTTPSErrors: true,
      recordVideo: {
        dir: this.videoDir,
        size: {
          width: this.config.viewportWidth,
          height: this.config.viewportHeight,
        },
      },
    });

    await this.context.tracing.start({
      screenshots: true,
      snapshots: true,
      sources: false,
    });

    this.page = await this.context.newPage();
    this.page.setDefaultTimeout(this.config.actionTimeoutMs);
    this.page.setDefaultNavigationTimeout(this.config.navigationTimeoutMs);

    this.page.on('console', (msg) => {
      if (msg.type() === 'error') {
        this.consoleErrors.push(msg.text());
      }
    });

    this.page.on('pageerror', (err) => {
      this.consoleErrors.push(`PAGEERROR: ${err.message}`);
    });

    this.page.on('response', (res) => {
      if (res.status() >= 400) {
        this.networkErrors.push(`${res.status()} ${res.request().method()} ${res.url()}`);
      }
    });

    this.page.on('requestfailed', (req) => {
      this.networkErrors.push(`FAILED ${req.method()} ${req.url()} (${req.failure()?.errorText ?? 'unknown'})`);
    });

    return this.page;
  }

  getPage(): Page {
    if (!this.page) {
      throw new Error('BrowserSession has not been started.');
    }
    return this.page;
  }

  toArtifactReference(filePath?: string): string | undefined {
    if (!filePath) return undefined;
    const relativePath = path.relative(this.runDir, filePath);
    if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      return path.basename(filePath);
    }
    return relativePath.replace(/\\/g, '/');
  }

  drainErrors(): SessionErrors {
    const drained = {
      consoleErrors: [...this.consoleErrors],
      networkErrors: [...this.networkErrors],
    };
    this.consoleErrors = [];
    this.networkErrors = [];
    return drained;
  }

  async captureScreenshot(label: string): Promise<string> {
    const page = this.getPage();
    const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50);
    const filePath = path.join(this.screenshotsDir, `${Date.now()}-${safeLabel}.png`);
    await page.screenshot({ path: filePath, fullPage: false });
    return filePath;
  }

  async stop(): Promise<{ traceZipPath: string; videoPath?: string }> {
    let videoPath: string | undefined;

    if (this.page) {
      const video = this.page.video();
      if (video) {
        try {
          videoPath = await video.path();
        } catch {
          videoPath = undefined;
        }
      }
    }

    if (this.context) {
      try {
        await this.context.tracing.stop({ path: this.traceZipPath });
      } catch {
        // Ignore if tracing was not active
      }
      await this.context.close();
      this.context = null;
    }

    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }

    this.page = null;
    return { traceZipPath: this.traceZipPath, videoPath };
  }
}
