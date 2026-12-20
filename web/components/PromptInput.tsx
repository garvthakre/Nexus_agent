'use client'
import { useState, useRef, KeyboardEvent, useEffect } from 'react'
import { CommandSource } from '@/types'
import { useSpeechRecognition } from '@/hooks/useSpeechRecognition'

export const STARTER_EXAMPLES = [
  {
    title: 'AI News to Excel',
    prompt: 'Search Bing for the top 3 latest AI news articles, extract their contents, and save them into an Excel file on the Desktop',
  },
  {
    title: 'Landing Page',
    prompt: 'Create a modern landing page HTML file on the Desktop with a hero section, features grid, and footer, and open it',
  },
  {
    title: 'Python Project',
    prompt: "Create a folder called 'Projects' on Desktop and make a Python hello world script",
  },
  {
    title: 'YouTube Music',
    prompt: 'Search YouTube for lofi hip hop music and play the first video',
  },
]

export interface PromptSubmitOptions {
  source?: CommandSource
  autoExecute?: boolean
}

interface PromptInputProps {
  onSubmit: (prompt: string, options?: PromptSubmitOptions) => void
  loading: boolean
  disabled?: boolean
  placeholder?: string
  showExamples?: boolean
  compact?: boolean
  voiceQueueCount?: number
  onVoiceStop?: () => void
  onVoiceClearQueue?: () => void
}

export default function PromptInput({
  onSubmit,
  loading,
  disabled = false,
  placeholder = 'Ask NEXUS to automate a task...',
  showExamples = false,
  compact = false,
  voiceQueueCount = 0,
  onVoiceStop,
  onVoiceClearQueue,
}: PromptInputProps) {
  const [prompt, setPrompt] = useState('')
  const [focused, setFocused] = useState(false)
  const [voiceMode, setVoiceMode] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)

  const submitVoiceCommand = (text: string) => {
    if (!text.trim() || disabled) return
    const normalized = text.trim().toLowerCase()
    if (normalized === 'stop' || normalized === 'stop nexus') {
      onVoiceStop?.()
      return
    }
    if (normalized === 'clear queue' || normalized === 'clear the queue') {
      onVoiceClearQueue?.()
      return
    }
    setPrompt('')
    onSubmit(text.trim(), { source: 'voice', autoExecute: true })
  }

  const {
    supported: speechSupported,
    status: speechStatus,
    transcript,
    interimTranscript,
    error: speechError,
    startListening,
    stopListening,
  } = useSpeechRecognition({ onFinalTranscript: submitVoiceCommand })

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [prompt])

  const isBusy = loading || disabled
  const isListening = speechStatus === 'listening'
  const voiceModeActive = voiceMode && speechStatus !== 'error' && speechStatus !== 'unsupported'

  const submit = () => {
    if (prompt.trim() && !isBusy) {
      const value = prompt.trim()
      setPrompt('')
      onSubmit(value)
    }
  }

  const toggleVoiceMode = () => {
    if (voiceModeActive) {
      setVoiceMode(false)
      stopListening()
      return
    }
    setVoiceMode(true)
    startListening({ continuous: true, wakePhrase: 'NEXUS' })
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {showExamples && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {STARTER_EXAMPLES.map((ex, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                setPrompt(ex.prompt)
                ref.current?.focus()
              }}
              disabled={isBusy || isListening}
              className="text-left p-3 rounded-xl bg-s1 hover:bg-s2 border border-border hover:border-border2 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <div className="text-xs font-semibold text-ntext mb-1">{ex.title}</div>
              <div className="text-xs text-muted line-clamp-2 leading-relaxed">{ex.prompt}</div>
            </button>
          ))}
        </div>
      )}

      <div
        className={`rounded-xl bg-s1 border transition-all ${
          focused
            ? 'border-cyan/60 shadow-[0_0_0_2px_rgba(34,211,238,0.10)]'
            : 'border-border2'
        }`}
      >
        <textarea
          ref={ref}
          value={isListening ? [transcript, interimTranscript].filter(Boolean).join(' ').trim() : prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={onKey}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={placeholder}
          disabled={isBusy || isListening}
          rows={compact ? 1 : 2}
          className="w-full bg-transparent px-4 pt-3 pb-2 text-ntext font-sans text-sm leading-relaxed resize-none outline-none placeholder:text-dim disabled:opacity-50 disabled:cursor-not-allowed"
        />

        <div className="flex items-center justify-between px-3 pb-2.5 pt-1">
          <span className={`text-[11px] hidden sm:inline ${speechError ? 'text-red' : isListening ? 'text-cyan' : 'text-dim'}`}>
            {speechError ?? (voiceModeActive
              ? `Voice mode active — say “NEXUS”${voiceQueueCount ? ` · ${voiceQueueCount} queued` : ''}`
              : isListening ? 'Listening… speak your command' : 'Enter to send · Shift+Enter for newline')}
          </span>

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={toggleVoiceMode}
              disabled={!speechSupported || disabled}
              title={voiceModeActive ? 'Turn off continuous voice mode' : 'Keep listening for NEXUS commands'}
              className={`px-2.5 h-8 rounded-lg border text-[11px] font-medium transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
                voiceModeActive ? 'bg-cyan/15 border-cyan/50 text-cyan' : 'bg-s2 border-border text-muted hover:text-cyan hover:border-cyan/50'
              }`}
            >
              {voiceModeActive ? 'Voice on' : 'Voice mode'}
            </button>
            <button
              type="button"
              onClick={isListening && !voiceModeActive ? stopListening : () => startListening()}
              disabled={isBusy || !speechSupported || voiceModeActive}
              title={speechSupported ? (isListening ? 'Stop listening' : 'Speak a command') : 'Voice input is not supported in this browser'}
              aria-label={isListening ? 'Stop listening' : 'Speak a command'}
              className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-all cursor-pointer
                disabled:cursor-not-allowed disabled:opacity-40
                ${isListening ? 'bg-red/15 border-red/50 text-red animate-pulse' : 'bg-s2 border-border text-muted hover:text-cyan hover:border-cyan/50'}`}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="6" y="1.5" width="4" height="8" rx="2" stroke="currentColor" strokeWidth="1.5" />
                <path d="M3.5 7.5C3.5 10 5.5 12 8 12C10.5 12 12.5 10 12.5 7.5M8 12V14.5M5.5 14.5H10.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>

            <button
              type="button"
              onClick={submit}
              disabled={!prompt.trim() || isBusy || isListening}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer
              disabled:cursor-not-allowed disabled:opacity-40
              ${prompt.trim() && !isBusy
                ? 'bg-cyan text-bg hover:bg-cyan/90'
                : 'bg-s3 text-muted'
              }`}
          >
            {loading ? (
              <>
                <svg className="spin-fast" width="13" height="13" viewBox="0 0 16 16" fill="none">
                  <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2" strokeDasharray="12 24" strokeLinecap="round" />
                </svg>
                <span>Planning...</span>
              </>
            ) : (
              <>
                <span>Send</span>
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                  <path d="M3 8H13M13 8L9 4M13 8L9 12" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </>
            )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
