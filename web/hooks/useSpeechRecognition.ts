'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

export type SpeechStatus = 'idle' | 'listening' | 'unsupported' | 'error'

interface UseSpeechRecognitionOptions {
  language?: string
  onFinalTranscript?: (transcript: string) => void
}

interface StartListeningOptions {
  continuous?: boolean
  wakePhrase?: string
}

const SILENCE_MS = 1200

export function useSpeechRecognition({ language = 'en-US', onFinalTranscript }: UseSpeechRecognitionOptions = {}) {
  const [status, setStatus] = useState<SpeechStatus>('idle')
  const [transcript, setTranscript] = useState('')
  const [interimTranscript, setInterimTranscript] = useState('')
  const [error, setError] = useState<string | null>(null)
  const recognitionRef = useRef<SpeechRecognition | null>(null)
  const finalTranscriptRef = useRef('')
  const commandBufferRef = useRef('')
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const continuousRef = useRef(false)
  const shouldListenRef = useRef(false)
  const wakePhraseRef = useRef('')
  const callbackRef = useRef(onFinalTranscript)

  useEffect(() => {
    callbackRef.current = onFinalTranscript
  }, [onFinalTranscript])

  const supported = typeof window !== 'undefined' && Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition)

  const clearTimers = useCallback(() => {
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current)
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current)
    restartTimerRef.current = null
    silenceTimerRef.current = null
  }, [])

  const resetTranscript = useCallback(() => {
    finalTranscriptRef.current = ''
    commandBufferRef.current = ''
    setTranscript('')
    setInterimTranscript('')
    setError(null)
  }, [])

  const flushContinuousCommand = useCallback(() => {
    const phrase = wakePhraseRef.current.toLowerCase()
    const raw = commandBufferRef.current.trim()
    const wakeIndex = raw.toLowerCase().indexOf(phrase)
    const command = wakeIndex >= 0
      ? raw.slice(wakeIndex + phrase.length).replace(/^[\s,.:;!\-]+/, '').trim()
      : ''
    commandBufferRef.current = ''
    finalTranscriptRef.current = ''
    setTranscript('')
    setInterimTranscript('')
    if (command) callbackRef.current?.(command)
  }, [])

  const stopListening = useCallback(() => {
    shouldListenRef.current = false
    continuousRef.current = false
    clearTimers()
    recognitionRef.current?.stop()
    recognitionRef.current = null
    setInterimTranscript('')
    setStatus('idle')
  }, [clearTimers])

  const startListening = useCallback((options: StartListeningOptions = {}) => {
    if (!supported) {
      setStatus('unsupported')
      setError('Voice input is not supported in this browser.')
      return
    }

    continuousRef.current = options.continuous === true
    shouldListenRef.current = true
    wakePhraseRef.current = (options.wakePhrase ?? '').trim()
    clearTimers()
    resetTranscript()

    const startRecognizer = () => {
      const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition
      if (!Recognition || !shouldListenRef.current) return
      recognitionRef.current?.abort()
      const recognition = new Recognition()
      recognitionRef.current = recognition
      recognition.continuous = continuousRef.current
      recognition.interimResults = true
      recognition.lang = language

      recognition.onstart = () => setStatus('listening')
      recognition.onresult = (event) => {
        let finalText = ''
        let interimText = ''
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const text = event.results[index][0]?.transcript ?? ''
          if (event.results[index].isFinal) finalText += text
          else interimText += text
        }

        if (!continuousRef.current) {
          if (finalText) {
            finalTranscriptRef.current = `${finalTranscriptRef.current} ${finalText}`.trim()
            setTranscript(finalTranscriptRef.current)
          }
          setInterimTranscript(interimText.trim())
          return
        }

        if (finalText) {
          const phrase = wakePhraseRef.current.toLowerCase()
          const candidate = `${commandBufferRef.current} ${finalText}`.trim()
          const wakeIndex = candidate.toLowerCase().indexOf(phrase)
          commandBufferRef.current = wakeIndex >= 0 ? candidate.slice(wakeIndex) : ''
          if (commandBufferRef.current) {
            setTranscript(commandBufferRef.current)
            if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current)
            silenceTimerRef.current = setTimeout(flushContinuousCommand, SILENCE_MS)
          }
        }
        setInterimTranscript(interimText.trim())
      }
      recognition.onerror = (event) => {
        if (event.error === 'aborted') return
        if (event.error === 'no-speech' && continuousRef.current) return
        shouldListenRef.current = false
        setError(event.error === 'not-allowed' ? 'Microphone permission was denied.' : `Voice input failed: ${event.error}`)
        setStatus('error')
      }
      recognition.onend = () => {
        recognitionRef.current = null
        if (!continuousRef.current) {
          const finalText = finalTranscriptRef.current.trim()
          if (finalText) callbackRef.current?.(finalText)
          setInterimTranscript('')
          setStatus((previous) => previous === 'error' ? previous : 'idle')
          return
        }
        if (shouldListenRef.current) restartTimerRef.current = setTimeout(startRecognizer, 250)
      }
      recognition.start()
    }

    startRecognizer()
  }, [clearTimers, flushContinuousCommand, language, resetTranscript, supported])

  useEffect(() => () => stopListening(), [stopListening])

  return { supported, status, transcript, interimTranscript, error, startListening, stopListening, resetTranscript }
}
