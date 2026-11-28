import { loadFactsSchema, loadMetrics } from "./load.js";
import type { Fact, MetricsFile } from "./types.js";

export const REQUIRED_FACT_FIELDS = ["id", "name", "value", "unit", "period", "source"] as const;

let cachedUnits: readonly string[] | undefined;

export function factUnits(): readonly string[] {
  if (!cachedUnits) cachedUnits = loadFactsSchema().properties.unit.enum;
  return cachedUnits;
}

export type FactValidation =
  | { ok: true; fact: Fact }
  | { ok: false; reason: string };

export function validateFact(input: unknown, metrics: MetricsFile = loadMetrics()): FactValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, reason: "事实必须是对象" };
  }
  const body = input as Record<string, unknown>;
  const extra = Object.keys(body).filter((key) => !REQUIRED_FACT_FIELDS.includes(key as typeof REQUIRED_FACT_FIELDS[number]));
  if (extra.length > 0) return { ok: false, reason: `含有未声明字段 ${extra.join(", ")}` };

  const id = readString(body.id);
  const name = readString(body.name);
  const period = readString(body.period);
  const source = readString(body.source);
  const unit = readString(body.unit);
  if (!id) return { ok: false, reason: "缺少 id" };
  if (!metrics.requiredFacts.includes(id)) return { ok: false, reason: `未知事实键 ${id}` };
  if (!name) return { ok: false, reason: `${id} 缺少 name` };
  if (typeof body.value !== "number" || !Number.isFinite(body.value)) {
    return { ok: false, reason: `${id} 的 value 必须是有限数字` };
  }
  if (!unit || !factUnits().includes(unit)) return { ok: false, reason: `${id} 的 unit 不在枚举内` };
  if (!period) return { ok: false, reason: `${id} 缺少 period` };
  if (!source) return { ok: false, reason: `${id} 缺少 source` };
  return { ok: true, fact: { id, name, value: body.value, unit, period, source } };
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
