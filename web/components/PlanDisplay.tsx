'use client'
import { useState } from 'react'
import {
  Plan, PlanStep, ReviewResult, ExecutionState,
  Capability, StepStatus, StepResult, ExecutionSummary,
} from '@/types'

const CAP_ICON: Partial<Record<Capability, string>> = {
  open_application: '📱', set_wallpaper: '🖼️', run_shell_command: '💻',
  browser_open: '🌐', browser_fill: '✏️', browser_click: '👆',
  browser_read_page: '📖', browser_extract_results: '⚡',
  browser_wait_for_element: '⏳', browser_get_page_state: '🔍',
  browser_screenshot_analyze: '📸', browser_screenshot: '📷',
  type_text: '⌨️', create_file: '📄', create_folder: '📁',
  create_excel: '📊', excel_write: '📊',
  wait: '⏳', download_file: '⬇️',
  whatsapp_send: '💬', whatsapp_get_chats: '💬', whatsapp_call: '📞',
}

interface Props {
  plan: Plan | null
  executionState: ExecutionState
  onConfirm?: () => void
  onStop?: () => void
  reviewing?: boolean
  review?: ReviewResult | null
  compact?: boolean
  onOpenInspector?: () => void
  autoExecuting?: boolean
}

export default function PlanDisplay({
  plan,
  executionState,
  onConfirm,
  onStop,
  reviewing = false,
  review = null,
  compact = false,
  onOpenInspector,
  autoExecuting = false,
}: Props) {
  const [showJson, setShowJson] = useState(false)
  const [stepsExpanded, setStepsExpanded] = useState(!compact)

  if (!plan) return null

  const { steps } = plan
  const isExec = executionState.status === 'executing'
  const isDone = executionState.status === 'completed'
  const isFail = executionState.status === 'failed'
  const isStopped = executionState.status === 'stopped'
  const done = executionState.completedSteps.length
  const total = steps.length
  const pct = isDone ? 100 : isExec && total ? Math.round((done / total) * 100) : 0

  const getStatus = (n: number): StepStatus => {
    if (executionState.currentStep === n && isExec) return 'running'
    if (executionState.completedSteps.includes(n)) return 'complete'
    if (executionState.failedStep === n) return 'error'
    return 'pending'
  }

  return (
    <div className="flex flex-col gap-3 slide-up-anim">

      {/* Plan header / metadata */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          {plan.intent && (
            <span className="font-mono text-[11px] text-cyan bg-cyan/10 border border-cyan/25 px-2 py-0.5 rounded">
              {plan.intent}
            </span>
          )}
          <span className="text-xs text-muted">
            {total} {total === 1 ? 'step' : 'steps'}
          </span>
          {plan.requires_confirmation && !autoExecuting && (
            <span className="text-[11px] text-amber bg-amber/10 border border-amber/20 px-2 py-0.5 rounded">
              ⚠ Confirmation required
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {compact && (
            <button
              type="button"
              onClick={() => setStepsExpanded((v) => !v)}
              className="text-xs text-muted hover:text-ntext px-2 py-1 rounded hover:bg-s3 transition-colors cursor-pointer"
            >
              {stepsExpanded ? 'Hide steps' : `Show ${total} steps`}
            </button>
          )}
          {!compact && (
            <button
              type="button"
              onClick={() => setShowJson((v) => !v)}
              className="text-xs text-muted hover:text-cyan transition-colors px-2 py-1 rounded hover:bg-s2 cursor-pointer"
            >
              {showJson ? 'Timeline' : 'JSON'}
            </button>
          )}
          {compact && onOpenInspector && (
            <button
              type="button"
              onClick={onOpenInspector}
              className="text-xs text-cyan hover:text-ntext px-2 py-1 rounded hover:bg-s3 transition-colors cursor-pointer"
            >
              Inspect →
            </button>
          )}
        </div>
      </div>

      {/* Live Progress Bar */}
      {(isExec || isDone || isFail || isStopped) && (
        <div className={`bg-s2/90 rounded-lg p-3 border ${isDone ? 'border-green/25' : isFail ? 'border-red/25' : 'border-border2'}`}>
          <div className="flex items-center justify-between mb-1.5">
            <span className={`text-xs font-medium ${isDone ? 'text-green' : isFail ? 'text-red' : isStopped ? 'text-amber' : 'text-cyan'}`}>
              {isDone
                ? '✓ Execution complete'
                : isFail
                ? `✗ Failed at step ${executionState.failedStep ?? '?'}`
                : isStopped
                ? '■ Stopped by user'
                : `Running step ${executionState.currentStep ?? 1} of ${total}`}
            </span>
            <span className={`text-xs font-mono font-medium ${isDone ? 'text-green' : 'text-muted'}`}>
              {done}/{total}
            </span>
          </div>
          <div className="h-1.5 bg-s1 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width] duration-500 ${
                isDone ? 'bg-green' : isFail ? 'bg-red' : isStopped ? 'bg-amber' : 'bg-cyan'
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}

      {/* Safety Review Banner */}
      {review && <SafetyBanner review={review} />}

      {autoExecuting && !isDone && !isFail && !isStopped && (
        <div className="rounded-lg px-3 py-2 text-xs text-cyan bg-cyan/10 border border-cyan/25">
          Voice command — execution starts automatically.
        </div>
      )}

      {/* Steps Timeline / JSON */}
      {stepsExpanded && (
        showJson ? (
          <div className="bg-s2 border border-border rounded-lg p-3 overflow-auto max-h-80">
            <pre className="font-mono text-xs text-muted whitespace-pre-wrap m-0">
              {JSON.stringify(plan, null, 2)}
            </pre>
          </div>
        ) : (
          <div className="flex flex-col">
            {steps.map((step: PlanStep, i: number) => (
              <TimelineStep
                key={`${step.step_number}-${i}`}
                step={step}
                status={getStatus(step.step_number)}
                result={executionState.stepResults[step.step_number]}
                isLast={i === steps.length - 1}
              />
            ))}
          </div>
        )
      )}

      {/* Execution Summary */}
      {(isDone || isFail) && executionState.summary && (
        <SummaryCard summary={executionState.summary} failed={isFail} />
      )}

      {/* Action Buttons */}
      {onConfirm && !autoExecuting && !isExec && !isDone && (
        <div className="flex items-center gap-2 flex-wrap pt-1">
          <button
            type="button"
            onClick={onConfirm}
            disabled={review?.verdict === 'UNSAFE' || reviewing}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all duration-150 cursor-pointer
              disabled:opacity-50 disabled:cursor-not-allowed
              ${review?.verdict === 'UNSAFE' || reviewing
                ? 'bg-s3 border border-border text-muted'
                : 'bg-green text-bg hover:bg-green/90'
              }`}
          >
            {reviewing ? (
              <>
                <svg className="spin-fast" width="14" height="14" viewBox="0 0 16 16" fill="none">
                  <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2" strokeDasharray="12 24" strokeLinecap="round" />
                </svg>
                <span>Checking safety...</span>
              </>
            ) : (
              <>
                <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M4 3L13 8L4 13V3Z" />
                </svg>
                <span>{isFail || isStopped ? 'Re-run plan' : 'Execute plan'}</span>
              </>
            )}
          </button>
        </div>
      )}

      {onStop && isExec && (
        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={onStop}
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-red/15 border border-red/35 text-red hover:bg-red/25 transition-colors cursor-pointer"
          >
            <span className="w-2.5 h-2.5 rounded-xs bg-red" />
            <span>Stop execution</span>
          </button>
        </div>
      )}
    </div>
  )
}

function TimelineStep({
  step, status, result, isLast,
}: {
  step: PlanStep
  status: StepStatus
  result: StepResult | undefined
  isLast: boolean
}) {
  const [open, setOpen] = useState(false)
  const running = status === 'running'
  const done = status === 'complete'
  const error = status === 'error'
  const pending = status === 'pending'

  return (
    <div className="flex gap-0">
      {/* Timeline spine */}
      <div className="flex flex-col items-center w-7 flex-shrink-0 pt-1.5">
        <div
          className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-mono font-medium transition-all flex-shrink-0 border ${
            done
              ? 'bg-green/20 border-green text-green'
              : error
              ? 'bg-red/20 border-red text-red'
              : running
              ? 'bg-cyan/15 border-cyan text-cyan'
              : 'bg-s2 border-border2 text-muted'
          }`}
        >
          {done ? '✓' : error ? '✗' : running ? (
            <svg className="spin-fast" width="10" height="10" viewBox="0 0 16 16" fill="none">
              <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2.2" strokeDasharray="12 24" strokeLinecap="round" />
            </svg>
          ) : step.step_number}
        </div>

        {!isLast && (
          <div className={`flex-1 w-px my-1 min-h-3 ${done ? 'bg-green/35' : 'bg-border'}`} />
        )}
      </div>

      {/* Step Card (dark-theme consistent) */}
      <div
        onClick={() => !pending && setOpen((o) => !o)}
        className={`flex-1 ml-2.5 mb-2 rounded-lg border transition-colors ${
          pending ? 'cursor-default' : 'cursor-pointer'
        } ${
          done
            ? 'bg-green/[0.04] border-green/20 hover:border-green/35'
            : error
            ? 'bg-red/[0.06] border-red/25 hover:border-red/40'
            : running
            ? 'bg-cyan/[0.06] border-cyan/30'
            : 'bg-s2/80 border-border'
        }`}
      >
        <div className="flex items-center gap-2.5 px-3 py-2">
          <div className="w-6 h-6 rounded bg-s3 border border-border flex items-center justify-center text-xs flex-shrink-0">
            {CAP_ICON[step.capability] ?? '⚙️'}
          </div>

          <div className="flex-1 min-w-0">
            <div className={`text-[13px] font-medium truncate ${
              running ? 'text-cyan' : done ? 'text-ntext' : error ? 'text-red' : 'text-ntext/90'
            }`}>
              {step.description}
            </div>
            <div className="font-mono text-[11px] text-dim mt-0.5">{step.capability}</div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            {step.safety_risk && step.safety_risk !== 'low' && (
              <span className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border ${
                step.safety_risk === 'high'
                  ? 'text-red bg-red/10 border-red/25'
                  : 'text-amber bg-amber/10 border-amber/25'
              }`}>
                {step.safety_risk}
              </span>
            )}
            {running && <span className="text-[11px] text-cyan font-medium">Running</span>}
            {done && <span className="text-[11px] text-green font-medium">Done</span>}
            {error && <span className="text-[11px] text-red font-medium">Failed</span>}
            {!pending && <span className="text-dim text-[10px]">{open ? '▲' : '▼'}</span>}
          </div>
        </div>

        {open && !pending && (
          <div className="border-t border-border px-3 py-2 space-y-1.5">
            {running && (
              <div className="text-xs text-cyan">Executing step...</div>
            )}
            {done && result && (
              <>
                <div className="text-xs text-muted break-words">
                  <span className="text-green">✓</span> {result.message || 'Step completed'}
                </div>
                {result.path && (
                  <div className="font-mono text-[11px] text-cyan bg-s1 border border-border rounded px-2 py-1 break-all">
                    {String(result.path)}
                  </div>
                )}
                {result.warning && (
                  <div className="text-xs text-amber bg-amber/10 border border-amber/20 rounded px-2 py-1">
                    ⚠ {result.warning}
                  </div>
                )}
              </>
            )}
            {error && (
              <div className="text-xs text-red">
                ✗ Step failed — open Logs tab in Inspector for details.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function SafetyBanner({ review }: { review: ReviewResult }) {
  const ok = review.verdict === 'SAFE'
  const bad = review.verdict === 'UNSAFE'
  return (
    <div className={`rounded-lg p-3 border text-xs ${
      bad
        ? 'border-red/25 bg-red/10'
        : ok
        ? 'border-green/25 bg-green/10'
        : 'border-amber/25 bg-amber/10'
    }`}>
      <div className={`flex items-center gap-2 font-medium flex-wrap ${
        bad ? 'text-red' : ok ? 'text-green' : 'text-amber'
      } ${review.recommendation ? 'mb-1.5' : ''}`}>
        <span>{bad ? '✗' : ok ? '✓' : '⚠'} Safety: {review.verdict}</span>
        <span className="ml-auto font-mono text-[11px] opacity-75">{review.confidence}% confidence</span>
      </div>
      {review.recommendation && (
        <p className="text-ntext/85 m-0 leading-relaxed">{review.recommendation}</p>
      )}
      {review.risks?.length > 0 && review.risks[0] !== 'none' && (
        <ul className="mt-1.5 p-0 list-none space-y-0.5">
          {review.risks.map((r: string, i: number) => (
            <li key={i} className="text-muted">· {r}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function SummaryCard({ summary, failed }: { summary: ExecutionSummary; failed: boolean }) {
  return (
    <div className={`rounded-lg p-3.5 border slide-up-anim ${
      failed ? 'border-red/25 bg-red/10' : 'border-green/25 bg-green/10'
    }`}>
      <div className={`text-xs font-semibold mb-2.5 ${failed ? 'text-red' : 'text-green'}`}>
        {failed ? '✗ Execution finished with errors' : '✓ Execution completed'}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: 'Total steps', value: summary.total, color: 'text-ntext' },
          { label: 'Succeeded', value: summary.success, color: 'text-green' },
          { label: 'Duration', value: `${(summary.duration / 1000).toFixed(1)}s`, color: 'text-cyan' },
        ].map(({ label, value, color }) => (
          <div key={label} className="bg-s1/60 border border-border rounded px-2.5 py-2">
            <div className="text-[11px] text-muted">{label}</div>
            <div className={`text-base font-mono font-semibold mt-0.5 ${color}`}>{value}</div>
          </div>
        ))}
      </div>
    </div>
  )
}
