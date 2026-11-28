---
analystTools:
  - query_graph
  - save_fact
assistantTools:
  - query_graph
  - read_facts
requiredFacts:
  - ni_attr
  - assets_end
  - assets_beg
  - eq_end
  - eq_beg
  - other_eq_end
  - other_eq_beg
  - div_pref
  - int_perp
maxReworkRounds: 3
---

# 财报指标解析 · 计划与工具契约

计划只列事实键，不含数值。数值只能来自图谱原文，并经 `save_fact` 落盘。ROA / ROAE 由代码按 `domain/finance/data/metrics.json` 计算，再与 `disclosed.json` 对账。

## 逐项口径（写死，不许互相套用）

- **ROA** = 归母净利润 ÷ 平均资产总额。分子不扣优先股股息与永续债利息。
- **ROAE** = （归母净利润 − 优先股股息 − 永续债利息）÷（平均归母权益 − 平均其他权益工具）。
- 每新增一个指标，必须同时改 `metrics.json` 和本节。禁止只写「按普通股口径调整」这种总则。

## 分析员工具

分析员只能调用 `query_graph` 与 `save_fact`。`save_fact` 的字段必须满足 `schemas/facts.schema.json`，且 `id` 必须属于上面的事实键清单。算式、百分比、披露值都不是分析员的输出。

## 外部工程手

对账连续失败后，若人工批准升级，外部工程手只能调用 `query_graph` 与 `read_facts`。它可以提交修正提议 `{ id, name, value, unit, period, source, reason }`。提议不会直接写盘；编排代码逐条走 `save_fact` 的同一条校验。缺字段、非法单位或未知事实键的提议会被拒绝。工程手没有 bash、write、edit、save_fact。

## 刹车

同一线程内对账返工最多 3 轮。连续两轮失败签名相同则提前停止返工，并在人工批准后才升级工程手。工程手只进入一次。
