'use client'

import { useState, useSyncExternalStore } from 'react'
import WorkspaceSidebar from '@/components/WorkspaceSidebar'
import AuthForm from '@/components/AuthForm'

const subscribeToMount = () => () => {}
const getClientMountSnapshot = () => true
const getServerMountSnapshot = () => false

export default function PageShell({
  children,
  title,
  eyebrow,
}: {
  children: React.ReactNode
  title: string
  eyebrow: string
}) {
  const mounted = useSyncExternalStore(subscribeToMount, getClientMountSnapshot, getServerMountSnapshot)

  if (!mounted) return <div className="min-h-screen bg-bg" />
  return <MountedPageShell {...{ children, title, eyebrow }} />
}

function MountedPageShell({
  children,
  title,
  eyebrow,
}: {
  children: React.ReactNode
  title: string
  eyebrow: string
}) {
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem('nexus_sidebar_open') !== 'false')

  function toggleSidebar() {
    setSidebarOpen((prev) => {
      const next = !prev
      localStorage.setItem('nexus_sidebar_open', String(next))
      return next
    })
  }

  if (!localStorage.getItem('nexus_token')) return <AuthForm />

  return (
    <div className="h-screen overflow-hidden flex bg-bg">
      <WorkspaceSidebar open={sidebarOpen} onToggle={toggleSidebar} />

      <div className="flex-1 flex flex-col min-w-0 h-full">
        <header className="h-12 px-4 border-b border-border bg-s1/60 flex items-center gap-3 flex-shrink-0">
          {!sidebarOpen && (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Open sidebar"
              className="w-8 h-8 rounded-md flex items-center justify-center text-muted hover:text-ntext hover:bg-s2 transition-colors cursor-pointer"
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.3" />
                <path d="M5.5 2.5V13.5" stroke="currentColor" strokeWidth="1.3" />
              </svg>
            </button>
          )}
          <span className="font-mono text-[11px] uppercase tracking-wider text-cyan">{eyebrow}</span>
          <span className="text-border2">/</span>
          <span className="text-sm font-medium text-ntext truncate">{title}</span>
        </header>

        <main className="flex-1 overflow-y-auto px-6 py-7">
          <div className="max-w-5xl mx-auto">
            <div className="mb-6">
              <div className="font-mono text-[11px] tracking-[0.14em] text-cyan uppercase mb-1.5">{eyebrow}</div>
              <h1 className="text-2xl font-semibold text-ntext tracking-tight">{title}</h1>
            </div>
            {children}
          </div>
        </main>
      </div>
    </div>
  )
}
