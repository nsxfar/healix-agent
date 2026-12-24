// Captures deterministic page snapshots and stable element references for the LLM.

import { Page } from 'playwright';

export interface ElementRef {
  ref: string;
  tag: string;
  role: string | null;
  name: string;
  placeholder: string | null;
  inputType: string | null;
  disabled: boolean;
  locator: string;
}

export interface PageObservation {
  url: string;
  title: string;
  timestamp: string;
  ariaSnapshot: string;
  elements: ElementRef[];
  refMap: Record<string, string>;
  alerts: string[];
  hasLoadingIndicator: boolean;
}

const INTERACTIVE_QUERY = [
  'a[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  '[role="button"]',
  '[role="link"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="combobox"]',
  '[contenteditable="true"]',
].join(', ');

export class SnapshotObserver {
  constructor(private readonly page: Page) {}

  async observe(): Promise<PageObservation> {
    const url = this.page.url();
    const title = await this.page.title();
    const timestamp = new Date().toISOString();

    let ariaSnapshot = '';
    try {
      ariaSnapshot = await this.page.locator('body').ariaSnapshot();
      if (ariaSnapshot.length > 6000) {
        ariaSnapshot = ariaSnapshot.slice(0, 6000) + '\n... [ariaSnapshot truncated]';
      }
    } catch {
      ariaSnapshot = '[ariaSnapshot unavailable]';
    }

    const domInfo = await this.page.evaluate(function (query: string) {
      const seen = new Set<Element>();
      const elements: Array<{
        tag: string;
        role: string | null;
        name: string;
        placeholder: string | null;
        inputType: string | null;
        disabled: boolean;
        locator: string;
      }> = [];

      function esc(v: string): string {
        return v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      }

      function isDynId(id: string): boolean {
        return /[a-f0-9]{8,}|_\d{8,}|:[a-z0-9]+:/i.test(id);
      }

      function buildLocator(el: HTMLElement): string {
        const testId = el.getAttribute('data-testid') || el.getAttribute('data-test-id');
        if (testId) return `[data-testid="${esc(testId)}"]`;
        if (el.id && !isDynId(el.id)) return `#${CSS.escape(el.id)}`;

        const ariaLabel = el.getAttribute('aria-label');
        if (ariaLabel) return `[aria-label="${esc(ariaLabel)}"]`;

        const tag = el.tagName.toLowerCase();
        const nameAttr = el.getAttribute('name');
        if (nameAttr && (tag === 'input' || tag === 'select' || tag === 'textarea')) {
          return `${tag}[name="${esc(nameAttr)}"]`;
        }

        const placeholder = (el as HTMLInputElement).placeholder;
        if (placeholder) return `${tag}[placeholder="${esc(placeholder)}"]`;

        const text = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
        const role = el.getAttribute('role');
        if (role && text && text.length <= 50) return `[role="${esc(role)}"]:has-text("${esc(text)}")`;
        if (text && text.length <= 50) return `${tag}:has-text("${esc(text)}")`;

        const parts: string[] = [];
        let cur: Element | null = el;
        while (cur && cur.nodeType === Node.ELEMENT_NODE && parts.length < 4) {
          const t = cur.tagName.toLowerCase();
          const p: HTMLElement | null = cur.parentElement;
          if (!p) { parts.unshift(t); break; }
          const sibs: Element[] = [];
          for (const child of Array.from(p.children)) {
            if (child.tagName === cur!.tagName) sibs.push(child);
          }
          parts.unshift(sibs.length > 1 ? `${t}:nth-of-type(${sibs.indexOf(cur) + 1})` : t);
          cur = p;
        }
        return parts.join(' > ');
      }

      const interactiveNodes = Array.from(document.querySelectorAll(query));
      for (const node of interactiveNodes) {
        if (seen.has(node)) continue;
        seen.add(node);
        const el = node as HTMLElement;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;

        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;

        const inputEl = el as HTMLInputElement;
        const label =
          el.getAttribute('aria-label') ||
          (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 80) ||
          inputEl.placeholder ||
          inputEl.value ||
          '';

        elements.push({
          tag: el.tagName.toLowerCase(),
          role: el.getAttribute('role'),
          name: label,
          placeholder: inputEl.placeholder || null,
          inputType: inputEl.type || null,
          disabled: el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true',
          locator: buildLocator(el),
        });
      }

      const alerts: string[] = [];
      const alertNodes = Array.from(
        document.querySelectorAll('[role="alert"], [role="status"], .error, .error-message, .invalid-feedback')
      );
      for (const alertNode of alertNodes) {
        const text = (alertNode as HTMLElement).innerText?.trim();
        if (text && text.length > 0) alerts.push(text);
        if (alerts.length >= 10) break;
      }

      const hasLoadingIndicator =
        document.querySelector('[aria-busy="true"], [role="progressbar"], .loading, .spinner') !== null;

      return { elements: elements.slice(0, 40), alerts: alerts.slice(0, 5), hasLoadingIndicator };
    }, INTERACTIVE_QUERY);

    const refMap: Record<string, string> = {};
    const elements: ElementRef[] = domInfo.elements.map((el, idx) => {
      const ref = `e${idx + 1}`;
      refMap[ref] = el.locator;
      return { ref, ...el };
    });

    return {
      url,
      title,
      timestamp,
      ariaSnapshot,
      elements,
      refMap,
      alerts: domInfo.alerts,
      hasLoadingIndicator: domInfo.hasLoadingIndicator,
    };
  }
}

export function formatObservationForPrompt(obs: PageObservation): string {
  const lines: string[] = [
    `URL: ${obs.url}`,
    `Title: ${obs.title}`,
    `Loading: ${obs.hasLoadingIndicator ? 'yes' : 'no'}`,
  ];
  if (obs.alerts.length > 0) lines.push(`Alerts/Messages: ${obs.alerts.join(' | ')}`);
  lines.push('', 'Interactive Elements (use targetRef like "e1"):');
  if (obs.elements.length === 0) {
    lines.push('  (none detected)');
  } else {
    for (const el of obs.elements) {
      const role = el.role ? ` role=${el.role}` : '';
      const type = el.inputType ? ` type=${el.inputType}` : '';
      const dis = el.disabled ? ' [DISABLED]' : '';
      const name = el.name ? ` "${el.name}"` : '';
      lines.push(`  [${el.ref}] <${el.tag}${type}${role}>${name}${dis} -> ${el.locator}`);
    }
  }
  const compactAriaSnapshot = obs.ariaSnapshot.length > 4500
    ? obs.ariaSnapshot.slice(0, 4500) + '\n... [ariaSnapshot compacted]'
    : obs.ariaSnapshot;
  lines.push('', 'Accessibility Tree (ariaSnapshot):', compactAriaSnapshot);
  return lines.join('\n');
}
