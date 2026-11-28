export const MAX_FIX_ROUNDS = 3;

export type ProviderMode = "real" | "mock" | "replay";

export type StageName = "planner" | "architect" | "engineer" | "qa" | "engineer-repair";

export interface GeneratedFile {
  path: string;
  content: string;
}

export interface PlannerPayload {
  title: string;
  prd: string;
  acceptance: string[];
}

export interface ArchitectPayload {
  files: string[];
  components: string[];
  data: string[];
  notes: string;
}

export interface EngineerPayload {
  files: GeneratedFile[];
  summary: string;
}

export interface ProbeReport {
  compileErrors: string[];
  runtimeErrors: string[];
  blankScreen: boolean;
}

export interface StaticVerifyReport {
  ok: boolean;
  errors: string[];
}

export type QaLabel = "pass" | "fail" | "unverified";

export interface QaVerdict {
  criterion: string;
  verdict: QaLabel;
  reason: string;
}

export interface QaResult {
  verdicts: QaVerdict[];
  qaScore: number;
  fixInstruction?: string;
  filesSha256: string;
}

export interface ReviewReport {
  filesSha256: string;
  verdicts: QaVerdict[];
}

export interface StageInput {
  stage: StageName;
  prompt: string;
  plan?: PlannerPayload;
  design?: ArchitectPayload;
  acceptance?: string[];
  probe?: ProbeReport;
  currentFiles?: GeneratedFile[];
  fixInstruction?: string;
  history?: Array<{ role: "user" | "agent"; content: string }>;
}

export interface CompletionMeta {
  mode: ProviderMode;
  label?: string;
  fallback?: boolean;
  usage?: { tokensIn: number; tokensOut: number };
}

export interface LlmCompletion {
  text: string;
  meta: CompletionMeta;
}

export interface LlmProvider {
  readonly mode: ProviderMode;
  complete(input: StageInput): Promise<LlmCompletion>;
}

export type AgentName = "planner" | "architect" | "engineer" | "qa";

export type AgentEventType = "plan" | "design" | "file" | "probe" | "review" | "verdict" | "fix" | "error";

export interface AgentEventRecord {
  seq: number;
  runId: string;
  agent: AgentName;
  type: AgentEventType;
  payload: unknown;
}

export interface PipelineResult {
  plan: PlannerPayload;
  design: ArchitectPayload;
  files: GeneratedFile[];
  summary: string;
  qaScore: number;
  qaRounds: number;
  exhausted: boolean;
  stalled: boolean;
  filesSha256: string;
  runDir: string;
}
