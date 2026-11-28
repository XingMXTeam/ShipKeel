/**
 * 日志写到 stderr，stdout 只留给 CLI 的结构化结果。
 */
const LEVELS = ["debug", "info", "warn", "error"] as const;
type LogLevel = (typeof LEVELS)[number];

const ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function currentLevel(): LogLevel {
  const raw = (process.env.GVR_LOG_LEVEL ?? "warn").toLowerCase();
  return (LEVELS as readonly string[]).includes(raw) ? (raw as LogLevel) : "warn";
}

function emit(level: LogLevel, args: unknown[]): void {
  if (ORDER[level] < ORDER[currentLevel()]) return;
  const stamp = new Date().toISOString().slice(11, 23);
  process.stderr.write(`[${stamp}] ${level.toUpperCase().padEnd(5)} ${args.map(String).join(" ")}\n`);
}

export function log(...args: unknown[]): void {
  emit("info", args);
}

export function logError(...args: unknown[]): void {
  emit("error", args);
}
