export interface Fact {
  id: string;
  name: string;
  value: number;
  unit: string;
  period: string;
  source: string;
}

export interface CorrectionProposal extends Fact {
  reason: string;
}

export type Expr =
  | { op: "fact"; id: string }
  | { op: "avg"; ids: string[] }
  | { op: "sub"; ids?: string[]; args?: Expr[] }
  | { op: "div"; num: Expr; den: Expr }
  | { op: "pct"; value: Expr };

export interface IndicatorDef {
  id: string;
  disclosedKey: string;
  mismatchHint: string;
  expression: Expr;
}

export interface MetricsFile {
  id: string;
  description: string;
  unit: string;
  percentDigits: number;
  requiredFacts: string[];
  indicators: IndicatorDef[];
}

export interface DisclosedFile {
  [key: string]: string;
}

export interface StructuredFact {
  name: string;
  value: number;
  unit: string;
  period: string;
}

/** 图谱命中。structured 只存在于 mock / replay 夹具里；真实 LightRAG 文本不保证带这个字段。 */
export interface GraphHit {
  key: string;
  text: string;
  source: string;
  structured?: StructuredFact;
}

export type ProviderMode = "real" | "mock" | "replay";

export interface ToolCall {
  name: string;
  input: Record<string, unknown>;
}

export interface ModelTurn {
  stage: "analyst" | "assistant";
  round: number;
  missing: string[];
  detail: string;
  passageKeys: string[];
  factIds: string[];
  passages: Array<GraphHit & { textExcerpt: string }>;
}

export interface ModelResult {
  toolCalls: ToolCall[];
  proposals: CorrectionProposal[];
  meta: { mode: ProviderMode; fallback?: boolean };
}

export interface ModelClient {
  readonly mode: ProviderMode;
  complete(turn: ModelTurn): Promise<ModelResult>;
}

export interface GraphClient {
  readonly mode: ProviderMode;
  query(keys: string[]): Promise<GraphHit[]>;
}

export interface Approval {
  approved: boolean;
}
