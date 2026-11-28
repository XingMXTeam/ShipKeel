import type { DisclosedFile, Expr, Fact, IndicatorDef, MetricsFile } from "./types.js";

export interface ComputeResult {
  ok: boolean;
  values: Record<string, string>;
  missing: string[];
  unitErrors: string[];
}

export function computeIndicators(facts: Fact[], metrics: MetricsFile): ComputeResult {
  const byId = new Map(facts.map((fact) => [fact.id, fact]));
  const missing = metrics.requiredFacts.filter((id) => !byId.has(id));
  const unitErrors = metrics.requiredFacts.flatMap((id) => {
    const fact = byId.get(id);
    if (!fact || fact.unit === metrics.unit) return [];
    return [`${id} 的单位是 ${fact.unit}，口径要求 ${metrics.unit}`];
  });
  if (missing.length > 0 || unitErrors.length > 0) {
    return { ok: false, values: {}, missing, unitErrors };
  }
  const values: Record<string, string> = {};
  for (const indicator of metrics.indicators) {
    values[indicator.id] = evalIndicator(indicator, byId, metrics.percentDigits);
  }
  return { ok: true, values, missing: [], unitErrors: [] };
}

function evalIndicator(indicator: IndicatorDef, byId: Map<string, Fact>, digits: number): string {
  if (indicator.expression.op !== "pct") {
    throw new Error(`${indicator.id} 的表达式必须以 pct 结尾，百分比由代码格式化`);
  }
  const numeric = evalNumber(indicator.expression.value, byId);
  return (numeric * 100).toFixed(digits);
}

function evalNumber(expr: Expr, byId: Map<string, Fact>): number {
  switch (expr.op) {
    case "fact": {
      const fact = byId.get(expr.id);
      if (!fact) throw new Error(`缺键 ${expr.id}`);
      return fact.value;
    }
    case "avg": {
      if (expr.ids.length === 0) throw new Error("avg 缺少事实键");
      let sum = 0;
      for (const id of expr.ids) sum += evalNumber({ op: "fact", id }, byId);
      return sum / expr.ids.length;
    }
    case "sub": {
      if (expr.args && expr.args.length > 0) {
        const first = expr.args[0];
        if (!first) throw new Error("sub 缺少参数");
        let value = evalNumber(first, byId);
        for (const arg of expr.args.slice(1)) value -= evalNumber(arg, byId);
        return value;
      }
      const head = expr.ids?.[0];
      if (!head) throw new Error("sub 缺少事实键");
      let value = evalNumber({ op: "fact", id: head }, byId);
      for (const id of expr.ids?.slice(1) ?? []) value -= evalNumber({ op: "fact", id }, byId);
      return value;
    }
    case "div": {
      const denominator = evalNumber(expr.den, byId);
      if (denominator === 0) throw new Error("除数为 0");
      return evalNumber(expr.num, byId) / denominator;
    }
    case "pct":
      throw new Error("pct 只能作为指标根节点");
    default: {
      const neverExpr: never = expr;
      throw new Error(`未知算子 ${JSON.stringify(neverExpr)}`);
    }
  }
}

export interface ReconcileResult {
  pass: boolean;
  roa: string;
  roae: string;
  missing: string[];
  detail: string;
  signature: string;
}

export function reconcile(
  computed: ComputeResult,
  metrics: MetricsFile,
  disclosed: DisclosedFile,
): ReconcileResult {
  if (!computed.ok) {
    const detail = computed.missing.length > 0
      ? `缺键：${computed.missing.join(", ")}——回图谱重取，不许估算`
      : `单位不一致：${computed.unitErrors.join("；")}——不许换算猜测`;
    return {
      pass: false,
      roa: "",
      roae: "",
      missing: computed.missing,
      detail,
      signature: JSON.stringify({
        missing: computed.missing,
        unitErrors: computed.unitErrors,
        values: {},
      }),
    };
  }

  const lines: string[] = [];
  let pass = true;
  for (const indicator of metrics.indicators) {
    const actual = computed.values[indicator.id] ?? "";
    const expected = disclosed[indicator.disclosedKey] ?? "";
    if (actual !== expected) {
      pass = false;
      lines.push(`${indicator.id} 算得 ${actual}，披露 ${expected}——${indicator.mismatchHint}`);
    }
  }
  const roa = computed.values.ROA ?? "";
  const roae = computed.values.ROAE ?? "";
  return {
    pass,
    roa,
    roae,
    missing: [],
    detail: pass ? "对账通过：与披露值一致" : lines.join("；"),
    signature: JSON.stringify({
      missing: [],
      unitErrors: [],
      values: computed.values,
    }),
  };
}
