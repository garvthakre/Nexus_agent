import { CommandSource, Plan, ReviewResult, ExecutionState } from '@/types'
import type { TraceRecord, UserWebhookConfig } from '@/types'

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001'

async function fetchAPI<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('nexus_token') : null
  const res = await fetch(`${API_URL}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...options,
  })
  if (res.status === 204) return undefined as T
  const data = await res.json() as T & { error?: string }
  if (!res.ok) throw new Error(data.error ?? 'API error')
  return data
}

export interface PlanResponse {
  sessionId: string
  conversationId: string
  plan: Plan
  executionStarted?: boolean
}

export interface PlanRequestOptions {
  source?: CommandSource
  autoExecute?: boolean
}

export interface ExecuteResponse {
  status: string
  message: string
}

export interface StopResponse {
  status: string
}

export interface ConversationSummary {
  id: string
  title: string | null
  createdAt: string
  updatedAt: string
  _count: {
    messages: number
    artifacts: number
  }
}

export interface ConversationResponse {
  conversation: {
    id: string
    title?: string | null
    messages: ConversationMessage[]
    artifacts: ConversationArtifact[]
    sessions: Array<{ id: string; plan: Plan; status: string; createdAt: string }>
  }
}

export interface ConversationMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  metadata?: Record<string, unknown> | null
  createdAt: string
}

export interface ConversationArtifact {
  id: string
  type: string
  name: string
  path: string
  metadata: Record<string, unknown>
  updatedAt: string
}

export interface HealthResponse {
  status: string
  timestamp: string
  provider: string
}

export interface ApiKeyRecord {
  provider: string
  createdAt?: string
  updatedAt: string
}

export const api = {
  register: (email: string, password: string) => fetchAPI<{ token: string }>('/api/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) }),
  login: (email: string, password: string) => fetchAPI<{ token: string }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  listKeys: () => fetchAPI<ApiKeyRecord[]>('/api/keys'),
  saveKey: (provider: string, key: string) => fetchAPI('/api/keys', { method: 'POST', body: JSON.stringify({ provider, key }) }),
  deleteKey: (provider: string) => fetchAPI<void>(`/api/keys/${encodeURIComponent(provider)}`, { method: 'DELETE' }),
  health: () =>
    fetchAPI<HealthResponse>('/api/health'),

  plan: (prompt: string, options: PlanRequestOptions = {}) =>
    fetchAPI<PlanResponse>('/api/plan', {
      method: 'POST',
      body: JSON.stringify({
        prompt,
        source: options.source ?? 'text',
        autoExecute: options.autoExecute ?? false,
      }),
    }),

  sendConversationMessage: (conversationId: string, prompt: string, options: PlanRequestOptions = {}) =>
    fetchAPI<PlanResponse>(`/api/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        prompt,
        source: options.source ?? 'text',
        autoExecute: options.autoExecute ?? false,
      }),
    }),

  listConversations: async () =>
    (await fetchAPI<{ conversations: ConversationSummary[] }>('/api/conversations')).conversations,

  getConversation: (conversationId: string) =>
    fetchAPI<ConversationResponse>(`/api/conversations/${conversationId}`),

  deleteConversation: (conversationId: string) =>
    fetchAPI<void>(`/api/conversations/${conversationId}`, { method: 'DELETE' }),

  review: (plan: Plan) =>
    fetchAPI<ReviewResult>('/api/review', {
      method: 'POST',
      body: JSON.stringify({ plan }),
    }),

  execute: (sessionId: string) =>
    fetchAPI<ExecuteResponse>('/api/execute', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
    }),

  stop: (sessionId: string) =>
    fetchAPI<StopResponse>('/api/stop', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
    }),

  getSession: (sessionId: string) =>
    fetchAPI<ExecutionState>(`/api/session/${sessionId}`),

  listTraces: async () => (await fetchAPI<{ traces: TraceRecord[] }>('/api/traces')).traces,
  getTrace: async (traceId: string) => (await fetchAPI<{ trace: TraceRecord }>(`/api/traces/${traceId}`)).trace,
  listWebhooks: async () => (await fetchAPI<{ webhooks: UserWebhookConfig[] }>('/api/webhooks')).webhooks,
  createWebhook: (data: { name?: string; url: string; events: string[] }) => fetchAPI<{ webhook: UserWebhookConfig }>('/api/webhooks', { method: 'POST', body: JSON.stringify(data) }),
  deleteWebhook: (webhookId: string) => fetchAPI<void>(`/api/webhooks/${webhookId}`, { method: 'DELETE' }),
  testWebhook: (webhookId: string) => fetchAPI<{ status: string; event: string }>(`/api/webhooks/${webhookId}/test`, { method: 'POST' }),
}
