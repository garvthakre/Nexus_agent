# Continuation Chat and Spreadsheet Updates Plan

## Purpose

This plan changes NEXUS from a one-off task executor into a persistent, multi-turn assistant. A user will be able to complete a task, send a follow-up in the same chat, and have NEXUS use the prior task's context and update the same spreadsheet or other saved artifact.

The first supported scenario is recurring research into a single Excel workbook:

1. User: "Find the top AI news and save it in an Excel sheet."
2. NEXUS creates `AI-News.xlsx` and records it as a chat artifact.
3. User: "Do it again with the latest news and update that sheet."
4. NEXUS searches again, removes duplicates by article URL, and adds new rows to `AI-News.xlsx`.

## Current State and Gap

Today, a request sent to `POST /api/plan` produces a new `Session`. The React workflow clears the current plan and session before planning the next prompt. During execution, `resetExecutionContext()` clears runtime variables. This correctly isolates one automation run, but it means a follow-up cannot know what "that sheet" refers to.

There is also an important implementation gap: `excel_write` is declared as a capability, but it currently calls the same workbook-creation code as `create_excel`. The target file is regenerated rather than read and updated. Continuation requires true append and upsert behavior.

## Target Product Behavior

### Conversation behavior

- A conversation contains multiple user prompts, plans, reviews, executions, agent responses, and artifacts.
- The input remains available after a plan completes, fails, or is stopped.
- Refreshing the browser or returning later restores the selected conversation and its messages.
- A follow-up uses the current conversation by default. A New chat action explicitly starts an empty conversation.
- Each follow-up still creates its own execution session and safety review. Continuation does not bypass approval or safety checks.

### Artifact behavior

- When a task creates a file, NEXUS records the canonical absolute path, artifact type, and relevant metadata.
- A spreadsheet artifact records the workbook path, sheet name, headers, row identity key, and last update time.
- The planner receives a compact summary of the active artifacts. It does not receive all prior raw scraped content by default.
- Phrases such as "again", "same sheet", "update it", and "add this" resolve to a recent compatible artifact. If more than one compatible artifact exists, NEXUS asks the user which one to use.

### Spreadsheet behavior

- `create_excel` creates a new workbook only.
- `append_excel_rows` adds rows to an existing sheet, preserving existing sheets, formulas, widths, and content.
- `upsert_excel_rows` inserts a row when its key is new and updates it when the key already exists.
- For news, the default key is the canonical article URL. This prevents duplicate stories during repeated runs.
- Existing headers are validated before writing. Header mismatches stop the write and request confirmation or a mapping.

## Decisions

| Decision | Recommendation | Reason |
| --- | --- | --- |
| Continuity boundary | Persisted conversation, not browser memory | Works across refreshes and future visits |
| Execution boundary | Keep a new `Session` for each submitted turn | Preserves current execution, tracing, and safety model |
| Context passed to the model | Recent messages plus compact artifact summaries | Gives continuity without excessive token cost or leaking stale data |
| Spreadsheet update strategy | Use a workbook library such as `exceljs` | It can load, modify, and save `.xlsx` workbooks; the current custom writer only creates files |
| News de-duplication | Upsert by normalized URL | Stable, understandable, and useful for recurring research |
| Ambiguous references | Ask a clarifying question | Avoids silently updating the wrong file |

## Data Model

Add the following Prisma models. Existing `Session` and `StepLog` records remain intact.

```prisma
model Conversation {
  id        String        @id @default(uuid())
  userId    String
  title     String?
  createdAt DateTime      @default(now())
  updatedAt DateTime      @updatedAt
  user      User          @relation(fields: [userId], references: [id], onDelete: Cascade)
  messages  ChatMessage[]
  artifacts Artifact[]
  sessions  Session[]

  @@index([userId, updatedAt])
}

model ChatMessage {
  id             String       @id @default(uuid())
  conversationId String
  role           String       // user, assistant, system
  content        String
  metadata       Json?
  createdAt      DateTime     @default(now())
  conversation   Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)

  @@index([conversationId, createdAt])
}

model Artifact {
  id             String       @id @default(uuid())
  conversationId String
  type           String       // spreadsheet, file, folder, report
  name           String
  path           String
  metadata       Json         // sheetName, headers, uniqueKey, lastUpdatedAt
  createdAt      DateTime     @default(now())
  updatedAt      DateTime     @updatedAt
  conversation   Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)

  @@index([conversationId, type, updatedAt])
}
```

Add `conversationId String?` and a relation to the existing `Session` model. Keep it nullable for historic sessions, then make it required only after backfill if desired.

## API Contract

### Conversation endpoints

```text
POST   /api/conversations                         Create a conversation
GET    /api/conversations                         List the user's conversations
GET    /api/conversations/:conversationId         Load messages, artifacts, and recent sessions
POST   /api/conversations/:conversationId/messages Submit a new user turn and receive a plan
```

The message endpoint should:

1. Verify the conversation belongs to the authenticated user.
2. Save the user message.
3. Load a bounded planning context: approximately the last 10-20 messages and the active artifact summaries.
4. Ask the planner for either a normal execution plan or a clarification response.
5. Save the generated plan/assistant response and create a new `Session` connected to this conversation.
6. Return `{ conversationId, sessionId, plan, assistantMessage }`.

The existing `/api/plan` can remain temporarily as a compatibility wrapper that creates a conversation, submits the first message, and returns the same response shape.

### Artifact endpoints

Artifacts may initially be returned with conversation detail. Add dedicated endpoints only when the UI needs independent browsing or manual artifact management.

```text
GET /api/conversations/:conversationId/artifacts
```

All endpoints must enforce ownership using the authenticated user ID. Never trust a path or artifact ID supplied by the browser without resolving it through the database.

## Planner and Runtime Changes

### Planner input

Replace the current `planTask(prompt, userId)` call at the route boundary with a context-aware form such as:

```ts
planTask({ prompt, userId, conversationId, recentMessages, artifacts })
```

Add clear planner rules:

- Prefer the most recently updated compatible artifact for explicit references such as "same sheet".
- For a follow-up research request, use the existing file path, sheet name, and headers.
- Use `upsert_excel_rows` for recurring news/research datasets unless the user explicitly requests duplicates.
- Do not invent a file path, sheet, or headers when no compatible artifact exists.
- If the reference is ambiguous, return a clarification rather than an execution plan.

Only stable artifact metadata should reach the planner. Do not attempt to persist temporary browser selectors, live browser handles, or the full execution variable store between turns.

### Execution context

Continue resetting `ExecutionContext` for every execution. It is a transient, per-run variable store and should remain that way. Artifact metadata is the durable layer that replaces it for follow-ups.

At execution completion, inspect successful step results. When a step creates or modifies an Excel workbook, create or update an `Artifact` record. Store the resolved path returned by the executor, not an unverified path inferred from the prompt.

## Excel Implementation Plan

### 1. Add real workbook operations

Install one server-side `.xlsx` library, preferably `exceljs`, and isolate it behind `excelEngine.ts`.

Implement these functions:

```ts
createExcelFile(path, headers, rows, sheetName)
appendExcelRows(path, sheetName, headers, rows)
upsertExcelRows(path, sheetName, headers, rows, uniqueKeyColumn)
inspectExcelSheet(path, sheetName)
```

`inspectExcelSheet` returns the actual header row and sheet names. `appendExcelRows` validates headers before writing. `upsertExcelRows` builds an index from the existing key column, updates matching rows, and appends new rows.

### 2. Replace the misleading capability

Keep `create_excel`, but replace the behavior currently behind `excel_write` with two explicit capabilities:

```ts
| 'append_excel_rows'
| 'upsert_excel_rows'
```

Add matching cases to:

- `server/src/types/index.ts`
- planner valid-capability validation and system prompt
- `server/src/executor/stepExecutor.ts`
- `server/src/executor/reactLoop.ts`
- tool registry, if the registry remains authoritative for validation

Use parameters like:

```json
{
  "path": "C:\\Users\\...\\Desktop\\AI-News.xlsx",
  "sheet_name": "AI News",
  "headers": ["Published", "Title", "URL", "Summary"],
  "rows": [["2026-12-17", "...", "https://...", "..."]],
  "unique_key_column": "URL"
}
```

### 3. File safety

- Resolve and validate paths server-side.
- Permit updates only to artifacts owned by the active conversation unless the user explicitly selects another file.
- Before overwriting, write to a temporary sibling file and atomically replace the original where the platform allows it.
- Preserve a timestamped backup for the first implementation or offer it behind a configuration flag.
- Do not open Excel automatically on every update if it disrupts a continuing run; open it only on create, explicit user request, or final task completion.

## Frontend Plan

### Conversation UI

Replace the single task-form state with:

- a conversation list or a New chat button;
- a scrollable message timeline that displays the user message, plan, review, execution status, result, and linked artifacts;
- a persistent composer at the bottom;
- a compact artifacts panel showing the workbook name, sheet, and last update;
- an execution control area that retains the existing confirm/stop interaction.

`useAgentWorkflow` should own `conversationId`, messages, artifacts, and the active execution session. It must stop clearing all state before a new prompt. Instead, it should append a pending user message and submit it to the selected conversation.

### Suggested state separation

```text
Conversation state: conversationId, messages, artifacts, loading history
Execution state: active sessionId, current plan, review, step progress
```

This prevents a finished execution from erasing the chat while still allowing only one active execution per conversation initially.

## Delivery Phases

### Phase 0: Confirm UX and policy decisions

Deliverables:

- Confirm whether each follow-up needs an explicit Plan and Execute confirmation, or whether safe follow-ups can auto-run.
- Confirm the retention policy for chat history and local file paths.
- Confirm that URL is the default news deduplication key.

Recommended initial choice: preserve the existing confirmation workflow, retain data until user deletes the conversation, and use URL deduplication.

### Phase 1: Safe Excel updates

Deliverables:

- `exceljs` integration.
- Append, upsert, and inspect functions with unit tests.
- Explicit `append_excel_rows` and `upsert_excel_rows` capabilities.
- Planner instructions and a test prompt for updating a known workbook.

Exit criteria: a manually supplied workbook path can be updated without replacing its existing rows or sheets.

### Phase 2: Persistent conversation foundation

Deliverables:

- Prisma migration for Conversation, ChatMessage, Artifact, and `Session.conversationId`.
- Conversation and message services/routes with user ownership checks.
- Compatibility wrapper for existing `/api/plan` callers.

Exit criteria: a conversation survives refresh, and its messages and completed sessions can be loaded.

### Phase 3: Context-aware planning and artifact registration

Deliverables:

- Bounded conversation context builder.
- Planner support for artifact references and clarification responses.
- Artifact registration after successful Excel create/update steps.
- Deterministic selection of the latest compatible spreadsheet artifact.

Exit criteria: within one persisted conversation, "update the same sheet" resolves to the recorded workbook and produces an update plan.

### Phase 4: Chat UI

Deliverables:

- Persistent message composer after completion.
- Conversation loading and New chat UI.
- Message timeline and artifacts panel.
- Reconnection/refresh behavior.

Exit criteria: user can complete a task and submit a follow-up in the same visible chat without losing the original run.

### Phase 5: Reliability and polish

Deliverables:

- Duplicate handling, header mismatch UX, artifact selection UI, and clear completion messages.
- Integration and end-to-end tests.
- Observability for conversation ID, artifact ID, workbook operation, and rows inserted/updated.

Exit criteria: repeat news updates reliably append only new stories and produce an auditable execution history.

## Acceptance Tests

### Primary flow

1. Create a chat and submit: "Find the top 5 AI news stories and create an Excel sheet with title, URL, and summary."
2. Approve and execute the plan.
3. Verify the chat displays the workbook artifact and its resolved path.
4. In the same chat, submit: "Find the latest AI news and update that same sheet."
5. Verify the planner selects the existing artifact and emits `upsert_excel_rows`, not `create_excel`.
6. Approve and execute.
7. Verify the same workbook has new rows, preserves the original rows and formatting, and does not duplicate matching URLs.

### Negative and edge cases

- Two spreadsheets in one chat: "Update the sheet" triggers a clarification when no single compatible sheet is clear.
- Refresh after the first run: the selected conversation, workbook artifact, and messages reload.
- A workbook moved/deleted outside NEXUS: the plan/executor reports a clear missing-file error and asks whether to recreate it.
- Header changes made manually: update stops with the discovered headers and requests a mapping or confirmation.
- Another user's conversation or artifact ID returns 404, not data.
- A failed update never leaves a corrupted workbook; the original remains available.

## Testing Strategy

- Unit tests for workbook create, append, upsert, duplicate detection, header validation, and missing files.
- Service tests for conversation ownership, artifact registration, and context construction.
- Route tests for authenticated conversation/message endpoints.
- Planner contract tests verifying that the right capability is selected from supplied artifact context.
- End-to-end test covering create workbook -> refresh -> follow-up -> upsert same workbook.
- Manual test with a workbook that contains formulas, an additional sheet, and formatting to confirm preservation.

## Risks and Mitigations

| Risk | Mitigation |
| --- | --- |
| The model chooses the wrong file | Resolve only from stored compatible artifacts; clarify if ambiguous |
| Context grows too large | Pass recent messages and compact artifact summaries; summarize older history |
| Workbook corruption | Use a library designed for editing `.xlsx`, temporary writes, and backups |
| Duplicate news | Normalize and upsert by URL; record inserted and updated counts |
| Sensitive local paths in prompts | Keep paths in server-side artifact context; expose only the minimum needed to the model and UI |
| Multiple simultaneous updates | Start with one active execution per conversation and add a lock around artifact writes |

## Recommended First Milestone

Build Phase 1 and the minimum parts of Phases 2-3 together: true Excel upsert, a single persisted conversation, artifact registration, and one follow-up endpoint. This gives the requested "do it again in the same chat and update the same sheet" behavior before investing in a full chat-history interface.

The implementation is complete for the milestone when the primary acceptance flow passes after a browser refresh.
