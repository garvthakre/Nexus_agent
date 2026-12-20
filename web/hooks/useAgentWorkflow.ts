'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useWebSocket } from '@/hooks/useWebSocket'
import { api, ConversationArtifact, ConversationMessage, ConversationSummary } from '@/lib/api'
import {
  ActivityEvent,
  ExecutionState,
  Plan,
  ReviewResult,
  WsMessage,
  WsMessageType,
} from '@/types'
import type { PromptSubmitOptions } from '@/components/PromptInput'

const INIT_STATE: ExecutionState = {
  status: 'idle',
  currentStep: null,
  completedSteps: [],
  failedStep: null,
  stepResults: {},
  summary: null,
}

const MAX_EVENTS = 250

type QueuedVoiceCommand = {
  id: string
  prompt: string
}

export function useAgentWorkflow(wsUrl: string) {
  const { connected, subscribe } = useWebSocket(wsUrl)
  const [loading, setLoading] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [conversationsLoading, setConversationsLoading] = useState(true)
  const [conversationTitle, setConversationTitle] = useState<string | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [review, setReview] = useState<ReviewResult | null>(null)
  const [events, setEvents] = useState<ActivityEvent[]>([])
  const [messages, setMessages] = useState<ConversationMessage[]>([])
  const [artifacts, setArtifacts] = useState<ConversationArtifact[]>([])
  const [autoExecuting, setAutoExecuting] = useState(false)
  const [voiceQueue, setVoiceQueue] = useState<QueuedVoiceCommand[]>([])
  const [exec, setExec] = useState<ExecutionState>(INIT_STATE)
  const recentEventsRef = useRef<Map<string, number>>(new Map())
  const processingVoiceQueueRef = useRef(false)

  const addEvent = useCallback((type: WsMessageType, message: string) => {
    const key = `${type}:${message}`
    const now = Date.now()
    const previous = recentEventsRef.current.get(key)
    if (previous && now - previous < 1000) return
    recentEventsRef.current.set(key, now)
    if (recentEventsRef.current.size > 250) {
      for (const [eventKey, timestamp] of recentEventsRef.current) {
        if (now - timestamp > 5000) recentEventsRef.current.delete(eventKey)
      }
    }
    const time = new Date().toLocaleTimeString('en', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })

    setEvents((previous) => [
      ...previous.slice(-MAX_EVENTS + 1),
      { type, message, time },
    ])
  }, [])

  const clearEvents = useCallback(() => {
    setEvents([])
  }, [])

  const queueVoiceCommand = useCallback((prompt: string) => {
    setVoiceQueue((previous) => [
      ...previous,
      { id: `voice-${Date.now()}-${previous.length}`, prompt },
    ])
    addEvent('planning', `Queued voice command: "${prompt.slice(0, 60)}${prompt.length > 60 ? '...' : ''}"`)
  }, [addEvent])

  const clearVoiceQueue = useCallback(() => {
    setVoiceQueue([])
    addEvent('planning', 'Cleared queued voice commands')
  }, [addEvent])

  const refreshConversations = useCallback(async () => {
    try {
      const list = await api.listConversations()
      setConversations(list)
    } catch {
      // Ignore silent sidebar refresh failures when token is invalid/offline
    } finally {
      setConversationsLoading(false)
    }
  }, [])

  const loadConversation = useCallback(async (id: string) => {
    const { conversation } = await api.getConversation(id)
    setConversationId(conversation.id)
    setConversationTitle(conversation.title ?? null)
    setMessages(conversation.messages)
    setArtifacts(conversation.artifacts)
    localStorage.setItem('nexus_conversation_id', conversation.id)

    const latestSession = conversation.sessions[0]
    if (latestSession) {
      setSessionId(latestSession.id)
      setPlan(latestSession.plan)
      const latestPlanMessage = [...conversation.messages]
        .reverse()
        .find((m) => m.metadata?.sessionId === latestSession.id && Boolean(m.metadata?.plan))
      setAutoExecuting(Boolean(latestPlanMessage?.metadata?.autoExecute))
      const latestExecMsg = [...conversation.messages]
        .reverse()
        .find((m) => m.metadata?.kind === 'execution' && m.metadata?.sessionId === latestSession.id)
      const execMeta = latestExecMsg?.metadata as {
        status?: ExecutionState['status']
        summary?: ExecutionState['summary']
        results?: Array<{ stepNumber: number; success: boolean; result?: ExecutionState['stepResults'][number] }>
      } | undefined

      if (execMeta) {
        const stepResults: ExecutionState['stepResults'] = {}
        const completedSteps: number[] = []
        let failedStep: number | null = null
        for (const r of execMeta.results ?? []) {
          if (r.success) {
            completedSteps.push(r.stepNumber)
            if (r.result) stepResults[r.stepNumber] = r.result
          } else if (failedStep === null) {
            failedStep = r.stepNumber
          }
        }
        setExec({
          status: execMeta.status ?? (latestSession.status === 'completed' ? 'completed' : 'idle'),
          currentStep: null,
          completedSteps,
          failedStep,
          stepResults,
          summary: execMeta.summary ?? null,
        })
      } else {
        setExec({
          ...INIT_STATE,
          status: latestSession.status === 'executing'
            ? 'executing'
            : latestSession.status === 'completed'
              ? 'completed'
              : latestSession.status === 'failed'
                ? 'failed'
                : latestSession.status === 'stopped'
                  ? 'stopped'
                  : 'idle',
        })
      }
    } else {
      setSessionId(null)
      setPlan(null)
      setExec(INIT_STATE)
      setAutoExecuting(false)
    }
    setReview(null)
  }, [])

  const handleWsMessage = useCallback(
    (data: WsMessage) => {
      switch (data.type) {
        case 'connected':
          addEvent('connected', 'NEXUS Agent online')
          break
        case 'planning':
          addEvent('planning', data.message ?? '')
          break
        case 'plan_ready':
          addEvent('plan_ready', `Plan ready: ${data.plan?.intent} (${data.plan?.steps.length} steps)`)
          break
        case 'execution_start':
          addEvent('execution_start', `Starting execution: ${data.totalSteps} steps`)
          setExec((previous) => ({ ...previous, status: 'executing', currentStep: 1 }))
          break
        case 'step_start':
          addEvent('step_start', `Step ${data.stepNumber}: ${data.step?.description}`)
          setExec((previous) => ({
            ...previous,
            status: 'executing',
            currentStep: data.stepNumber ?? null,
          }))
          break
        case 'step_complete':
          addEvent('step_complete', `Step ${data.stepNumber} done (${data.duration}ms)`)
          setExec((previous) => ({
            ...previous,
            completedSteps: previous.completedSteps.includes(data.stepNumber!)
              ? previous.completedSteps
              : [...previous.completedSteps, data.stepNumber!],
            stepResults:
              data.stepNumber != null && data.result
                ? { ...previous.stepResults, [data.stepNumber]: data.result }
                : previous.stepResults,
          }))
          break
        case 'step_error':
          addEvent('step_error', `Step ${data.stepNumber} failed: ${data.error}`)
          setExec((previous) => ({ ...previous, failedStep: data.stepNumber ?? null }))
          break
        case 'safety_check':
          addEvent('safety_check', data.message ?? '')
          break
        case 'execution_complete': {
          const total = data.summary?.total ?? 0
          const success = data.summary?.success ?? 0
          addEvent('execution_complete', `Complete! ${success}/${total} steps succeeded`)
          setExec((previous) => ({
            ...previous,
            status: 'completed',
            currentStep: null,
            completedSteps:
              data.results
                ? data.results.filter((result) => result.success).map((result) => result.stepNumber)
                : Array.from({ length: total }, (_, i) => i + 1).slice(0, success),
            summary: data.summary ?? null,
          }))
          if (conversationId) {
            void loadConversation(conversationId)
          }
          void refreshConversations()
          break
        }
        case 'execution_failed':
          addEvent('execution_failed', `Failed at step ${data.stepNumber}: ${data.error}`)
          setExec((previous) => ({ ...previous, status: 'failed', currentStep: null }))
          if (conversationId) void loadConversation(conversationId)
          break
        case 'execution_stopped':
          addEvent('execution_stopped', 'Execution stopped by user')
          setExec((previous) => ({ ...previous, status: 'stopped', currentStep: null }))
          if (conversationId) void loadConversation(conversationId)
          break
        case 'error':
          addEvent('error', data.message ?? 'Unknown error')
          break
      }
    },
    [addEvent, conversationId, loadConversation, refreshConversations]
  )

  useEffect(() => {
    const unsubscribe = subscribe(handleWsMessage)
    return unsubscribe
  }, [subscribe, handleWsMessage])

  useEffect(() => {
    void refreshConversations()
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const queryConvId = params.get('conversation')
    if (params.get('new') === '1') {
      localStorage.removeItem('nexus_conversation_id')
      window.history.replaceState({}, '', '/')
      return
    }
    const targetId = queryConvId || localStorage.getItem('nexus_conversation_id')
    if (!targetId) return
    if (queryConvId) window.history.replaceState({}, '', '/')
    void loadConversation(targetId).catch(() => localStorage.removeItem('nexus_conversation_id'))
  }, [loadConversation, refreshConversations])

  const handlePlan = useCallback(
    async (prompt: string, options: PromptSubmitOptions = {}) => {
      if (options.source === 'voice' && options.autoExecute && (loading || exec.status === 'executing')) {
        queueVoiceCommand(prompt)
        return
      }
      try {
        const autoExecute = options.autoExecute === true
        setLoading(true)
        setPlan(null)
        setReview(null)
        setSessionId(null)
        setConversationTitle(prompt.slice(0, 120))
        setArtifacts([])
        setAutoExecuting(autoExecute)
        setExec(INIT_STATE)
        setMessages([
          {
            id: `local-user-${Date.now()}`,
            role: 'user',
            content: prompt,
            createdAt: new Date().toISOString(),
          },
        ])

        addEvent('planning', `Analyzing: "${prompt.slice(0, 60)}${prompt.length > 60 ? '...' : ''}"`)

        const res = await api.plan(prompt, options)
        setPlan(res.plan)
        setSessionId(res.sessionId)
        setConversationId(res.conversationId)
        localStorage.setItem('nexus_conversation_id', res.conversationId)
        await loadConversation(res.conversationId)
        void refreshConversations()
        addEvent('plan_ready', `Generated: ${res.plan.steps.length} steps`)

        if (res.executionStarted) {
          setExec((previous) => ({ ...previous, status: 'executing', currentStep: 1 }))
          addEvent('execution_start', 'Voice command started automatically')
        }

        setReviewing(true)
        addEvent('planning', 'Running safety review...')

        const rv = await api.review(res.plan)
        setReview(rv)
        addEvent(
          rv.verdict === 'SAFE' ? 'step_complete' : 'safety_check',
          `Safety review: ${rv.verdict} — ${rv.recommendation}`
        )
      } catch (error: unknown) {
        addEvent('error', (error as Error).message)
      } finally {
        setLoading(false)
        setReviewing(false)
      }
    },
    [addEvent, exec.status, loadConversation, loading, queueVoiceCommand, refreshConversations]
  )

  const handleFollowUp = useCallback(async (prompt: string, options: PromptSubmitOptions = {}) => {
    if (options.source === 'voice' && options.autoExecute && (loading || exec.status === 'executing')) {
      queueVoiceCommand(prompt)
      return
    }
    if (!conversationId) return handlePlan(prompt, options)
    try {
      const autoExecute = options.autoExecute === true
      setLoading(true)
      setReview(null)
      setExec(INIT_STATE)
      setAutoExecuting(autoExecute)
      setMessages((previous) => [
        ...previous,
        {
          id: `local-user-${Date.now()}`,
          role: 'user',
          content: prompt,
          createdAt: new Date().toISOString(),
        },
      ])
      addEvent('planning', `Continuing chat: "${prompt.slice(0, 60)}${prompt.length > 60 ? '...' : ''}"`)
      const res = await api.sendConversationMessage(conversationId, prompt, options)
      setPlan(res.plan)
      setSessionId(res.sessionId)
      localStorage.setItem('nexus_conversation_id', conversationId)
      await loadConversation(conversationId)
      void refreshConversations()
      addEvent('plan_ready', `Generated continuation: ${res.plan.steps.length} steps`)
      if (res.executionStarted) {
        setExec((previous) => ({ ...previous, status: 'executing', currentStep: 1 }))
        addEvent('execution_start', 'Voice command started automatically')
      }
      setReviewing(true)
      const rv = await api.review(res.plan)
      setReview(rv)
      addEvent(rv.verdict === 'SAFE' ? 'step_complete' : 'safety_check', `Safety review: ${rv.verdict} — ${rv.recommendation}`)
    } catch (error: unknown) {
      addEvent('error', (error as Error).message)
    } finally {
      setLoading(false)
      setReviewing(false)
    }
  }, [conversationId, handlePlan, addEvent, exec.status, loadConversation, loading, queueVoiceCommand, refreshConversations])

  useEffect(() => {
    const canStartNext = exec.status === 'completed' || exec.status === 'failed' || exec.status === 'stopped'
    if (!canStartNext || loading || voiceQueue.length === 0 || processingVoiceQueueRef.current) return

    const next = voiceQueue[0]
    processingVoiceQueueRef.current = true
    setVoiceQueue((previous) => previous.slice(1))
    void handleFollowUp(next.prompt, { source: 'voice', autoExecute: true })
      .finally(() => { processingVoiceQueueRef.current = false })
  }, [exec.status, handleFollowUp, loading, voiceQueue])

  const handleExecute = useCallback(async () => {
    if (!sessionId) return
    try {
      setExec((previous) => ({ ...previous, status: 'executing', currentStep: 1, completedSteps: [], failedStep: null }))
      await api.execute(sessionId)
    } catch (error: unknown) {
      setExec((previous) => ({ ...previous, status: 'failed' }))
      addEvent('error', `Execution start failed: ${(error as Error).message}`)
    }
  }, [sessionId, addEvent])

  const handleStop = useCallback(async () => {
    if (!sessionId) return
    try {
      await api.stop(sessionId)
    } catch (error: unknown) {
      addEvent('error', (error as Error).message)
    }
  }, [sessionId, addEvent])

  const handleNew = useCallback(() => {
    setPlan(null)
    setReview(null)
    setSessionId(null)
    setConversationId(null)
    setConversationTitle(null)
    setMessages([])
    setArtifacts([])
    setAutoExecuting(false)
    setVoiceQueue([])
    setEvents([])
    localStorage.removeItem('nexus_conversation_id')
    setExec(INIT_STATE)
  }, [])

  const handleSelectConversation = useCallback(async (id: string) => {
    if (id === conversationId) return
    setLoading(true)
    setEvents([])
    try {
      await loadConversation(id)
    } catch (error: unknown) {
      addEvent('error', (error as Error).message)
    } finally {
      setLoading(false)
    }
  }, [conversationId, loadConversation, addEvent])

  const handleDeleteConversation = useCallback(async (id: string) => {
    try {
      await api.deleteConversation(id)
      setConversations((prev) => prev.filter((c) => c.id !== id))
      if (id === conversationId) {
        handleNew()
      }
    } catch (error: unknown) {
      addEvent('error', (error as Error).message)
    }
  }, [conversationId, handleNew, addEvent])

  const totalSteps = useMemo(() => plan?.steps.length ?? 0, [plan])

  return {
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
  }
}
