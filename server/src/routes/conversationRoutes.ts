import { Router } from 'express';
import { z } from 'zod';
import { planTask } from '../ai/planner';
import { requireAuth } from '../middleware/auth';
import { broadcast, registerSessionOwner } from '../services/websocketService';
import { addMessage, createConversation, deleteConversation, getConversation, getPlanningContext, listConversations } from '../services/conversationService';
import { createSession } from '../services/sessionService';
import { conversationMessageSchema } from '../validation/schemas';
import { startExecution } from '../services/executionStarter';

export const conversationRoutes = Router();
const idSchema = z.string().uuid();

conversationRoutes.post('/api/conversations', requireAuth, async (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
  const conversation = await createConversation(req.user!.userId, title);
  res.status(201).json({ conversation });
});

conversationRoutes.get('/api/conversations', requireAuth, async (req, res) => {
  res.json({ conversations: await listConversations(req.user!.userId) });
});

conversationRoutes.get('/api/conversations/:conversationId', requireAuth, async (req, res) => {
  if (!idSchema.safeParse(req.params.conversationId).success) return res.status(400).json({ error: 'Invalid conversationId' });
  const conversation = await getConversation(req.user!.userId, req.params.conversationId);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found' });
  res.json({ conversation });
});

conversationRoutes.delete('/api/conversations/:conversationId', requireAuth, async (req, res) => {
  if (!idSchema.safeParse(req.params.conversationId).success) return res.status(400).json({ error: 'Invalid conversationId' });
  const deleted = await deleteConversation(req.user!.userId, req.params.conversationId);
  if (!deleted) return res.status(404).json({ error: 'Conversation not found' });
  res.status(204).send();
});

conversationRoutes.post('/api/conversations/:conversationId/messages', requireAuth, async (req, res) => {
  try {
    if (!idSchema.safeParse(req.params.conversationId).success) return res.status(400).json({ error: 'Invalid conversationId' });
    const parsed = conversationMessageSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const conversation = await getConversation(req.user!.userId, req.params.conversationId);
    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });

    const { prompt, source, autoExecute } = parsed.data;
    await addMessage(conversation.id, 'user', prompt, { source, autoExecute });
    const context = await getPlanningContext(req.user!.userId, conversation.id);
    broadcast({ type: 'planning', message: 'Analyzing your follow-up...' }, req.user!.userId);
    const plan = await planTask(prompt, req.user!.userId, context);
    const { sessionId, session } = await createSession(req.user!.userId, plan, conversation.id);
    registerSessionOwner(sessionId, req.user!.userId);
    await addMessage(conversation.id, 'assistant', plan.summary ?? plan.intent ?? 'Plan ready', { sessionId, plan, source, autoExecute });
    broadcast({ type: 'plan_ready', sessionId, plan }, req.user!.userId);
    if (autoExecute) await startExecution(sessionId, session);
    res.json({ conversationId: conversation.id, sessionId, plan, assistantMessage: plan.summary ?? plan.intent, executionStarted: autoExecute });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Planning failed';
    res.status(500).json({ error: message });
  }
});
