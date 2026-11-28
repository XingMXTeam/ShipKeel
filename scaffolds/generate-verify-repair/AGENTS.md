# AGENTS.md — `@shipkeel/generate-verify-repair`（L1 局部约束）

> 本文件承接 L1「生成-验证-修复」起步脚手架的局部约束。全仓契约 C1–C11 见根目录 [AGENTS.md](../../AGENTS.md)。

## 依赖预算

- 运行时零依赖。不要在本子包引入 npm 运行时依赖（TypeScript / tsx / `@types/node` 由根 workspace 提供）。
- 探针、模型客户端和事件日志都留在本包内，不要抽成全仓共享运行时。

## 常用命令

```bash
npm run typecheck
npm test            # node:test，全部离线
npm run build
npm run smoke       # 构建后跑 dist CLI --demo
```

## 不可破坏的局部约束

1. **硬探针失败由代码触发修复（C4）**。QA 模型可以把验收项标成 pass，只要 `hasProbeFailure` 为真，流水线仍进入修复。
2. **修复有两道刹车（C7）**。`MAX_FIX_ROUNDS = 3`。连续两轮失败签名相同则 `stalled`，不再把轮次打满。
3. **分数和文件哈希由代码计算（C1）**。模型不填 `qaScore`，也不填产物 SHA-256。哈希对不上的审查整份丢弃。
4. **三模式（C8）**。`real` / `mock` / `replay`。单测与冒烟不访问网络。`real` 只读 `LLM_BASE_URL` 与 `LLM_API_KEY`。
5. **增量修改遇到回放降级则拒绝保存**。配置模式不是 `replay`，但完成结果变成 `replay` 时，若已有当前文件，抛错且不写 `snapshot.json`。
6. **事件落盘（C9）**。每步追加 `events.jsonl`，成功结束才写 `snapshot.json`。库代码不要 `console.log`。
