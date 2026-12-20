import { prisma } from '../db/prisma';

export type PlanningArtifact = {
  id: string;
  type: string;
  name: string;
  path: string;
  metadata: Record<string, unknown>;
  updatedAt: Date;
};

export async function createConversation(userId: string, title?: string) {
  return prisma.conversation.create({ data: { userId, title: title?.slice(0, 120) } });
}

export async function getConversation(userId: string, conversationId: string) {
  return prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    include: { messages: { orderBy: { createdAt: 'asc' } }, artifacts: { orderBy: { updatedAt: 'desc' } }, sessions: { orderBy: { createdAt: 'desc' }, take: 10 } },
  });
}

export async function listConversations(userId: string) {
  return prisma.conversation.findMany({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
    take: 50,
    select: { id: true, title: true, createdAt: true, updatedAt: true, _count: { select: { messages: true, artifacts: true } } },
  });
}

export async function deleteConversation(userId: string, conversationId: string): Promise<boolean> {
  const deleted = await prisma.conversation.deleteMany({
    where: { id: conversationId, userId },
  });
  return deleted.count > 0;
}

export async function addMessage(conversationId: string, role: 'user' | 'assistant' | 'system', content: string, metadata?: Record<string, unknown>) {
  return prisma.$transaction(async tx => {
    const message = await tx.chatMessage.create({ data: { conversationId, role, content, metadata } });
    await tx.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
    return message;
  });
}

export async function getPlanningContext(userId: string, conversationId: string): Promise<{ messages: Array<{ role: string; content: string }>; artifacts: PlanningArtifact[] }> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    include: { messages: { orderBy: { createdAt: 'desc' }, take: 12 }, artifacts: { orderBy: { updatedAt: 'desc' }, take: 8 } },
  });
  if (!conversation) throw new Error('Conversation not found');
  return {
    messages: conversation.messages.reverse().map(message => ({ role: message.role, content: message.content })),
    artifacts: conversation.artifacts.map(artifact => ({ ...artifact, metadata: artifact.metadata as Record<string, unknown> })),
  };
}

export async function upsertSpreadsheetArtifact(conversationId: string, data: { path: string; sheetName?: string; headers?: string[]; uniqueKeyColumn?: string; operation: 'created' | 'appended' | 'upserted' }) {
  const metadata = { sheetName: data.sheetName, headers: data.headers ?? [], uniqueKeyColumn: data.uniqueKeyColumn, lastOperation: data.operation, lastUpdatedAt: new Date().toISOString() };
  const existing = await prisma.artifact.findFirst({ where: { conversationId, type: 'spreadsheet', path: data.path } });
  if (existing) return prisma.artifact.update({ where: { id: existing.id }, data: { metadata } });
  return prisma.artifact.create({ data: { conversationId, type: 'spreadsheet', name: data.path.split(/[\\/]/).pop() ?? 'Workbook', path: data.path, metadata } });
}

export async function upsertBrowserArtifact(conversationId: string, data: { url: string; title?: string }) {
  const metadata = { title: data.title ?? '', lastVisitedAt: new Date().toISOString() };
  const existing = await prisma.artifact.findFirst({ where: { conversationId, type: 'browser_state' } });
  if (existing) return prisma.artifact.update({ where: { id: existing.id }, data: { name: data.title || 'Current browser page', path: data.url, metadata } });
  return prisma.artifact.create({ data: { conversationId, type: 'browser_state', name: data.title || 'Current browser page', path: data.url, metadata } });
}

export async function upsertFileArtifact(conversationId: string, data: { type: string; path: string; metadata?: Record<string, unknown> }) {
  const name = data.path.split(/[\\/]/).pop() ?? 'Artifact';
  const metadata = { ...(data.metadata ?? {}), lastUpdatedAt: new Date().toISOString() };
  const existing = await prisma.artifact.findFirst({ where: { conversationId, type: data.type, path: data.path } });
  if (existing) return prisma.artifact.update({ where: { id: existing.id }, data: { name, metadata } });
  return prisma.artifact.create({ data: { conversationId, type: data.type, name, path: data.path, metadata } });
}
