# `@shipkeel/generate-verify-repair`

> ShipKeel **L1（固定流水线）+ 生成-验证-修复** 的无界面起步脚手架。
>
> 控制流抽自 [Atoms `pipeline.ts`](https://github.com/XingMXTeam/Atoms/blob/main/src/lib/agents/pipeline.ts)，案例说明见 [playbook/cases/atoms.md](../../playbook/cases/atoms.md)。拷进自己的仓库后替换探针和提示词。它不是 Studio，也不是全仓共享运行时。

## 流水线

1. **代码写死的串联**：`planner` → `architect` → `engineer`。每步只收结构化 JSON。
2. **验证**：预览探针与静态探针并发，编译错误合并。`hasProbeFailure`（编译错误、运行时错误、白屏）由代码决定要不要修。
3. **QA 只解释探针覆盖不了的验收项**。它不能把硬失败改判为通过。可选审查必须带回代码刚算的文件 SHA-256，对不上就丢弃。
4. **修复刹车**：最多 3 轮；连续两轮失败签名相同则提前停止。
5. **三模式**：`mock`（测试）、`replay`（按序回放，磁带错位或用尽即失败）、`real`（OpenAI 兼容 HTTP）。主模式不是 `replay` 时，若中途跌进回放降级，且这是一次增量修改，则中止保存。
6. **事件**：`events.jsonl` 按 `seq` 追加；结束时写 `snapshot.json`。

## 和 Atoms 产品的差别

本目录是可拷贝的工程骨架，故意没有这些 Atoms 能力：

- 没有 Studio、SSE、数据库和浏览器 iframe。参考探针认的是文件内容里的 `COMPILE_ERROR` / `RUNTIME_ERROR` / `STATIC_ERROR` 标记。Atoms 用的是 `esbuild-wasm` 预览探针和 `tsc --noEmit`。
- `real` 模式是 OpenAI 兼容 HTTP，不是 Atoms 的 Gemini 主链路和 DeepSeek 故障切换。回放降级后拒绝覆盖已有文件这一点仍然保留。
- 无进展早停按案例说明和契约 C7：失败签名连续相同就停，重复的硬探针失败也算无进展。Atoms 源码里还有一个 `!hasProbeFailure` 条件，重复编译错误会继续把 3 轮打满。

## 快速开始

在仓库根目录 `npm install` 之后：

```bash
npm run verify    # 本包：typecheck + 离线单测 + 构建 + demo 冒烟
npm run start     # 等价于 mock demo
```

离线单测覆盖：一次通过、修复后通过、轮次耗尽、无进展提前停、QA 不能推翻硬探针、审查哈希不匹配、增量修改的回放降级中止保存。

环境变量示例见 [.env.example](.env.example)。

局部约束见 [AGENTS.md](AGENTS.md)。
