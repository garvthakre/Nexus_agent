'use client'

import { ConversationArtifact, ConversationMessage } from '@/lib/api'

export default function ConversationHistory({ messages, artifacts }: { messages: ConversationMessage[]; artifacts: ConversationArtifact[] }) {
  if (messages.length === 0 && artifacts.length === 0) return null
  return (
    <section className="bg-s1 border border-border rounded-lg p-5">
      <h2 className="text-sm font-600 text-ntext mb-4">Conversation history</h2>
      <div className="flex flex-col gap-3">
        {messages.map(message => {
          const user = message.role === 'user'
          const execution = message.metadata?.kind === 'execution'
          return (
            <div key={message.id} className={`rounded-lg border px-3 py-2.5 ${user ? 'bg-cyan/5 border-cyan/20' : execution ? 'bg-green/5 border-green/20' : 'bg-s2 border-border'}`}>
              <div className={`text-xs font-600 mb-1 ${user ? 'text-cyan' : execution ? 'text-green' : 'text-muted'}`}>
                {user ? 'You' : execution ? 'Execution' : 'NEXUS'}
              </div>
              <p className="text-sm text-ntext whitespace-pre-wrap">{message.content}</p>
              <div className="text-[11px] text-dim mt-1">{new Date(message.createdAt).toLocaleString()}</div>
            </div>
          )
        })}
      </div>
      {artifacts.length > 0 && (
        <div className="mt-5 pt-4 border-t border-border">
          <h3 className="text-xs font-600 text-muted mb-2">Linked artifacts</h3>
          <div className="flex flex-col gap-2">
            {artifacts.filter(artifact => artifact.type !== 'browser_state').map(artifact => (
              <div key={artifact.id} className="text-xs bg-s2 border border-border rounded px-3 py-2">
                <span className="text-cyan font-500">{artifact.name}</span>
                <span className="text-dim ml-2 break-all">{artifact.path}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
