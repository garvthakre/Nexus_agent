'use client'

import { useState } from 'react'
import { ActivityEvent, ExecutionState, Plan, ReviewResult } from '@/types'
import { ConversationArtifact } from '@/lib/api'
import PlanDisplay from '@/components/PlanDisplay'
import ActivityLog from '@/components/ActivityLog'

export type InspectorTab = 'steps' | 'logs' | 'artifacts'

interface LiveInspectorProps {
  open: boolean
  activeTab: InspectorTab
  onTabChange: (tab: InspectorTab) => void
  onClose: () => void
  plan: Plan | null
  executionState: ExecutionState
  reviewing: boolean
  review: ReviewResult | null
  autoExecuting?: boolean
  onConfirm: () => void
  onStop: () => void
  events: ActivityEvent[]
  onClearEvents: () => void
  artifacts: ConversationArtifact[]
}

export default function LiveInspector({
  open,
  activeTab,
  onTabChange,
  onClose,
  plan,
  executionState,
  reviewing,
  review,
  autoExecuting = false,
  onConfirm,
  onStop,
  events,
  onClearEvents,
  artifacts,
}: LiveInspectorProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null)

  if (!open) return null

  const fileArtifacts = artifacts.filter((a) => a.type !== 'browser_state')
  const browserArtifact = artifacts.find((a) => a.type === 'browser_state')

  function copyPath(id: string, value: string) {
    if (typeof navigator === 'undefined') return
    void navigator.clipboard?.writeText(value)
    setCopiedId(id)
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1500)
  }

  return (
    <>
      {/* Mobile overlay backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 z-30 bg-black/60 backdrop-blur-[1px] xl:hidden"
      />

      <aside className="fixed xl:static inset-y-0 right-0 z-40 w-[92vw] max-w-[420px] xl:w-[400px] 2xl:w-[440px] flex-shrink-0 bg-s1 border-l border-border flex flex-col h-full">
        {/* Inspector Header + Tabs */}
        <div className="h-12 px-3 border-b border-border flex items-center justify-between gap-2 flex-shrink-0">
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'steps', label: 'Steps', badge: plan ? plan.steps.length : 0 },
                { id: 'logs', label: 'Logs', badge: events.length },
                { id: 'artifacts', label: 'Artifacts', badge: fileArtifacts.length },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTabChange(tab.id)}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-s3 text-ntext border border-border2'
                      : 'text-muted hover:text-ntext hover:bg-s2 border border-transparent'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.badge > 0 && (
                    <span className={`font-mono text-[10px] px-1.5 py-0.2 rounded ${
                      active ? 'bg-cyan/15 text-cyan' : 'bg-s2 text-dim'
                    }`}>
                      {tab.badge}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            onClick={onClose}
            title="Close Inspector (Ctrl+I)"
            aria-label="Close Inspector"
            className="w-7 h-7 rounded-md flex items-center justify-center text-muted hover:text-ntext hover:bg-s2 transition-colors cursor-pointer"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        {/* Tab Body */}
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          {activeTab === 'steps' && (
            <div className="flex-1 overflow-y-auto p-4">
              {plan ? (
                <PlanDisplay
                  plan={plan}
                  executionState={executionState}
                  onConfirm={onConfirm}
                  onStop={onStop}
                  reviewing={reviewing}
                  review={review}
                  autoExecuting={autoExecuting}
                />
              ) : (
                <div className="text-center text-dim text-xs py-14 px-4">
                  No execution plan loaded yet. Send a prompt to generate steps.
                </div>
              )}
            </div>
          )}

          {activeTab === 'logs' && (
            <ActivityLog events={events} onClear={onClearEvents} />
          )}

          {activeTab === 'artifacts' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {browserArtifact && (
                <div className="rounded-lg bg-s2 border border-border p-3">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-dim mb-1">
                    Active browser page
                  </div>
                  <div className="text-xs font-medium text-ntext truncate">
                    {browserArtifact.name}
                  </div>
                  <a
                    href={browserArtifact.path}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-[11px] text-cyan hover:underline break-all mt-1 block"
                  >
                    {browserArtifact.path}
                  </a>
                </div>
              )}

              {fileArtifacts.length === 0 ? (
                <div className="text-center text-dim text-xs py-12 px-4">
                  Files, spreadsheets, and screenshots created by NEXUS will appear here.
                </div>
              ) : (
                fileArtifacts.map((artifact) => {
                  const meta = artifact.metadata as {
                    sheetName?: string
                    headers?: string[]
                    lastOperation?: string
                  }
                  return (
                    <div
                      key={artifact.id}
                      className="rounded-lg bg-s2 border border-border hover:border-border2 p-3 space-y-2 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-ntext truncate">
                              {artifact.name}
                            </span>
                            <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-cyan/10 text-cyan border border-cyan/20">
                              {artifact.type}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-muted break-all mt-1">
                            {artifact.path}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => copyPath(artifact.id, artifact.path)}
                          className="px-2 py-1 rounded bg-s3 hover:bg-s4 text-[11px] text-ntext border border-border cursor-pointer flex-shrink-0"
                        >
                          {copiedId === artifact.id ? 'Copied' : 'Copy path'}
                        </button>
                      </div>

                      {(meta.sheetName || (Array.isArray(meta.headers) && meta.headers.length > 0)) && (
                        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-border/60">
                          {meta.sheetName && (
                            <span className="text-[10px] font-mono text-muted bg-s1 px-1.5 py-0.5 rounded">
                              sheet: {meta.sheetName}
                            </span>
                          )}
                          {Array.isArray(meta.headers) && meta.headers.map((h, i) => (
                            <span key={i} className="text-[10px] font-mono text-dim bg-s1 px-1.5 py-0.5 rounded">
                              {h}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      </aside>
    </>
  )
}
