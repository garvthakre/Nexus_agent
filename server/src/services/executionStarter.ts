import { executeAllSteps } from './executionService'
import { saveSession } from './sessionService'
import { Session } from '../types'

/** Starts a saved session without waiting for its automation steps to finish. */
export async function startExecution(sessionId: string, session: Session): Promise<void> {
  if (session.status === 'executing') {
    throw new Error('Session is already executing')
  }

  session.status = 'executing'
  session.stopped = false
  await saveSession(session)

  // The execution service broadcasts execution_start and all subsequent progress.
  void executeAllSteps(sessionId, session)
}
