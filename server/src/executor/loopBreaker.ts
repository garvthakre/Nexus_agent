// ─── Loop Breaker — Self-Healing & Failure Recovery ─────────────────────────
//
// Detects when the agent is stuck in a loop (same DOM state, same error)
// and signals the execution engine to change strategy or abort.
//
// P1 FIX: Infinite retry of dead selectors, inability to detect stuck state
// ────────────────────────────────────────────────────────────────────────────

export type LoopAction = 'continue' | 'escalate' | 'abort';

export class LoopBreaker {
  private domHashes: string[] = [];
  private errorCounts = new Map<string, number>();
  private consecutiveFailures = 0;
  private totalActions = 0;

  // ── DOM Hash Check ──────────────────────────────────────────────────────

  /**
   * Compute a hash of the visible page content.
   * If the last 3 hashes are identical, the page hasn't changed — we're stuck.
   */
  async checkForLoop(page: import('playwright').Page): Promise<LoopAction> {
    const hash = await page.evaluate(() => {
      const text = (document.body?.innerText ?? '').slice(0, 2000);
      // Simple djb2 hash
      let h = 5381;
      for (let i = 0; i < text.length; i++) {
        h = ((h << 5) + h + text.charCodeAt(i)) | 0;
      }
      return h.toString(36);
    }).catch(() => 'error');

    this.domHashes.push(hash);

    // Keep only the last 10 hashes to limit memory
    if (this.domHashes.length > 10) {
      this.domHashes = this.domHashes.slice(-10);
    }

    // If last 3 DOM hashes are identical → stuck
    if (this.domHashes.length >= 3) {
      const last3 = this.domHashes.slice(-3);
      if (last3.every(h => h === last3[0])) {
        console.warn('[LoopBreaker] DOM stuck — 3 identical hashes detected');
        return 'escalate';
      }
    }

    // If last 5 hashes alternate between only 2 values → oscillating
    if (this.domHashes.length >= 5) {
      const last5 = this.domHashes.slice(-5);
      const unique = new Set(last5);
      if (unique.size <= 2) {
        console.warn('[LoopBreaker] DOM oscillating — only 2 unique states in last 5 actions');
        return 'escalate';
      }
    }

    return 'continue';
  }

  // ── Error Tracking ──────────────────────────────────────────────────────

  /**
   * Record an error and check if we've seen it before.
   * - Same error 2× → 'escalate' (try different approach)
   * - Same error 3× → 'abort' (give up on this goal)
   * - 5 consecutive failures → 'abort'
   */
  recordError(error: string): LoopAction {
    const normalized = this.normalizeError(error);
    const count = (this.errorCounts.get(normalized) ?? 0) + 1;
    this.errorCounts.set(normalized, count);
    this.consecutiveFailures++;
    this.totalActions++;

    console.log(
      `[LoopBreaker] Error #${count} (consecutive: ${this.consecutiveFailures}): "${normalized.slice(0, 80)}"`
    );

    if (count >= 3) {
      console.warn(`[LoopBreaker] ABORT — same error 3×: "${normalized.slice(0, 80)}"`);
      return 'abort';
    }
    if (this.consecutiveFailures >= 5) {
      console.warn(`[LoopBreaker] ABORT — 5 consecutive failures`);
      return 'abort';
    }
    if (count >= 2) {
      console.warn(`[LoopBreaker] ESCALATE — same error 2×: "${normalized.slice(0, 80)}"`);
      return 'escalate';
    }
    return 'continue';
  }

  /** Record a successful action — resets consecutive failure counter. */
  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.totalActions++;
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────

  /** Reset all state for a new execution run. */
  reset(): void {
    this.domHashes = [];
    this.errorCounts.clear();
    this.consecutiveFailures = 0;
    this.totalActions = 0;
  }

  /** Return a summary for diagnostics / logging. */
  getStatus(): {
    domHashCount: number;
    errorCounts: Record<string, number>;
    consecutiveFailures: number;
    totalActions: number;
  } {
    const errorObj: Record<string, number> = {};
    for (const [k, v] of this.errorCounts.entries()) {
      errorObj[k.slice(0, 100)] = v;
    }
    return {
      domHashCount: this.domHashes.length,
      errorCounts: errorObj,
      consecutiveFailures: this.consecutiveFailures,
      totalActions: this.totalActions,
    };
  }

  // ── Internals ───────────────────────────────────────────────────────────

  /** Normalize an error message for deduplication. */
  private normalizeError(error: string): string {
    // Preserve domain in URL to distinguish errors on different sites
    let normalized = error.replace(/https?:\/\/([^\s\/"':]+)[^\s"']*/g, '<URL:$1>');
    // If no domain was matched but raw URL exists
    normalized = normalized.replace(/https?:\/\/[^\s"']+/g, '<URL>');
    return normalized
      .replace(/\d+/g, '<N>')                       // Strip numbers
      .replace(/\s+/g, ' ')                         // Collapse whitespace
      .trim()
      .slice(0, 200);
  }
}
