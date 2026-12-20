/**
 *  
 *
 *
 *  
 *   + browser_screenshot_analyze  (NEW — Vision fallback capability)
 *
 * Already present from Week 2:
 *   + browser_wait_for_element
 *   + browser_get_page_state
 */

// ─── Capability Union ─────────────────────────────────────────────────────────
// This is the exhaustive list of all capabilities the planner can emit.
// Add new capabilities here AND in:
//   1. stepExecutor.ts executeStep() switch
//   2. planner.ts VALID_CAPABILITIES set
//   3. planner.ts STATIC_SYSTEM_PROMPT capability catalog

export type Capability =
  // Browser automation
  | 'browser_open'
  | 'browser_click'
  | 'browser_fill'
  | 'browser_read_page'
  | 'browser_extract_results'
  | 'browser_wait_for_element'      
  | 'browser_get_page_state'       
  | 'browser_screenshot_analyze' 
  | 'browser_screenshot'    

  // App automation
  | 'open_application'
  | 'app_find_window'
  | 'app_focus_window'
  | 'app_click'
  | 'app_type'
  | 'app_screenshot'
  | 'app_verify'

  // System
  | 'type_text'
  | 'run_shell_command'
  | 'set_wallpaper'

  // Files
  | 'create_file'
  | 'create_folder'
  | 'create_excel'
  | 'append_excel_rows'
  | 'upsert_excel_rows'
  | 'download_file'

  // Utility
  | 'wait'
  | 'whatsapp_send'
  | 'whatsapp_get_chats'
  | 'whatsapp_call';

// ─── Step Parameters ──────────────────────────────────────────────────────────

export interface StepParameters {
  // browser_open
  url?: string;

  // browser_click / browser_fill / browser_wait_for_element
  selector?: string;
  element_index?: number;
  value?: string;
  seconds?: number;

  // browser_read_page / browser_extract_results
  variable_name?: string;
  topic?: string;
  count?: number;

  // browser_screenshot_analyze  (Week 3)
  target_description?: string;
  action?: 'click' | 'fill';

  // open_application / app_*
  app_name?: string;
  element_name?: string;
  text?: string;

  // create_file / create_folder / create_excel / download_file
  path?: string;
  file_path?: string;
  destination?: string;
  content?: string;

  // create_excel / append_excel_rows / upsert_excel_rows
  headers?: string[];
  columns?: string[];
  rows?: string[][];
  sheet_name?: string;
  unique_key_column?: string;

  // run_shell_command
  command?: string;

  // set_wallpaper
  query?: string;

  // whatsapp_send / whatsapp_get_chats / whatsapp_call
  contact?: string;
  message?: string;
  limit?: number;
  call_type?: 'voice' | 'video';
}


// ─── Plan Step ────────────────────────────────────────────────────────────────

export interface PlanStep {
  step_number: number;
  capability: Capability;
  parameters: StepParameters;
  description: string;
  safety_risk?: 'low' | 'medium' | 'high';
}


// ─── Plan ─────────────────────────────────────────────────────────────────────

export interface Plan {
  steps: PlanStep[];
  reasoning?: string;
  intent?: string;
  summary?: string;
  confidence?: number;
  requires_confirmation?: boolean;
}


// ─── Step Result ──────────────────────────────────────────────────────────────

export interface StepResult {
  success: boolean;
  message?: string;
  url?: string;
  title?: string;
  content?: string;
  results?: unknown[];
  navigated?: boolean;
  warning?: string;
  strategy?: string;       // Which tier/selector won (for logging)
  error?: string;
  path ?: string;          // For screenshots or files
  [key: string]: unknown;  // Allow additional properties from executors
}


// ─── Session ──────────────────────────────────────────────────────────────────

export interface Session {
  sessionId: string;
  userId: string;
  plan: Plan;
  status: string;
  currentStep: number;
  stopped: boolean;
  conversationId?: string;
}


// ─── WebSocket Message Types ──────────────────────────────────────────────────

export type WsMessageType =
  | 'connected'
  | 'planning'
  | 'plan_ready'
  | 'execution_start'
  | 'step_start'
  | 'step_complete'
  | 'step_error'
  | 'safety_check'
  | 'execution_complete'
  | 'execution_failed'
  | 'execution_stopped'
  | 'error';

export interface WsMessage {
  type: WsMessageType;
  message?: string;
  sessionId?: string;
  plan?: Plan;
  totalSteps?: number;
  stepNumber?: number;
  step?: PlanStep;
  result?: StepResult;
  duration?: number;
  error?: string;
  results?: StepExecutionResult[];
  summary?: {
    total: number;
    success: number;
    failed: number;
    duration: number;
  };
}


// ─── Step Execution Result ────────────────────────────────────────────────────

export interface StepExecutionResult {
  stepNumber: number;
  success: boolean;
  result?: StepResult;
  error?: string;
  duration?: number;
}

export interface ReviewResult {
  verdict: 'SAFE' | 'REVIEW_REQUIRED' | 'UNSAFE';
  confidence: number;
  risks: string[];
  safe_steps: number[];
  risky_steps: number[];
  recommendation: string;
}

export interface TraceStepRecord {
  id: string;
  traceId: string;
  stepNumber: number;
  capability: string;
  description: string;
  status: string;
  error?: string | null;
  result?: Record<string, unknown> | null;
  screenshotPath?: string | null;
  llmLatencyMs?: number | null;
  executionLatencyMs?: number | null;
  tokenUsage?: number | null;
  startedAt: string;
  completedAt?: string | null;
}

export interface TraceRecord {
  id: string;
  userId: string;
  sessionId?: string | null;
  prompt: string;
  summary?: string | null;
  status: string;
  provider?: string | null;
  totalSteps: number;
  successfulSteps: number;
  failedSteps: number;
  totalTokens: number;
  llmLatencyMs: number;
  executionLatencyMs: number;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  traceSteps?: TraceStepRecord[];
}

export interface UserWebhookConfig {
  id: string;
  userId: string;
  name?: string | null;
  url: string;
  events: string[];
  active: boolean;
  headers?: Record<string, string> | null;
  createdAt: string;
  updatedAt: string;
}

export interface ToolExecutionContext {
  userId?: string;
  sessionId?: string;
  traceId?: string;
  metadata?: Record<string, unknown>;
}

export interface ToolDefinition<TParams = Record<string, unknown>> {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  source: 'builtin' | 'mcp';
  handler: (params: TParams, context?: ToolExecutionContext) => Promise<unknown>;
  metadata?: Record<string, unknown>;
}


// ─── Request Body Types ───────────────────────────────────────────────────────

export interface PlanRequest {
  prompt: string;
  source?: CommandSource;
  autoExecute?: boolean;
}

export type CommandSource = 'text' | 'voice';

export interface ExecuteRequest {
  sessionId: string;
}

export interface StopRequest {
  sessionId: string;
}

export interface ReviewRequest {
  plan: Plan;
}


// ─── Execution Log Entry ──────────────────────────────────────────────────────

export interface ExecutionLogEntry {
  sessionId:     string;
  taskPrompt:    string;
  timestamp:     string;
  totalSteps:    number;
  failedSteps:   number;
  overallSuccess: boolean;
  successRate:   number;
  durationMs:    number;
  steps: Array<{
    stepIndex:    number;
    capability:   Capability;
    description:  string;
    success:      boolean;
    strategy?:    string;
    errorMessage?: string;
    durationMs:   number;
    retryCount:   number;
    pageUrl?:     string;
  }>;
}
