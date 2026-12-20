'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useAgentWorkflow } from '@/hooks/useAgentWorkflow'
import WorkspaceSidebar from '@/components/WorkspaceSidebar'
import PromptInput from '@/components/PromptInput'
import PlanDisplay from '@/components/PlanDisplay'
import LiveInspector, { InspectorTab } from '@/components/LiveInspector'
import AuthForm from '@/components/AuthForm'
import { ExecutionState, Plan } from '@/types'

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:3001'
const subscribeToMount = () => () => {}
const getClientMountSnapshot = () => true
const getServerMountSnapshot = () => false

export default function HomePage() {
  const mounted = useSyncExternalStore(subscribeToMount, getClientMountSnapshot, getServerMountSnapshot)

  if (!mounted) return <div className="h-screen bg-bg" />
  if (!localStorage.getItem('nexus_token')) return <AuthForm />
  return <AgentWorkspace />
}

function AgentWorkspace() {
  const {
    connected,
    loading,
    reviewing,
    conversations,
    conversationsLoading,
    conversationTitle,
    plan,
    review,
    sessionId,
    conversationId,
    events,
    messages,
    artifacts,
    autoExecuting,
    voiceQueue,
    exec,
    totalSteps,
    clearEvents,
    clearVoiceQueue,
    handlePlan,
    handleFollowUp,
    handleExecute,
    handleStop,
    handleNew,
    handleSelectConversation,
    handleDeleteConversation,
  } = useAgentWorkflow(WS_URL)

  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem('nexus_sidebar_open') !== 'false')
  const [inspectorOpen, setInspectorOpen] = useState(() => localStorage.getItem('nexus_inspector_open') === 'true')
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('steps')
  const streamEndRef = useRef<HTMLDivElement>(null)

  // Keyboard shortcuts: Ctrl+I toggles Inspector, Ctrl+B toggles Sidebar
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey)) return
      if (e.key.toLowerCase() === 'i') {
        e.preventDefault()
        setInspectorOpen((prev) => {
          const next = !prev
          localStorage.setItem('nexus_inspector_open', String(next))
          return next
        })
      } else if (e.key.toLowerCase() === 'b') {
        e.preventDefault()
        setSidebarOpen((prev) => {
          const next = !prev
          localStorage.setItem('nexus_sidebar_open', String(next))
          return next
        })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, loading, exec.status, exec.currentStep])

  function toggleSidebar() {
    setSidebarOpen((prev) => {
      const next = !prev
      localStorage.setItem('nexus_sidebar_open', String(next))
      return next
    })
  }

  function toggleInspector() {
    setInspectorOpen((prev) => {
      const next = !prev
      localStorage.setItem('nexus_inspector_open', String(next))
      return next
    })
  }

  function openInspectorAt(tab: InspectorTab) {
    setInspectorTab(tab)
    setInspectorOpen(true)
    localStorage.setItem('nexus_inspector_open', 'true')
  }

  const hasThread = messages.length > 0 || Boolean(plan) || loading
  const fileArtifacts = artifacts.filter((a) => a.type !== 'browser_state')
  const lastEvent = events[events.length - 1]
  const latestError = !loading && lastEvent?.type === 'error' ? lastEvent.message : null
  const isExecuting = exec.status === 'executing'

  // Build map of historical session execution states from persisted messages
  const sessionExecutionMap = new Map<string, ExecutionState>()
  for (const m of messages) {
    if (m.metadata?.kind === 'execution' && typeof m.metadata?.sessionId === 'string') {
      const meta = m.metadata as {
        sessionId: string
        status?: ExecutionState['status']
        summary?: ExecutionState['summary']
        results?: Array<{ stepNumber: number; success: boolean; result?: ExecutionState['stepResults'][number] }>
      }
      const stepResults: ExecutionState['stepResults'] = {}
      const completedSteps: number[] = []
      let failedStep: number | null = null
      for (const r of meta.results ?? []) {
        if (r.success) {
          completedSteps.push(r.stepNumber)
          if (r.result) stepResults[r.stepNumber] = r.result
        } else if (failedStep === null) {
          failedStep = r.stepNumber
        }
      }
      sessionExecutionMap.set(meta.sessionId, {
        status: meta.status ?? 'completed',
        currentStep: null,
        completedSteps,
        failedStep,
        stepResults,
        summary: meta.summary ?? null,
      })
    }
  }

  const inspectorBadge = isExecuting && totalSteps > 0
    ? `${exec.completedSteps.length}/${totalSteps}`
    : fileArtifacts.length > 0
    ? `${fileArtifacts.length} file${fileArtifacts.length > 1 ? 's' : ''}`
    : events.length > 0
    ? `${events.length}`
    : null

  return (
    <div className="h-screen overflow-hidden flex bg-bg text-ntext">
      {/* Left Collapsible Workspace Sidebar */}
      <WorkspaceSidebar
        open={sidebarOpen}
        onToggle={toggleSidebar}
        connected={connected}
        conversations={conversations}
        conversationsLoading={conversationsLoading}
        activeConversationId={conversationId}
        onNewTask={handleNew}
        onSelectConversation={handleSelectConversation}
        onDeleteConversation={handleDeleteConversation}
      />

      {/* Center Workspace Column */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Minimal 48px Top Workspace Bar */}
        <header className="h-12 px-4 border-b border-border bg-s1/60 flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={toggleSidebar}
                title="Open sidebar (Ctrl+B)"
                aria-label="Open sidebar"
                className="w-8 h-8 rounded-md flex items-center justify-center text-muted hover:text-ntext hover:bg-s2 transition-colors cursor-pointer flex-shrink-0"
              >
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                  <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.3" />
                  <path d="M5.5 2.5V13.5" stroke="currentColor" strokeWidth="1.3" />
                </svg>
              </button>
            )}

            <div className="text-sm font-medium text-ntext truncate">
              {conversationTitle || plan?.summary || 'New automation task'}
            </div>

            {isExecuting && (
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-cyan/10 border border-cyan/25 text-[11px] font-medium text-cyan flex-shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-cyan animate-pulse" />
                Running {exec.currentStep ?? 1}/{totalSteps}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <div
              className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs border ${
                connected
                  ? 'text-green bg-green/10 border-green/20'
                  : 'text-muted bg-s2 border-border'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-green' : 'bg-dim'}`} />
              <span>{connected ? 'Live' : 'Offline'}</span>
            </div>

            <button
              type="button"
              onClick={toggleInspector}
              title="Toggle Live Inspector (Ctrl+I)"
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                inspectorOpen
                  ? 'bg-s3 text-ntext border-border2'
                  : 'bg-s2/80 text-muted hover:text-ntext border-border hover:border-border2'
              }`}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.3" />
                <path d="M10.5 2.5V13.5" stroke="currentColor" strokeWidth="1.3" />
              </svg>
              <span>Inspector</span>
              {inspectorBadge && (
                <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-cyan/15 text-cyan">
                  {inspectorBadge}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Scrollable Conversation & Execution Stream */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-6">
          {!hasThread ? (
            <div className="max-w-2xl mx-auto min-h-full flex flex-col justify-center py-10">
              <div className="mb-7">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-s1 border border-border text-[11px] font-mono text-cyan mb-4">
                  <span className="w-1.5 h-1.5 rounded-full bg-cyan" />
                  <span>NEXUS Workspace</span>
                </div>
                <h1 className="text-3xl sm:text-4xl font-semibold text-ntext tracking-tight mb-2.5">
                  What would you like to automate?
                </h1>
                <p className="text-sm text-muted leading-relaxed">
                  Describe any browser research, Excel report, desktop app action, or web build. NEXUS plans, verifies safety, and executes dynamically.
                </p>
              </div>

              <PromptInput
                onSubmit={handlePlan}
                loading={loading}
                voiceQueueCount={voiceQueue.length}
                onVoiceStop={handleStop}
                onVoiceClearQueue={clearVoiceQueue}
                showExamples
                placeholder="e.g. Search Bing for the top 3 AI news articles and save them to Desktop/Results.xlsx..."
              />
            </div>
          ) : (
            <div className="max-w-3xl mx-auto py-6 space-y-5">
              {messages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end slide-up-anim">
                      <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-s2 border border-border2 px-4 py-2.5 text-sm text-ntext whitespace-pre-wrap leading-relaxed">
                        {msg.content}
                      </div>
                    </div>
                  )
                }

                // Skip separate execution summary message when already rendered in the session's PlanDisplay card
                if (msg.metadata?.kind === 'execution') {
                  const metaSessionId = typeof msg.metadata?.sessionId === 'string' ? msg.metadata.sessionId : null
                  const hasPairedPlan = metaSessionId
                    ? messages.some((m) => m.metadata?.sessionId === metaSessionId && Boolean(m.metadata?.plan))
                    : false
                  if (hasPairedPlan) return null

                  return (
                    <div key={msg.id} className="flex justify-start slide-up-anim">
                      <div className="rounded-xl bg-s1 border border-border px-4 py-3 text-sm text-ntext max-w-full">
                        {msg.content}
                      </div>
                    </div>
                  )
                }

                const msgSessionId = typeof msg.metadata?.sessionId === 'string' ? msg.metadata.sessionId : null
                const msgPlan = (msg.metadata?.plan as Plan | undefined) ?? null
                const isActiveSession = Boolean(msgSessionId && msgSessionId === sessionId)
                const effectivePlan = isActiveSession && plan ? plan : msgPlan
                const effectiveExec: ExecutionState = isActiveSession
                  ? exec
                  : (msgSessionId ? sessionExecutionMap.get(msgSessionId) : undefined) ?? {
                      status: 'idle',
                      currentStep: null,
                      completedSteps: [],
                      failedStep: null,
                      stepResults: {},
                      summary: null,
                    }

                return (
                  <div key={msg.id} className="flex items-start gap-3 slide-up-anim">
                    <div className="w-7 h-7 rounded-md bg-cyan/15 border border-cyan/30 flex items-center justify-center text-cyan flex-shrink-0 mt-0.5">
                      <svg width="13" height="13" viewBox="0 0 18 18" fill="none">
                        <path d="M9 1.5L15.5 5.25V12.75L9 16.5L2.5 12.75V5.25L9 1.5Z" stroke="currentColor" strokeWidth="1.6" />
                        <circle cx="9" cy="9" r="2" fill="currentColor" />
                      </svg>
                    </div>

                    <div className="flex-1 min-w-0 space-y-3">
                      <p className="text-sm text-ntext leading-relaxed whitespace-pre-wrap m-0">
                        {msg.content}
                      </p>

                      {effectivePlan && (
                        <div className="rounded-xl bg-s1 border border-border p-4">
                          <PlanDisplay
                            plan={effectivePlan}
                            executionState={effectiveExec}
                            onConfirm={isActiveSession ? handleExecute : undefined}
                            onStop={isActiveSession ? handleStop : undefined}
                            reviewing={isActiveSession ? reviewing : false}
                            review={isActiveSession ? review : null}
                            compact
                            autoExecuting={Boolean(msg.metadata?.autoExecute) || (isActiveSession && autoExecuting)}
                            onOpenInspector={() => openInspectorAt('steps')}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}

              {/* Fallback when a plan exists before messages hydrate */}
              {messages.length === 0 && plan && !loading && (
                <div className="rounded-xl bg-s1 border border-border p-4">
                  <PlanDisplay
                    plan={plan}
                    executionState={exec}
                    onConfirm={handleExecute}
                    onStop={handleStop}
                    reviewing={reviewing}
                    review={review}
                    compact
                    autoExecuting={autoExecuting}
                    onOpenInspector={() => openInspectorAt('steps')}
                  />
                </div>
              )}

              {/* Generated Artifacts Bar */}
              {fileArtifacts.length > 0 && (
                <div className="pl-10 flex flex-wrap items-center gap-2 slide-up-anim">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-dim">Outputs:</span>
                  {fileArtifacts.map((artifact) => (
                    <button
                      key={artifact.id}
                      type="button"
                      onClick={() => openInspectorAt('artifacts')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-s1 hover:bg-s2 border border-border hover:border-cyan/40 text-xs text-ntext transition-colors cursor-pointer"
                    >
                      <span className="text-cyan">◈</span>
                      <span className="font-medium">{artifact.name}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Planning Skeleton */}
              {loading && (
                <div className="flex items-start gap-3 slide-up-anim">
                  <div className="w-7 h-7 rounded-md bg-cyan/15 border border-cyan/30 flex items-center justify-center text-cyan flex-shrink-0">
                    <svg className="spin-fast" width="13" height="13" viewBox="0 0 16 16" fill="none">
                      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2" strokeDasharray="12 24" strokeLinecap="round" />
                    </svg>
                  </div>
                  <div className="flex-1 rounded-xl bg-s1 border border-border p-4 space-y-2.5">
                    <div className="text-xs text-muted">Generating execution plan...</div>
                    {[82, 62, 70].map((w, i) => (
                      <div key={i} className="h-2.5 rounded bg-s2" style={{ width: `${w}%` }} />
                    ))}
                  </div>
                </div>
              )}

              {/* Inline Error Notice */}
              {latestError && (
                <div className="pl-10 slide-up-anim">
                  <div className="rounded-lg bg-red/10 border border-red/25 px-3.5 py-2.5 text-xs text-red flex items-center justify-between gap-3">
                    <span className="break-words">{latestError}</span>
                    <button
                      type="button"
                      onClick={() => openInspectorAt('logs')}
                      className="text-ntext underline flex-shrink-0 cursor-pointer"
                    >
                      Logs
                    </button>
                  </div>
                </div>
              )}

              <div ref={streamEndRef} className="h-2" />
            </div>
          )}
        </main>

        {/* Pinned Bottom Composer (always accessible when thread is active) */}
        {hasThread && (
          <div className="border-t border-border bg-bg/95 px-4 sm:px-6 py-3 flex-shrink-0">
            <div className="max-w-3xl mx-auto">
              <PromptInput
                onSubmit={conversationId ? handleFollowUp : handlePlan}
                loading={loading}
                voiceQueueCount={voiceQueue.length}
                onVoiceStop={handleStop}
                onVoiceClearQueue={clearVoiceQueue}
                compact
                placeholder={
                  isExecuting
                    ? 'Voice commands can be queued while execution is in progress...'
                    : 'Send a follow-up or modify the output (e.g. "add a column for source")...'
                }
              />
            </div>
          </div>
        )}
      </div>

      {/* Right Toggleable Live Inspector */}
      <LiveInspector
        open={inspectorOpen}
        activeTab={inspectorTab}
        onTabChange={setInspectorTab}
        onClose={() => {
          setInspectorOpen(false)
          localStorage.setItem('nexus_inspector_open', 'false')
        }}
        plan={plan}
        executionState={exec}
        reviewing={reviewing}
        review={review}
        autoExecuting={autoExecuting}
        onConfirm={handleExecute}
        onStop={handleStop}
        events={events}
        onClearEvents={clearEvents}
        artifacts={artifacts}
      />
    </div>
  )
}
