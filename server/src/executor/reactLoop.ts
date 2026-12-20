// ─── ReAct Execution Loop — Dynamic Observe → Reason → Act → Verify ────────
//
// Replaces the rigid for-loop in executionService.ts with an interleaved
// observation-action cycle. After each step, the LLM receives a live
// observation of the page state and decides the next action.
//
// P0 FIX: Static Plan-Once-Execute-Blindly architecture
// ────────────────────────────────────────────────────────────────────────────

import OpenAI from 'openai';
import { ExecutionContext, VariableResolutionError } from './executionContext';
import { LoopBreaker, LoopAction } from './loopBreaker';
import { capturePageObservation, Observation } from './axTreeGrounding';
import { executeStep, getLivePage } from './stepExecutor';
import { getProviderKey } from '../ai/providerCredentials';
import {
  PlanStep,
  StepResult,
  Session,
  StepExecutionResult,
  WsMessage,
} from '../types';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ReActDecision {
  type: 'execute_next' | 'modify_step' | 'insert_step' | 'done' | 'give_up';
  step?: PlanStep;
  reason: string;
  skipToStep?: number;
}

export interface ReactLoopResult {
  results: StepExecutionResult[];
  totalFailed: number;
  completed: boolean;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const MAX_REACT_ITERATIONS = 30;
const REACT_LLM_TIMEOUT = 15_000;

// ─── ReAct System Prompt ──────────────────────────────────────────────────────

function buildReActSystemPrompt(): string {
  return `You are an execution controller for an AI automation agent. You observe the current state of the browser and the data collected so far, then decide the next action.

You MUST respond with a valid JSON object matching this schema:
{
  "type": "execute_next",
  "reason": "Brief explanation of your decision",
  "step": {
    "step_number": 1,
    "capability": "browser_click",
    "parameters": {},
    "description": "description",
    "safety_risk": "low"
  }
}

The "type" field must be one of: "execute_next", "modify_step", "insert_step", "done", "give_up".
If type is "execute_next", "done", or "give_up", the "step" field can be omitted or null.
If all required data has been collected or saved, return type "done".

Available capabilities for "step":
- browser_open, browser_click, browser_fill, browser_read_page, browser_extract_results
- create_file, create_excel, run_shell_command

CRITICAL RULES:
1. Always output valid JSON only. Never write markdown or code blocks.
2. In "modify_step" or "insert_step", provide a valid "step" object with capability and parameters.`;
}

// ─── LLM Caller ───────────────────────────────────────────────────────────────

async function callReasoningLLM(
  systemPrompt: string,
  userPrompt: string,
  userId?: string,
): Promise<string> {
  const provider = (process.env.AI_PROVIDER ?? 'groq').toLowerCase();
  const apiKey = await getProviderKey(provider, userId);

  // Wrap LLM call with a hard timeout so it never hangs indefinitely
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REACT_LLM_TIMEOUT);

  try {
    if (provider === 'groq') {
      const client = new OpenAI({
        apiKey,
        baseURL: 'https://api.groq.com/openai/v1',
      });
      try {
        const response = await client.chat.completions.create(
          {
            model: process.env.GROQ_MODEL ?? 'llama-3.3-70b-versatile',
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.1,
            max_tokens: 1500,
            response_format: { type: 'json_object' },
          },
          { signal: controller.signal }
        );
        return response.choices[0].message.content ?? '{}';
      } catch (groqErr: unknown) {
        const msg = (groqErr as Error).message ?? '';
        // If Groq JSON mode rejects with 400, retry once without response_format and parse JSON manually
        if (msg.includes('400') || msg.toLowerCase().includes('json')) {
          const fallbackResp = await client.chat.completions.create(
            {
              model: process.env.GROQ_MODEL ?? 'llama-3.3-70b-versatile',
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: `${userPrompt}\n\nIMPORTANT: Return ONLY a raw JSON object starting with { and ending with }.` },
              ],
              temperature: 0.1,
              max_tokens: 1500,
            },
            { signal: controller.signal }
          );
          return fallbackResp.choices[0].message.content ?? '{}';
        }
        throw groqErr;
      }
    } else if (provider === 'openai') {
      const client = new OpenAI({ apiKey });
      const response = await client.chat.completions.create(
        {
          model: process.env.OPENAI_MODEL ?? 'gpt-4o',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.1,
          max_tokens: 1500,
          response_format: { type: 'json_object' },
        },
        { signal: controller.signal }
      );
      return response.choices[0].message.content ?? '{}';
    } else if (provider === 'anthropic') {
      const Anthropic = (await import('@anthropic-ai/sdk')).default;
      const client = new Anthropic({ apiKey });
      const response = await client.messages.create(
        {
          model: process.env.ANTHROPIC_MODEL ?? 'claude-opus-4-6',
          max_tokens: 1500,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        },
        { signal: controller.signal }
      );
      const block = response.content[0];
      if (block.type !== 'text') return '{}';
      return block.text;
    }
  } finally {
    clearTimeout(timeoutId);
  }

  throw new Error(`Unknown AI_PROVIDER: ${provider}`);
}

// ─── Reason Next Action ───────────────────────────────────────────────────────

async function reasonNextAction(
  goal: string,
  observation: Observation,
  remainingSteps: PlanStep[],
  context: ExecutionContext,
  userId?: string,
): Promise<ReActDecision> {
  const collectedSummary = context.keys().length > 0
    ? `Collected data keys: ${context.keys().join(', ')}`
    : 'No data collected yet.';

  const remainingDesc = remainingSteps.length > 0
    ? remainingSteps.map((s, i) => `  ${i + 1}. [${s.capability}] ${s.description}`).join('\n')
    : '  (No remaining planned steps)';

  const errorSection = observation.errorHistory.length > 0
    ? `\nERROR_HISTORY (most recent):\n${observation.errorHistory.slice(-5).map(e => `  - ${e}`).join('\n')}`
    : '';

  const userPrompt = [
    `GOAL: ${goal}`,
    '',
    `OBSERVATION:`,
    `  URL: ${observation.url}`,
    `  Title: "${observation.title}"`,
    `  Content length: ${observation.contentLength} chars`,
    `  ${collectedSummary}`,
    '',
    `ACCESSIBILITY TREE (interactive elements on current page):`,
    observation.axTreeDigest.slice(0, 2000),
    '',
    `REMAINING_PLAN:`,
    remainingDesc,
    errorSection,
    '',
    `What should I do next? Respond with a JSON object containing "type", "reason", and optionally "step".`,
  ].join('\n');

  try {
    const systemPrompt = buildReActSystemPrompt();
    const raw = await callReasoningLLM(systemPrompt, userPrompt, userId);

    // Parse JSON (extract first balanced JSON object if LLM included surrounding prose/fences)
    let cleaned = raw
      .replace(/^```(?:json)?\n?/m, '')
      .replace(/\n?```$/m, '')
      .trim();

    if (!cleaned.startsWith('{')) {
      const firstBrace = cleaned.indexOf('{');
      const lastBrace = cleaned.lastIndexOf('}');
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        cleaned = cleaned.slice(firstBrace, lastBrace + 1);
      }
    }

    const parsed = JSON.parse(cleaned) as ReActDecision;

    // Validate decision type
    const validTypes = ['execute_next', 'modify_step', 'insert_step', 'done', 'give_up'];
    if (!validTypes.includes(parsed.type)) {
      console.warn(`[ReAct] Invalid decision type "${parsed.type}" — defaulting to execute_next`);
      return { type: 'execute_next', reason: 'Invalid LLM response — proceeding with plan' };
    }

    console.log(`[ReAct] Decision: ${parsed.type} — ${parsed.reason?.slice(0, 100)}`);
    return parsed;
  } catch (err) {
    console.warn('[ReAct] LLM reasoning failed:', (err as Error).message);
    // Default: proceed with next planned step
    return {
      type: remainingSteps.length > 0 ? 'execute_next' : 'done',
      reason: `LLM reasoning unavailable — ${remainingSteps.length > 0 ? 'proceeding with plan' : 'no steps remaining'}`,
    };
  }
}

// ─── Resolve Step Parameters ──────────────────────────────────────────────────

function resolveValue(val: unknown, context: ExecutionContext): unknown {
  if (typeof val === 'string') {
    if (val.includes('{{') || val.includes('${')) {
      return context.resolve(val);
    }
    return val;
  }
  if (Array.isArray(val)) {
    return val.map(item => resolveValue(item, context));
  }
  if (val && typeof val === 'object') {
    const res: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      res[k] = resolveValue(v, context);
    }
    return res;
  }
  return val;
}

function resolveStepParams(step: PlanStep, context: ExecutionContext): PlanStep {
  const resolved: PlanStep = {
    ...step,
    parameters: { ...step.parameters },
  };

  const isExcelStep = step.capability === 'create_excel' || step.capability === 'append_excel_rows' || step.capability === 'upsert_excel_rows';

  // Resolve all parameters (strings, arrays, nested objects) through execution context.
  // For Excel steps with partial collected data, let createExcelCapability handle per-cell fallback.
  for (const [key, value] of Object.entries(resolved.parameters)) {
    if (isExcelStep && context.keys().length > 0 && (key === 'rows' || key === 'headers' || key === 'columns' || key === 'content')) {
      continue;
    }
    (resolved.parameters as any)[key] = resolveValue(value, context);
  }

  return resolved;
}

// ─── Main ReAct Execution Loop ────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

export async function reactExecutionLoop(
  goal: string,
  session: Session,
  context: ExecutionContext,
  broadcast: (msg: WsMessage) => void,
  loopBreaker: LoopBreaker,
): Promise<ReactLoopResult> {
  const { plan } = session;
  const results: StepExecutionResult[] = [];
  let totalFailed = 0;
  let planIndex = 0;
  let completed = false;

  const errorHistory: string[] = [];

  console.log(`[ReAct] Starting execution loop for: "${goal.slice(0, 100)}"`);
  console.log(`[ReAct] Initial plan has ${plan.steps.length} steps`);

  for (let iteration = 0; iteration < MAX_REACT_ITERATIONS; iteration++) {
    if (session.stopped) break;

    console.log(`[ReAct] --- Iteration ${iteration + 1}/${MAX_REACT_ITERATIONS} (plan index: ${planIndex}/${plan.steps.length}) ---`);

    // ── 1. OBSERVE: Capture current page state ──────────────────────────
    const page = getLivePage();
    const observation = await capturePageObservation(page, context.keys());
    observation.errorHistory = [...errorHistory];

    // ── 2. Get remaining steps ──────────────────────────────────────────
    const remainingSteps = plan.steps.slice(planIndex);

    // ── 3. REASON: Ask LLM what to do next ──────────────────────────────
    // Only call the reasoning LLM every step to decide (this is the key
    // architectural change from static plan execution)
    let decision: ReActDecision;

    // For the first step and every 3rd step, or if there were errors,
    // ask the LLM for a decision. Otherwise just execute_next to save tokens.
    const shouldReason =
      iteration === 0 ||
      iteration % 3 === 0 ||
      errorHistory.length > 0 ||
      remainingSteps.length === 0;

    if (shouldReason && remainingSteps.length > 0) {
      decision = await reasonNextAction(
        goal, observation, remainingSteps, context, session.userId
      );
    } else if (remainingSteps.length === 0) {
      // No more planned steps — ask LLM if we're done
      decision = await reasonNextAction(
        goal, observation, remainingSteps, context, session.userId
      );
    } else {
      // Default: execute next step
      decision = { type: 'execute_next', reason: 'Proceeding with planned step' };
    }

    // ── 4. ACT based on decision ────────────────────────────────────────

    if (decision.type === 'done') {
      console.log(`[ReAct] ✓ Goal achieved: ${decision.reason}`);
      completed = true;
      break;
    }

    if (decision.type === 'give_up') {
      console.log(`[ReAct] ✗ Giving up: ${decision.reason}`);
      completed = false;
      break;
    }

    // Determine which step to execute
    let stepToExecute: PlanStep | undefined;

    switch (decision.type) {
      case 'execute_next':
        if (planIndex >= plan.steps.length) {
          console.log('[ReAct] No more planned steps — marking as done');
          completed = true;
          break;
        }
        stepToExecute = plan.steps[planIndex];
        planIndex++;
        break;

      case 'modify_step':
        if (decision.step) {
          stepToExecute = {
            ...decision.step,
            step_number: planIndex + 1,
          };
        } else if (planIndex < plan.steps.length) {
          stepToExecute = plan.steps[planIndex];
        } else {
          continue;
        }
        planIndex++;
        break;

      case 'insert_step':
        if (decision.step) {
          stepToExecute = {
            ...decision.step,
            step_number: planIndex + 1,
          };
        } else {
          continue;
        }
        // Don't advance planIndex — the inserted step is extra
        break;

      default:
        continue;
    }

    if (completed || !stepToExecute) break;

    // ── 5. RESOLVE variables in step parameters ─────────────────────────
    let resolvedStep: PlanStep;
    try {
      resolvedStep = resolveStepParams(stepToExecute, context);
    } catch (err) {
      if (err instanceof VariableResolutionError) {
        const errorMsg = `Cannot execute step ${stepToExecute.step_number}: ${err.message}`;
        console.warn(`[ReAct] ${errorMsg}`);
        broadcast({
          type: 'step_error',
          sessionId: session.sessionId,
          stepNumber: stepToExecute.step_number,
          error: errorMsg,
        });
        results.push({
          stepNumber: stepToExecute.step_number,
          success: false,
          error: errorMsg,
        });
        totalFailed++;
        errorHistory.push(errorMsg);

        // Don't loop on the same unresolvable step — the LLM will
        // reason about the missing variable on the next iteration
        continue;
      }
      throw err;
    }

    // ── 6. EXECUTE the step ─────────────────────────────────────────────
    session.currentStep = resolvedStep.step_number;

    broadcast({
      type: 'step_start',
      sessionId: session.sessionId,
      stepNumber: resolvedStep.step_number,
      step: resolvedStep,
    });

    const stepStartTime = Date.now();

    try {
      const result = await executeStep(resolvedStep, session.userId);
      const duration = Date.now() - stepStartTime;

      results.push({
        stepNumber: resolvedStep.step_number,
        success: true,
        result,
        duration,
      });

      broadcast({
        type: 'step_complete',
        sessionId: session.sessionId,
        stepNumber: resolvedStep.step_number,
        result,
        duration,
      });

      // Store result in context if the step has a variable_name
      if (resolvedStep.parameters.variable_name && result) {
        const varName = resolvedStep.parameters.variable_name;
        if (result.summary) context.set(varName, result.summary as string);
        if (result.url) context.set(`${varName}_url`, result.url as string);
        if (result.title) context.set(`${varName}_title`, result.title as string);
        if (result.path) context.set(`${varName}_path`, result.path as string);
      }

      // Record success for loop breaker
      loopBreaker.recordSuccess();

      // Clear error history on success
      if (errorHistory.length > 0) {
        errorHistory.length = 0;
      }

      console.log(
        `[ReAct] Step ${resolvedStep.step_number} ✓ (${duration}ms): ${resolvedStep.description?.slice(0, 80)}`
      );

    } catch (err: unknown) {
      const errorMsg = (err as Error).message;
      const duration = Date.now() - stepStartTime;

      results.push({
        stepNumber: resolvedStep.step_number,
        success: false,
        error: errorMsg,
        duration,
      });

      broadcast({
        type: 'step_error',
        sessionId: session.sessionId,
        stepNumber: resolvedStep.step_number,
        error: errorMsg,
      });

      totalFailed++;
      errorHistory.push(errorMsg.slice(0, 300));

      // Keep only last 5 errors
      if (errorHistory.length > 5) {
        errorHistory.splice(0, errorHistory.length - 5);
      }

      console.warn(
        `[ReAct] Step ${resolvedStep.step_number} ✗ (${duration}ms): ${errorMsg.slice(0, 100)}`
      );

      // ── 7. VERIFY: Check loop breaker ─────────────────────────────────
      const errorAction = loopBreaker.recordError(errorMsg);

      if (errorAction === 'abort') {
        // If we have remaining steps that can save or compile data (like Excel creation, file saving),
        // don't immediately crash the whole loop. Check if remaining steps include a report/excel generation step.
        const remainingPlanned = plan.steps.slice(planIndex);
        const hasFinishingStep = remainingPlanned.some(s =>
          ['create_excel', 'append_excel_rows', 'upsert_excel_rows'].includes(s.capability) ||
          s.capability === 'create_file' ||
          s.capability === 'run_shell_command'
        );

        if (hasFinishingStep && context.keys().length > 0) {
          console.warn('[ReAct] LoopBreaker triggered ABORT on intermediate step, but collected data exists. Attempting to skip to output generation.');
          errorHistory.push('[ABORT_SKIPPED] Skipped further article browsing due to repetitive failures. Proceeding to report/excel generation.');
          // Skip intermediate browser steps to jump directly to file creation / excel step
          const nextFinishingIndex = plan.steps.findIndex((s, idx) =>
            idx >= planIndex && (
              ['create_excel', 'append_excel_rows', 'upsert_excel_rows'].includes(s.capability) ||
              s.capability === 'create_file' ||
              s.capability === 'run_shell_command'
            )
          );
          if (nextFinishingIndex !== -1) {
            planIndex = nextFinishingIndex;
            continue;
          }
        }

        console.warn('[ReAct] LoopBreaker says ABORT — stopping execution');
        errorHistory.push('[ABORT] Loop breaker triggered — too many identical failures');
        break;
      }

      if (errorAction === 'escalate') {
        errorHistory.push('[ESCALATE] Must use a completely different approach');
      }

      // Check DOM-level loop
      if (page) {
        const domAction = await loopBreaker.checkForLoop(page);
        if (domAction === 'escalate') {
          errorHistory.push('[LOOP DETECTED] Page state has not changed — try a different action');
        }
        if (domAction === 'abort') {
          console.warn('[ReAct] LoopBreaker DOM check says ABORT');
          break;
        }
      }
    }

    await sleep(300); // Brief pause between actions
  }

  console.log(
    `[ReAct] Loop finished — ${results.length} steps, ${totalFailed} failed, completed: ${completed}`
  );

  return { results, totalFailed, completed };
}
