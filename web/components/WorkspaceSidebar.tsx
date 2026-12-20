'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { api, ConversationSummary } from '@/lib/api'

interface WorkspaceSidebarProps {
  open: boolean
  onToggle: () => void
  connected?: boolean
  conversations?: ConversationSummary[]
  conversationsLoading?: boolean
  activeConversationId?: string | null
  onNewTask?: () => void
  onSelectConversation?: (id: string) => void
  onDeleteConversation?: (id: string) => void
}

function readTokenEmail(): string {
  try {
    if (typeof window === 'undefined') return ''
    const token = localStorage.getItem('nexus_token')
    if (!token) return ''
    const payload = JSON.parse(atob(token.split('.')[1])) as { email?: string }
    return payload.email ?? ''
  } catch {
    return ''
  }
}

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime()
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  if (days < 7) return `${days}d ago`
  return new Date(iso).toLocaleDateString()
}

export default function WorkspaceSidebar({
  open,
  onToggle,
  connected,
  conversations: propConversations,
  conversationsLoading: propLoading,
  activeConversationId,
  onNewTask,
  onSelectConversation,
  onDeleteConversation,
}: WorkspaceSidebarProps) {
  const pathname = usePathname()
  const router = useRouter()
  const [selfConversations, setSelfConversations] = useState<ConversationSummary[]>([])
  const [selfLoading, setSelfLoading] = useState(() => propConversations === undefined)
  const email = readTokenEmail()

  // When used outside the main workspace (e.g. /history, /webhooks, /settings),
  // fetch conversations lazily so the sidebar still lets users jump back to any thread.
  useEffect(() => {
    if (propConversations !== undefined) return
    let active = true
    api.listConversations()
      .then((list) => { if (active) setSelfConversations(list) })
      .catch(() => {})
      .finally(() => { if (active) setSelfLoading(false) })
    return () => { active = false }
  }, [propConversations])

  const conversations = propConversations ?? selfConversations
  const loading = propLoading ?? selfLoading

  const navItems = [
    { href: '/', label: 'Workspace' },
    { href: '/history', label: 'History' },
    { href: '/webhooks', label: 'Webhooks' },
    { href: '/settings', label: 'Settings' },
  ]

  function handleNewClick() {
    if (onNewTask) {
      onNewTask()
      return
    }
    router.push('/?new=1')
  }

  function handleSelect(id: string) {
    if (onSelectConversation) {
      onSelectConversation(id)
      return
    }
    router.push(`/?conversation=${encodeURIComponent(id)}`)
  }

  async function handleDelete(e: React.MouseEvent, id: string) {
    e.stopPropagation()
    if (onDeleteConversation) {
      onDeleteConversation(id)
      return
    }
    try {
      await api.deleteConversation(id)
      setSelfConversations((prev) => prev.filter((c) => c.id !== id))
    } catch {
      // ignore
    }
  }

  function logout() {
    localStorage.removeItem('nexus_token')
    localStorage.removeItem('nexus_conversation_id')
    window.location.href = '/'
  }

  if (!open) return null

  return (
    <>
      {/* Mobile backdrop */}
      <div
        onClick={onToggle}
        className="fixed inset-0 z-30 bg-black/60 backdrop-blur-[1px] lg:hidden"
      />

      <aside className="fixed lg:static inset-y-0 left-0 z-40 w-[264px] flex-shrink-0 bg-s1 border-r border-border flex flex-col h-full select-none">
        {/* Top brand + collapse */}
        <div className="h-12 px-3 flex items-center justify-between border-b border-border flex-shrink-0">
          <Link href="/" className="flex items-center gap-2.5 text-ntext no-underline">
            <div className="w-7 h-7 rounded-md bg-cyan/15 border border-cyan/30 flex items-center justify-center text-cyan">
              <svg width="14" height="14" viewBox="0 0 18 18" fill="none">
                <path d="M9 1.5L15.5 5.25V12.75L9 16.5L2.5 12.75V5.25L9 1.5Z" stroke="currentColor" strokeWidth="1.5" />
                <circle cx="9" cy="9" r="2.2" fill="currentColor" />
              </svg>
            </div>
            <span className="text-sm font-semibold tracking-tight text-ntext">NEXUS</span>
          </Link>

          <button
            type="button"
            onClick={onToggle}
            title="Collapse sidebar (Ctrl+B)"
            aria-label="Collapse sidebar"
            className="w-7 h-7 rounded-md flex items-center justify-center text-muted hover:text-ntext hover:bg-s2 transition-colors cursor-pointer"
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
              <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.3" />
              <path d="M5.5 2.5V13.5" stroke="currentColor" strokeWidth="1.3" />
            </svg>
          </button>
        </div>

        {/* New task CTA */}
        <div className="p-3 flex-shrink-0">
          <button
            type="button"
            onClick={handleNewClick}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg bg-s2 hover:bg-s3 border border-border hover:border-border2 text-sm font-medium text-ntext transition-colors cursor-pointer"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" className="text-cyan">
              <path d="M8 3V13M3 8H13" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
            <span>New task</span>
          </button>
        </div>

        {/* Conversation history list */}
        <div className="flex-1 overflow-y-auto px-2 pb-3 min-h-0">
          <div className="px-2 py-1.5 text-[11px] font-medium uppercase tracking-wider text-dim">
            Recent tasks
          </div>

          {loading ? (
            <div className="px-2 py-3 space-y-2">
              {[75, 55, 65].map((w, idx) => (
                <div key={idx} className="h-7 rounded-md bg-s2/70" style={{ width: `${w}%` }} />
              ))}
            </div>
          ) : conversations.length === 0 ? (
            <div className="px-2 py-4 text-xs text-dim">
              No saved tasks yet. Start a prompt in the workspace.
            </div>
          ) : (
            <div className="space-y-0.5">
              {conversations.map((conv) => {
                const isActive = pathname === '/' && activeConversationId === conv.id
                return (
                  <div
                    key={conv.id}
                    onClick={() => handleSelect(conv.id)}
                    className={`group flex items-center gap-2 px-2.5 py-2 rounded-lg text-left cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-s3 text-ntext border border-border2'
                        : 'text-muted hover:text-ntext hover:bg-s2 border border-transparent'
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] truncate leading-snug">
                        {conv.title?.trim() || 'Untitled task'}
                      </div>
                      <div className="text-[11px] text-dim mt-0.5 flex items-center gap-2">
                        <span>{formatRelativeTime(conv.updatedAt)}</span>
                        {conv._count?.artifacts > 0 && (
                          <span className="text-cyan/80">{conv._count.artifacts} file{conv._count.artifacts > 1 ? 's' : ''}</span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => void handleDelete(e, conv.id)}
                      title="Delete task"
                      aria-label="Delete task"
                      className="opacity-0 group-hover:opacity-100 w-6 h-6 rounded flex items-center justify-center text-dim hover:text-red hover:bg-s3 transition-all cursor-pointer flex-shrink-0"
                    >
                      <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                        <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                      </svg>
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Navigation + profile footer */}
        <div className="border-t border-border p-2 space-y-1 flex-shrink-0 bg-s1">
          <nav className="grid grid-cols-2 gap-1 pb-2 border-b border-border">
            {navItems.map((item) => {
              const active = pathname === item.href
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors text-center no-underline ${
                    active
                      ? 'bg-cyan/10 text-cyan border border-cyan/20'
                      : 'text-muted hover:text-ntext hover:bg-s2 border border-transparent'
                  }`}
                >
                  {item.label}
                </Link>
              )
            })}
          </nav>

          <div className="flex items-center gap-2.5 px-2 py-1.5">
            <div className="w-7 h-7 rounded-md bg-s3 border border-border2 flex items-center justify-center text-xs font-semibold text-cyan flex-shrink-0">
              {email ? email.slice(0, 1).toUpperCase() : 'N'}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-xs text-ntext truncate">{email || 'Nexus user'}</div>
              {connected !== undefined && (
                <div className="flex items-center gap-1.5 text-[11px] text-muted">
                  <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-green' : 'bg-dim'}`} />
                  <span>{connected ? 'Agent live' : 'Offline'}</span>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={logout}
              title="Log out"
              aria-label="Log out"
              className="px-2 py-1 rounded text-[11px] text-muted hover:text-red hover:bg-s2 transition-colors cursor-pointer"
            >
              Exit
            </button>
          </div>
        </div>
      </aside>
    </>
  )
}
