import { tryAutoFixBeforeRetry } from '../utils/autoFix';
import { replanFromStep } from '../ai/planner';
import { executeStep, getLivePage } from '../executor/stepExecutor';
import { logExecution } from '../utils/Executionlogger';
import { appendMemory } from '../utils/memory';
import { broadcast as broadcastToUser } from './websocketService';
import { sleep } from './workarounds';
import {
  Session,
  StepExecutionResult,
  PlanStep,
  WsMessage,
} from '../types';
import { markUrlBlocked, getBlockedUrls, isUrlBlocked } from '../executor/blockedUrlTracker';
import { logStep, saveSession } from './sessionService';
import { createTraceRecord, appendTraceStep } from './traceService';
import { dispatchWebhook } from './webhookService';
import { getExecutionContext, resetExecutionContext, VariableResolutionError } from '../executor/executionContext';
import { LoopBreaker } from '../executor/loopBreaker';
import { reactExecutionLoop } from '../executor/reactLoop';
import { addMessage, upsertBrowserArtifact, upsertFileArtifact, upsertSpreadsheetArtifact } from './conversationService';

// ─── Constants ────────────────────────────────────────────────────────────────

const MAX_RETRIES = 2;

// ─── Main Execution Loop ─────────────────────────────────────────────────────

export async function executeAllSteps(sessionId: string, session: Session): Promise<void> {
  const broadcast = (message: WsMessage): void => broadcastToUser(message, session.userId);
  const { plan } = session;
  const summary = plan.summary ?? plan.intent ?? 'Execution plan';
  const intent = plan.intent ?? 'untitled task';
  const startTime = Date.now();

  // Reset execution context state for clean session isolation
  resetExecutionContext();
  const context = getExecutionContext();
  const loopBreaker = new LoopBreaker();

  const traceId = await createTraceRecord({
    userId: session.userId,
    sessionId,
    prompt: summary,
    summary,
    status: 'running',
    provider: process.env.AI_PROVIDER ?? 'groq',
    totalSteps: plan.steps.length,
    successfulSteps: 0,
    failedSteps: 0,
    totalTokens: 0,
    llmLatencyMs: 0,
    executionLatencyMs: 0,
    metadata: { sessionId },
  });

  await dispatchWebhook('execution.started', { sessionId, traceId, summary, stepCount: plan.steps.length }, session.userId);

  let results: StepExecutionResult[] = [];
  let totalFailed = 0;

  // Notify clients immediately (for both ReAct and sequential execution modes)
  broadcast({ type: 'execution_start', sessionId, totalSteps: plan.steps.length });

  // Check if ReAct execution mode is enabled (default: true)
  const useReAct = process.env.NEXUS_REACT_LOOP !== 'false';

  if (useReAct) {
    console.log(`[ExecutionService] Running Dynamic ReAct Observation-Action Loop`);
    const reactOutcome = await reactExecutionLoop(summary, session, context, broadcast, loopBreaker);
    results = reactOutcome.results;
    totalFailed = reactOutcome.totalFailed;
  } else {
    console.log(`[ExecutionService] Running Standard Sequential Execution Loop with ExecutionContext`);
    // Fallback sequential execution with strict variable resolution & LoopBreaker
    for (let i = 0; i < plan.steps.length; i++) {
      if (session.stopped) break;

      const rawStep = plan.steps[i];
      session.currentStep = i + 1;
      await saveSession(session);

      // Strict variable resolution before starting step
      let step: PlanStep;
      try {
        step = {
          ...rawStep,
          parameters: { ...rawStep.parameters },
        };
        for (const [k, v] of Object.entries(step.parameters)) {
          if (typeof v === 'string' && v.includes('{{')) {
            (step.parameters as any)[k] = context.resolve(v);
          }
        }
      } catch (resErr) {
        if (resErr instanceof VariableResolutionError) {
          const errMessage = `Variable resolution failed: ${resErr.message}`;
          broadcast({ type: 'step_error', sessionId, stepNumber: rawStep.step_number, error: errMessage });
          results.push({ stepNumber: rawStep.step_number, success: false, error: errMessage });
          totalFailed++;
          continue;
        }
        throw resErr;
      }

      broadcast({ type: 'step_start', sessionId, stepNumber: step.step_number, step });

      if (step.safety_risk === 'high') {
        broadcast({
          type:       'safety_check',
          sessionId,
          stepNumber: step.step_number,
          message:    `High-risk step: ${step.description}`,
        });
        await sleep(1000);
      }

      if (step.capability === 'browser_open' && step.parameters?.url) {
        const checkUrl = step.parameters.url;
        if (isUrlBlocked(checkUrl)) {
          console.log(`[Server] Skipping known bot-blocked URL: ${checkUrl}`);
          broadcast({
            type: 'safety_check',
            sessionId,
            stepNumber: step.step_number,
            message: `Skipping bot-blocked URL: ${checkUrl}`,
          });
          results.push({
            stepNumber: step.step_number,
            success: false,
            error: `Skipped — URL is bot-blocked this session: ${checkUrl}`,
          });
          totalFailed++;
          continue;
        }
      }

      let lastError = '';
      let succeeded = false;

      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        if (session.stopped) break;

        if (attempt > 0) {
          const fixApplied = await tryAutoFixBeforeRetry(step, lastError, broadcast);

          if (fixApplied) {
            broadcast({
              type: 'planning',
              message: `✓ Auto-fix applied (attempt ${attempt + 1}): ${fixApplied}`,
            });
          } else {
            broadcast({
              type: 'safety_check',
              sessionId,
              stepNumber: step.step_number,
              message: `Retrying step ${step.step_number} (attempt ${attempt + 1}/${MAX_RETRIES + 1}) — no auto-fix found...`,
            });
          }

          if (
            lastError.toLowerCase().includes('bot detection') ||
            lastError.toLowerCase().includes('bot_detection') ||
            lastError.toLowerCase().includes('just a moment')
          ) {
            console.log(`[Server] Bot detection confirmed on attempt ${attempt + 1} — not retrying further`);
            break;
          }

          await sleep(1500 * attempt);
        }

        const stepStartTime = Date.now();

        try {
          const result = await executeStep(step, session.userId);
          const duration = Date.now() - stepStartTime;

          results.push({ stepNumber: step.step_number, success: true, result, duration });
          await logStep(sessionId, step.step_number, { status: 'completed', result, durationMs: duration });
          broadcast({ type: 'step_complete', sessionId, stepNumber: step.step_number, result, duration });
          succeeded = true;
          loopBreaker.recordSuccess();
          break;
        } catch (err: unknown) {
          lastError = (err as Error).message;
          console.warn(`[Executor] Step ${step.step_number} attempt ${attempt + 1} failed:`, lastError);

          if (
            lastError.toLowerCase().includes('bot detection') ||
            lastError.toLowerCase().includes('bot_detection')
          ) {
            const urlMatch = lastError.match(/Bot detection active on (https?:\/\/[^\s]+)/);
            const blockedUrl = urlMatch ? urlMatch[1] : (step.parameters?.url ?? '');
            if (blockedUrl) {
              markUrlBlocked(blockedUrl);
              broadcast({
                type: 'safety_check',
                sessionId,
                stepNumber: step.step_number,
                message: `Bot-blocked URL registered: ${new URL(blockedUrl).hostname} — will skip in future steps`,
              });
            }
            break;
          }
        }
      }

      if (!succeeded) {
        broadcast({ type: 'step_error', sessionId, stepNumber: step.step_number, error: lastError });
        results.push({ stepNumber: step.step_number, success: false, error: lastError });
        await logStep(sessionId, step.step_number, { status: 'failed', error: lastError });
        totalFailed++;

        const loopAction = loopBreaker.recordError(lastError);
        if (loopAction === 'abort') {
          console.warn('[ExecutionService] LoopBreaker triggered abort — stopping execution');
          break;
        }

        const isLastStep = i >= plan.steps.length - 1;

        if (!isLastStep) {
          const livePage = getLivePage();

          if (livePage) {
            try {
              const pageUrl = livePage.url();
              const pageTitle = await livePage.title().catch(() => '');

              const completedSteps = plan.steps.slice(0, i).map((s) => ({
                description: s.description,
                capability:  s.capability,
              }));

              const remainingGoal = plan.steps
                .slice(i + 1)
                .map((s) => s.description)
                .join('; ');

              broadcast({
                type: 'planning',
                message: `Step ${step.step_number} failed — re-planning from current page...`,
              });

              const currentBlockedUrls = getBlockedUrls();

              const newPlan = await replanFromStep(
                summary,
                completedSteps,
                step,
                lastError,
                pageUrl,
                pageTitle,
                remainingGoal,
                currentBlockedUrls,
                session.userId,
              );

              if (newPlan && newPlan.steps.length > 0) {
                const numberedNewSteps = newPlan.steps.map((s, idx) => ({
                  ...s,
                  step_number: step.step_number + idx + 1,
                }));

                plan.steps.splice(i + 1, plan.steps.length - (i + 1), ...numberedNewSteps);

                broadcast({ type: 'plan_ready', sessionId, plan });
                broadcast({
                  type: 'planning',
                  message: `Re-planned: ${newPlan.steps.length} new step${newPlan.steps.length !== 1 ? 's' : ''} generated`,
                });
              }
            } catch (replanErr) {
              console.warn('[Server] Re-planning threw an error:', (replanErr as Error).message);
            }
          }
        }

        await sleep(500);
      }

      await sleep(300);
    }
  }

  if (!session.stopped) {
    const successCount = results.filter((r) => r.success).length;
    const totalDuration = Date.now() - startTime;
    const overallSuccess = totalFailed < results.length / 2;
    session.status = totalFailed === results.length ? 'failed' : 'completed';
    await saveSession(session);

    await logExecution({
      timestamp:      new Date().toISOString(),
      sessionId,
      prompt:         summary,
      intent:         intent,
      provider:       process.env.AI_PROVIDER ?? 'groq',
      totalSteps:     plan.steps.length,
      steps:          results.map((r, idx) => ({
        stepNumber:   r.stepNumber,
        capability:   plan.steps[idx]?.capability ?? 'unknown',
        description:  plan.steps[idx]?.description ?? '',
        success:      r.success,
        errorMessage: r.error,
        durationMs:   r.duration ?? 0,
        retryCount:   0,
        pageUrl:      r.result?.url as string | undefined,
        strategy:     r.result?.strategy as string | undefined,
      })),
      overallSuccess,
      successRate:    results.length > 0
        ? (results.length - totalFailed) / results.length
        : 0,
      durationMs: totalDuration,
    });
    await appendMemory(intent, summary, overallSuccess, plan.steps.length);
    if (session.conversationId) {
      for (const result of results) {
        if (!result.success || !result.result?.path) continue;
        const step = plan.steps.find(candidate => candidate.step_number === result.stepNumber);
        const cap = step?.capability;
        if (cap && ['create_excel', 'append_excel_rows', 'upsert_excel_rows'].includes(cap)) {
          await upsertSpreadsheetArtifact(session.conversationId, {
            path: String(result.result.path),
            sheetName: step.parameters.sheet_name,
            headers: step.parameters.headers ?? step.parameters.columns,
            uniqueKeyColumn: step.parameters.unique_key_column,
            operation: cap === 'create_excel' ? 'created' : cap === 'append_excel_rows' ? 'appended' : 'upserted',
          });
        } else {
          const fileType = cap === 'browser_screenshot' ? 'screenshot' : 'file';
          await upsertFileArtifact(session.conversationId, {
            type: fileType,
            path: String(result.result.path),
            metadata: { capability: cap ?? 'unknown', message: result.result.message },
          });
        }
      }
      const livePage = getLivePage();
      if (livePage) {
        await upsertBrowserArtifact(session.conversationId, {
          url: livePage.url(),
          title: await livePage.title().catch(() => ''),
        });
      }
      await addMessage(
        session.conversationId,
        'assistant',
        `Execution ${session.status}: ${successCount}/${plan.steps.length} steps succeeded.`,
        { kind: 'execution', sessionId, status: session.status, summary: { total: plan.steps.length, success: successCount, failed: totalFailed, duration: totalDuration }, results },
      );
    }
    broadcast({
      type: 'execution_complete',
      sessionId,
      results,
      summary: { total: plan.steps.length, success: successCount, failed: totalFailed, duration: totalDuration },
    });
  } else {
    session.status = 'stopped';
    await saveSession(session);
    if (session.conversationId) {
      await addMessage(session.conversationId, 'assistant', 'Execution stopped by user.', { kind: 'execution', sessionId, status: 'stopped' });
    }
  }
}
