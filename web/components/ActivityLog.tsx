'use client'
import { useEffect, useRef } from 'react'
import { ActivityEvent, WsMessageType } from '@/types'

interface TypeStyle { color: string; prefix: string }

const TYPE_STYLES: Record<WsMessageType, TypeStyle> = {
  connected:          { color: 'text-green',  prefix: 'SYS'  },
  planning:           { color: 'text-cyan',   prefix: 'PLAN' },
  plan_ready:         { color: 'text-green',  prefix: 'READY'},
  execution_start:    { color: 'text-cyan',   prefix: 'RUN'  },
  step_start:         { color: 'text-ntext',  prefix: 'STEP' },
  step_complete:      { color: 'text-green',  prefix: 'OK'   },
  step_error:         { color: 'text-red',    prefix: 'ERR'  },
  safety_check:       { color: 'text-amber',  prefix: 'SAFE' },
  execution_complete: { color: 'text-green',  prefix: 'DONE' },
  execution_failed:   { color: 'text-red',    prefix: 'FAIL' },
  execution_stopped:  { color: 'text-amber',  prefix: 'STOP' },
  error:              { color: 'text-red',    prefix: 'ERR'  },
}

const FALLBACK: TypeStyle = { color: 'text-muted', prefix: 'LOG' }

export default function ActivityLog({
  events,
  onClear,
}: {
  events: ActivityEvent[]
  onClear?: () => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [events])

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-border flex-shrink-0">
        <span className="text-xs text-muted font-mono">{events.length} events</span>
        {onClear && events.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="text-xs text-muted hover:text-ntext px-2 py-0.5 rounded hover:bg-s2 transition-colors cursor-pointer"
          >
            Clear
          </button>
        )}
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto py-2 px-1">
        {events.length === 0 ? (
          <div className="text-center text-dim text-xs py-12 px-4">
            Live execution events and agent telemetry will stream here.
          </div>
        ) : events.map((ev, i) => {
          const s = TYPE_STYLES[ev.type] ?? FALLBACK
          return (
            <div
              key={i}
              className="flex items-start gap-2 px-3 py-1.5 text-xs leading-relaxed border-b border-border/50 last:border-0 font-mono"
            >
              <span className="text-dim flex-shrink-0 text-[11px]">{ev.time}</span>
              <span className={`flex-shrink-0 text-[10px] font-semibold w-11 ${s.color}`}>
                {s.prefix}
              </span>
              <span className={`flex-1 break-words font-sans ${s.color}`}>
                {ev.message}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
