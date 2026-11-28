# `@shipkeel/durable-graph`

> ShipKeel **L3（持久状态图 + 人工审批）** 起步脚手架。场景是财报指标：查图谱、落事实、代码计算、与披露值对账、失败则返工，仍失败则在人工批准后请只读工程手给修正提议。
>
> 设计来源是 [finance 案例](../../playbook/cases/finance.md) 和 [finance-blueprint](../../playbook/cases/finance-blueprint/README.md)。拷进自己的仓库后替换口径数据、图谱适配和模型。它不是必须接入的共享运行时。

## 图

`analyst → compute/reconcile → 条件边`

- 对账通过：`interrupt(write_ground_truth)`，批准后才写 `ground-truth.json`。
- 缺键或算错，且还有返工额度、失败签名也变了：回到 `analyst`。缺键只补缺的；数值对不上则把口径键再查一遍。
- 连续两轮签名相同，或返工已达 3 轮：`interrupt(escalate_assistant)`。拒绝则结束，工程手不会被调用。
- 批准升级后，工程手只读，交回提议。再一次 `interrupt(write_ground_truth)` 之后，提议才逐条走过 `save_fact`。然后重新计算和对账。工程手只进入一次。

检查点：

- 单测用 LangGraph `MemorySaver`。
- 本地运行用 `SqliteSaver`（`durable-graph --demo --checkpointer sqlite --db <file>`）。新进程用同一个 `thread_id` 接着跑。

## 数据而不是一句总则

| 文件 | 作用 |
|---|---|
| `domain/finance/data/metrics.json` | 事实键、逐项公式、对账失败时的提示 |
| `domain/finance/data/disclosed.json` | 披露值。示例是 `1.28` / `14.49` |
| `domain/finance/data/passages.json` | 离线图谱夹具 |
| `domain/finance/schemas/facts.schema.json` | `save_fact` 的字段 |
| `domain/finance/skills/analyze/spec.md` | 提示词侧工具白名单和逐项口径 |

公式求值只认 `fact` / `avg` / `sub` / `div` / `pct`。百分比格式由代码按 `percentDigits` 生成。

## 三模式

模型与图谱客户端都支持 `real` / `mock` / `replay`。

- `mock`：测试注入的确定性响应。
- `replay`：按磁带回放；图谱磁带缺键时失败，不编造命中。
- `real`：模型走 OpenAI 兼容 HTTP；图谱向 `{LIGHTRAG_BASE_URL}/query` POST `{ keys }`。

## 和原型之间的空档

仓库里没有 `final.ts`。这张图是按案例和蓝图补齐的，不是那个文件的逐行移植。另外三件事没有假装已经做完：

- 真实 LightRAG 的查询体是自然语言，响应也不是本脚手架的 `passages` JSON。`createRealGraph` 是留给部署时改的适配口。
- 工程手是符合案例契约的只读客户端（提议 + `save_fact`），不是内置的 Pi 运行时。
- `passages.json` 里的 `structured` 字段只给 mock / replay 夹具，方便参考分析员原样抄数。不要把它理解成 LightRAG 的真实响应。

## 快速开始

在仓库根目录 `npm install` 之后：

```bash
npm run verify    # 本包：typecheck + 离线单测 + 构建 + demo 冒烟
npm run start     # MemorySaver demo，进程内批准一次写入
```

离线单测覆盖：缺键返工、相同签名提前升级、打满返工上限、未批准不调用工程手、提议被 schema 拒绝、`interrupt` 之后用新的 SQLite 连接按 `thread_id` 续跑、模型与图谱的三模式。

环境变量示例见 [.env.example](.env.example)。局部约束见 [AGENTS.md](AGENTS.md)。
