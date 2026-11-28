# AGENTS.md — `@shipkeel/durable-graph`（L3 局部约束）

> 本文件承接 L3「持久状态图 + 人工审批」起步脚手架的局部约束。全仓契约 C1–C11 见根目录 [AGENTS.md](../../AGENTS.md)。

## 依赖预算

- 运行时只允许 `@langchain/langgraph` 与 `@langchain/langgraph-checkpoint-sqlite`（后者带 `better-sqlite3`）。
- 不要把 LangGraph 提升成根包或别的脚手架的依赖。plan-execute 与 generate-verify-repair 仍保持各自原来的依赖预算。

## 常用命令

```bash
npm run typecheck
npm test     # node:test。MemorySaver、本地 SQLite、mock / replay 都不访问网络
npm run build
npm run smoke
```

## 不可破坏的局部约束

1. **公式结果由代码按数据文件计算（C1）**。`metrics.json` 是口径，`disclosed.json` 是披露值。模型只交事实键和从图谱抄来的事实，不交 ROA / ROAE。
2. **分析员工具只有 `query_graph` 与 `save_fact`（C2）**。名单必须与 `domain/finance/skills/analyze/spec.md` 的 frontmatter 一致。
3. **真值只有 `save_fact` 一条写入路径（C6）**。外部工程手的工具只有 `query_graph` 与 `read_facts`。它输出的提议由 `applyCorrectionProposals` 逐条走同一校验；非法提议拒绝落盘。
4. **对账 pass / fail 由代码判定（C4）**。缺键或单位不是口径单位时不算百分比，也不做换算。
5. **返工最多 3 轮，失败签名连续相同则提前升级（C7）**。工程手只进入一次。
6. **写入已批准的真值快照、以及把工程手提议写入事实之前，都必须 `interrupt`（C10）**。未批准不得写 `ground-truth.json`，也不得调用工程手。
7. **检查点（C10）**。单测默认 `MemorySaver`。本地续跑用 `SqliteSaver`，按 `thread_id` 取回。恢复时要重新注入模型与图谱客户端，它们不进检查点。
8. **模型与图谱都是 `real` / `mock` / `replay`（C8）**。测试不得依赖真实 Key 或网络。
