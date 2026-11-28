export const ANALYST_TOOLS = ["query_graph", "save_fact"] as const;
export const ASSISTANT_TOOLS = ["query_graph", "read_facts"] as const;
export const MAX_REWORK_ROUNDS = 3;
export const MAX_ANALYST_MODEL_TURNS = 2;

export class ToolNotAllowedError extends Error {
  readonly tool: string;
  readonly allowed: readonly string[];

  constructor(tool: string, allowed: readonly string[]) {
    super(`拒绝工具 ${tool}。允许的工具：${allowed.join(", ")}`);
    this.name = "ToolNotAllowedError";
    this.tool = tool;
    this.allowed = allowed;
  }
}

export function assertToolsAllowed(calls: Array<{ name: string }>, allowed: readonly string[]): void {
  for (const call of calls) {
    if (!allowed.includes(call.name)) throw new ToolNotAllowedError(call.name, allowed);
  }
}
