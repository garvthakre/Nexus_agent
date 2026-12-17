// ─── AXTree Grounding & SPA Hydration ──────────────────────────────────────
//
// Replaces CSS selector guessing with Accessibility Tree extraction.
// The LLM receives a numbered list of interactive elements and responds
// with an element index, not a fragile CSS selector.
//
// Also provides SPA hydration waiting to fix the "0 chars" / "15 chars"
// content extraction failures on React/Vue/Angular apps.
//
// P0 FIX: Selector cascade brittleness, SPA read failures
// ────────────────────────────────────────────────────────────────────────────

// ─── Types ────────────────────────────────────────────────────────────────────

export interface IndexedElement {
  index: number;
  role: string;
  name: string;
  value?: string;
  focused: boolean;
}

export interface Observation {
  url: string;
  title: string;
  contentLength: number;
  axTreeDigest: string;
  collectedData: string[];
  lastActionResult: unknown;
  errorHistory: string[];
}

export interface HydrationOptions {
  minContentLength?: number;
  timeout?: number;
}

// ─── Interactive Roles ────────────────────────────────────────────────────────

const INTERACTIVE_ROLES = new Set([
  'link', 'button', 'textbox', 'combobox', 'checkbox',
  'radio', 'tab', 'menuitem', 'searchbox', 'slider',
  'spinbutton', 'switch', 'option', 'menuitemcheckbox',
  'menuitemradio',
]);

// ─── AXTree Element Extraction ────────────────────────────────────────────────

/**
 * Extract interactive elements from the page's Accessibility Tree.
 * Returns a flat, indexed list that the LLM can reference by number.
 */
export async function extractIndexedElements(
  page: import('playwright').Page,
  maxElements = 80,
): Promise<IndexedElement[]> {
  try {
    const pageAny = page as any;
    const snapshot = pageAny.accessibility?.snapshot
      ? await pageAny.accessibility.snapshot({ interestingOnly: true })
      : null;
    if (!snapshot) {
      // Fallback: extract interactive elements directly from DOM
      return await page.evaluate((maxCount: number) => {
        const interactive = Array.from(document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="link"], [role="textbox"], [role="checkbox"]'));
        return interactive.slice(0, maxCount).map((el, i) => {
          const role = el.getAttribute('role') || el.tagName.toLowerCase();
          const name = (el.getAttribute('aria-label') || (el as HTMLElement).innerText || (el as HTMLInputElement).placeholder || (el as HTMLInputElement).value || '').replace(/\s+/g, ' ').trim().slice(0, 100);
          const value = (el as HTMLInputElement).value ? (el as HTMLInputElement).value.slice(0, 50) : undefined;
          return {
            index: i,
            role,
            name: name || `[Unnamed ${role}]`,
            value,
            focused: document.activeElement === el,
          };
        });
      }, maxElements);
    }

    const elements: IndexedElement[] = [];
    let idx = 0;

    function walk(node: any, depth: number): void {
      if (depth > 6) return;        // Limit depth to avoid huge trees
      if (idx >= maxElements) return; // Cap total elements

      const isInteractive = INTERACTIVE_ROLES.has(node.role);

      if (isInteractive && node.name) {
        elements.push({
          index: idx++,
          role: node.role,
          name: (node.name ?? '').slice(0, 100),
          value: node.value != null ? String(node.value).slice(0, 50) : undefined,
          focused: node.focused ?? false,
        });
      }

      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          walk(child, depth + 1);
        }
      }
    }

    walk(snapshot, 0);
    return elements;
  } catch (err) {
    console.warn('[AXTree] Failed to extract accessibility tree:', (err as Error).message);
    return [];
  }
}

// ─── LLM Formatting ──────────────────────────────────────────────────────────

/**
 * Format indexed elements for LLM consumption.
 *
 * Example output:
 *   [0] button: "Sign In"
 *   [1] textbox: "Search" (value: "")
 *   [2] link: "About Us"
 *
 * The LLM responds with: { "action": "click", "elementIndex": 0 }
 */
export function formatForLLM(elements: IndexedElement[]): string {
  if (elements.length === 0) return '[No interactive elements found on page]';

  return elements
    .map(e => {
      let line = `[${e.index}] ${e.role}: "${e.name}"`;
      if (e.value !== undefined) {
        line += ` (value: "${e.value}")`;
      }
      if (e.focused) {
        line += ' [FOCUSED]';
      }
      return line;
    })
    .join('\n');
}

// ─── SPA Content Hydration Wait ──────────────────────────────────────────────

/**
 * Wait for SPA content to actually render, replacing the broken
 * `sleep(extraWait)` approach.
 *
 * Uses page.waitForFunction() to poll until:
 * 1. document.body.innerText has meaningful length
 * 2. At least one semantic element exists (h1, article, main, etc.)
 *
 * Returns true if hydrated within timeout, false otherwise.
 */
export async function waitForContentHydration(
  page: import('playwright').Page,
  options: HydrationOptions = {},
): Promise<boolean> {
  const { minContentLength = 200, timeout = 15000 } = options;

  try {
    await page.waitForFunction(
      (minLen: number) => {
        const text = document.body?.innerText ?? '';
        if (text.length < minLen) return false;

        // Check for at least one semantic content element
        const hasSemanticContent =
          document.querySelectorAll(
            'h1, h2, h3, article, main, [role="main"], section'
          ).length > 0;

        // Also accept if we have substantial paragraphs
        const hasParagraphs = Array.from(document.querySelectorAll('p'))
          .some(p => (p.textContent ?? '').trim().length > 50);

        // Also accept if we have list items (search results, job listings, etc.)
        const hasListItems = document.querySelectorAll('li').length > 3;

        return hasSemanticContent || hasParagraphs || hasListItems;
      },
      minContentLength,
      { timeout },
    );
    return true;
  } catch {
    // Timeout — content didn't hydrate
    console.warn(
      `[Hydration] Content did not reach ${minContentLength} chars within ${timeout}ms`
    );
    return false;
  }
}

// ─── Page Observation Capture ────────────────────────────────────────────────

/**
 * Capture a full observation of the current page state.
 * Used by the ReAct loop to give the LLM context about what's on screen.
 */
export async function capturePageObservation(
  page: import('playwright').Page | null,
  contextKeys: string[],
): Promise<Observation> {
  if (!page) {
    return {
      url: '',
      title: '',
      contentLength: 0,
      axTreeDigest: '[No browser page open]',
      collectedData: contextKeys,
      lastActionResult: null,
      errorHistory: [],
    };
  }

  // Wrap extraction in a 4-second timeout promise to prevent hanging on heavy SPAs
  const observationPromise = (async () => {
    const url = page.url();
    const title = await page.title().catch(() => '');
    const contentLength = await page.evaluate(
      () => (document.body?.innerText ?? '').length
    ).catch(() => 0);

    // Extract AXTree elements (top 50 for token efficiency)
    const elements = await extractIndexedElements(page, 50);
    const axTreeDigest = formatForLLM(elements);

    return {
      url,
      title,
      contentLength,
      axTreeDigest,
      collectedData: contextKeys,
      lastActionResult: null,
      errorHistory: [] as string[],
    };
  })();

  const timeoutPromise = new Promise<Observation>((resolve) => {
    setTimeout(() => {
      resolve({
        url: page.url(),
        title: '',
        contentLength: 0,
        axTreeDigest: '[Observation timed out after 4000ms]',
        collectedData: contextKeys,
        lastActionResult: null,
        errorHistory: [],
      });
    }, 4000);
  });

  try {
    return await Promise.race([observationPromise, timeoutPromise]);
  } catch (err) {
    console.warn('[Observation] Failed to capture page state:', (err as Error).message);
    return {
      url: 'error',
      title: '',
      contentLength: 0,
      axTreeDigest: '[Failed to read page]',
      collectedData: contextKeys,
      lastActionResult: null,
      errorHistory: [(err as Error).message],
    };
  }
}
