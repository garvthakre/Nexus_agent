// ─── Execution Context — Typed Runtime State Container ─────────────────────────
//
// Replaces the flat `articleStore: Record<string, string>` with a validated
// state graph that NEVER silently passes unresolved {{variables}} through.
//
// P0 FIX: Variable interpolation failures (8 of 55 executions)
// ────────────────────────────────────────────────────────────────────────────────

// ─── Custom Error ─────────────────────────────────────────────────────────────

export class VariableResolutionError extends Error {
  public readonly missingKeys: string[];

  constructor(missingKeys: string[], template?: string) {
    const msg = template
      ? `Cannot resolve template: missing variables [${missingKeys.join(', ')}] in "${template.slice(0, 120)}"`
      : `Missing variables: [${missingKeys.join(', ')}]`;
    super(msg);
    this.name = 'VariableResolutionError';
    this.missingKeys = missingKeys;
  }
}

// ─── Execution Context ───────────────────────────────────────────────────────

export class ExecutionContext {
  private store: Map<string, string> = new Map();

  // ── Storage ──────────────────────────────────────────────────────────────

  /** Store a value. Key must be a non-empty string. */
  set(key: string, value: string): void {
    const trimmed = key.trim();
    if (!trimmed) throw new Error('ExecutionContext.set: key cannot be empty');
    this.store.set(trimmed, value);
    console.log(`[ExecutionContext] SET "${trimmed}" (${value.length} chars)`);
  }

  /** Retrieve a value. Throws VariableResolutionError if key doesn't exist. */
  get(key: string): string {
    const trimmed = key.trim();
    const val = this.store.get(trimmed);
    if (val === undefined) {
      throw new VariableResolutionError([trimmed]);
    }
    return val;
  }

  /** Check if a key exists. */
  has(key: string): boolean {
    return this.store.has(key.trim());
  }

  /** Return all stored keys. */
  keys(): string[] {
    return [...this.store.keys()];
  }

  /** Reset all state between sessions. */
  clear(): void {
    this.store.clear();
    console.log('[ExecutionContext] CLEARED');
  }

  /** Return a plain object snapshot for serialization / LLM context. */
  snapshot(): Record<string, string> {
    const obj: Record<string, string> = {};
    for (const [k, v] of this.store.entries()) {
      obj[k] = v;
    }
    return obj;
  }

  /** Number of stored entries. */
  get size(): number {
    return this.store.size;
  }

  // ── Template Resolution (THE critical fix) ───────────────────────────────

  /**
   * Resolve ALL {{key}} patterns in a template string.
   *
   * HARD FAIL: If ANY referenced key is missing, throws VariableResolutionError
   * listing EVERY missing key — BEFORE any replacement is performed.
   * This prevents the catastrophic %7B%7Bresults_0_url%7D%7D bug.
   *
   * Supports up to 3 passes of nested resolution (a resolved value
   * might itself contain {{other_key}}).
   */
  resolve(template: string): string {
    // Support both {{key}} and ${key} syntax from LLM outputs
    const TEMPLATE_RE = /(?:\{\{|\$\{)([^}]+)\}\}/g;
    const MAX_PASSES = 3;
    let result = template;

    for (let pass = 0; pass < MAX_PASSES; pass++) {
      // 1. Collect ALL referenced keys in this pass
      const referencedKeys: string[] = [];
      let match: RegExpExecArray | null;
      const re = new RegExp(TEMPLATE_RE.source, TEMPLATE_RE.flags);

      while ((match = re.exec(result)) !== null) {
        referencedKeys.push(match[1].trim());
      }

      // No templates found — we're done
      if (referencedKeys.length === 0) break;

      // 2. Check ALL keys exist BEFORE replacing any
      const missingKeys = referencedKeys.filter(k => !this.store.has(k));
      if (missingKeys.length > 0) {
        throw new VariableResolutionError([...new Set(missingKeys)], template);
      }

      // 3. All verified — perform replacements
      result = result.replace(TEMPLATE_RE, (_match, key) => {
        return this.store.get(key.trim())!;
      });
    }

    return result;
  }

  /**
   * Like resolve(), but returns null instead of throwing when variables
   * are missing. For non-critical uses (logging, diagnostics).
   */
  resolveOrNull(template: string): string | null {
    try {
      return this.resolve(template);
    } catch (err) {
      if (err instanceof VariableResolutionError) {
        console.warn(
          `[ExecutionContext] resolveOrNull: missing [${err.missingKeys.join(', ')}]`
        );
        return null;
      }
      throw err;
    }
  }

  // ── Backward Compatibility ──────────────────────────────────────────────

  /**
   * Returns a proxy that looks like `Record<string, string>` but delegates
   * to get/set on this context. For backward compatibility with code that
   * still reads `articleStore[key]`.
   */
  getArticleStoreProxy(): Record<string, string> {
    const ctx = this;
    return new Proxy({} as Record<string, string>, {
      get(_target, prop: string) {
        return ctx.store.get(prop);
      },
      set(_target, prop: string, value: string) {
        ctx.set(prop, value);
        return true;
      },
      has(_target, prop: string) {
        return ctx.store.has(prop);
      },
      ownKeys() {
        return [...ctx.store.keys()];
      },
      getOwnPropertyDescriptor(_target, prop: string) {
        if (ctx.store.has(prop)) {
          return {
            configurable: true,
            enumerable: true,
            writable: true,
            value: ctx.store.get(prop),
          };
        }
        return undefined;
      },
      deleteProperty(_target, prop: string) {
        ctx.store.delete(prop);
        return true;
      },
    });
  }

  // ── Bulk Import (for migration from old articleStore) ────────────────────

  /** Import all entries from a plain object. */
  importFrom(obj: Record<string, string>): void {
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string') {
        this.store.set(k, v);
      }
    }
  }
}

// ─── Singleton Instance ──────────────────────────────────────────────────────

let _instance: ExecutionContext = new ExecutionContext();

export function getExecutionContext(): ExecutionContext {
  return _instance;
}

export function resetExecutionContext(): void {
  _instance.clear();
}
