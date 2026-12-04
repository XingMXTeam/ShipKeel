# TLA+ 形式化状态机验证模型（ShipKeel 全仓 3 大脚手架）

本目录收录对 ShipKeel 全部 3 个脚手架（`plan-execute`、`generate-verify-repair`、`durable-graph`）中 **7 个隐式状态机** 建立的标准 TLA+（Leslie Lamport）数学规约与穷举状态空间校验器。

## 七个隐式状态机与已证漏洞（V1–V11）

| # | TLA+ 模块 | 所属脚手架与源码 | 覆盖的不变式与已证漏洞 |
|---|---|---|---|
| 1 | `OrchestratorRouting.tla` | `scaffolds/plan-execute`: `orchestrator.ts`, `domain-skill.ts`, `review.ts` | **V1**（`routeSkill` 失败兜底到写 skill `init`）、**V2**（`runInit` 吞掉 Schema 校验失败继续执行）、**V3**（`runInit` 硬编码 `build/executor.js` 绕过只读域）、**V4**（`runFix` 吞掉失败恒返 `success: true`）、**V5**（`runReview` 未限制工具白名单）、**V6**（`orchestrator` 未把 `execution.success === false` 纳入 `blocked`） |
| 2 | `SessionAllowlist.tla` | `scaffolds/plan-execute`: `sdk-client.ts` | **V7**（`allowedTools: []` 因 `.length` 为假值被当成 `undefined` 放行全部工具） |
| 3 | `PipelineEngine.tla` | `scaffolds/plan-execute`: `pipeline-engine.ts`, `pipeline-state.ts` | **V8**（`runForeach` / `when` 表达式抛 `ExpressionError` 时步骤状态卡死在 `running`） |
| 4 | `ParallelPool.tla` | `scaffolds/plan-execute`: `parallel.ts` | **V9**（`continueOnError: false` 且 `concurrency >= 2` 时无共享 `aborted` 标志，兄弟 worker 继续派发新任务并覆盖运行中槽位） |
| 5 | `McpSession.tla` | `scaffolds/plan-execute`: `mcp-client.ts` | **V10**（并发 `retryWithReInit` 互相清空 `sessionId`，且重建失败后仍用 `initialized=false` 发送 `tools/call`） |
| 6 | `GenerateVerifyRepair.tla` | `scaffolds/generate-verify-repair`: `pipeline.ts` | **V11**（增量修改 `currentFiles` 存在时，QA/修复循环中触发回放降级未中止，导致回放夹具覆盖用户版本） |
| 7 | `DurableFinanceGraph.tla` | `scaffolds/durable-graph`: `graph.ts`, `route.ts` | 验证 L3 持久状态图的全部条件边、人工审批（C10）与返工上限（C7）不变式（0 违例） |

## 运行方式

### 1. 零依赖离线穷举校验（Node.js BFS，与 `.tla` 规约 1:1 对齐）

```bash
node formal/verify-tla.mjs
```

### 2. 使用 Leslie Lamport 官方 TLC 模型检验器（需本机安装 JDK 与 `tla2tools.jar`）

```bash
for m in OrchestratorRouting SessionAllowlist PipelineEngine ParallelPool McpSession GenerateVerifyRepair DurableFinanceGraph; do
  java -cp tla2tools.jar tlc2.TLC -config formal/tla/${m}.cfg formal/tla/${m}.tla
done
```
