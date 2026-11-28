# Product Overview — ShipKeel

## Capability Areas
- **Five-Level Paradigm Playbook (`playbook/`)**: Control-flow decision tree (L0–L4), five composable pattern blocks, framework selection guide, and four code-grounded case breakdowns (VisualStudio, Atoms, campaign-build, finance).
- **Language-Agnostic Universal Contracts (`contracts/`)**: Eleven production contracts (C1–C11) with anti-patterns and deterministic verification methods shared across all Agent paradigms and languages.
- **Per-Paradigm Starter Scaffolds (`scaffolds/`)**:
  - `scaffolds/plan-execute/`: L2 Plan-Execute-Review + L1 YAML declarative pipeline reference implementation with multi-domain Catalog routing (`build`, `qa`, `gop`) and full offline mock demo.
  - `scaffolds/generate-verify-repair/`: headless L1 generate-verify-repair scaffold extracted from Atoms (M2). No Studio UI.
  - `scaffolds/durable-graph/`: L3 finance state graph with LangGraph checkpointer, interrupt, data-file metrics, and three-mode offline clients (M3).

## Users and Roles
- **Primary users**: Repository owner and engineering team starting new vertical Agents (BD, browser-use, media/video, finance, campaign ops) in independent repositories.
- **Coding agents**: Antigravity, Claude Code, Codex, and Cursor reading root `AGENTS.md`, `contracts/`, and `playbook/` under ShipProof verification.

## Scope Boundaries
- New business Agents live in independent repositories and copy a paradigm scaffold rather than sharing a monolithic runtime dependency.
- M1 delivers pure Markdown methodology and the migrated L2/L1 reference scaffold; interactive decision-tree UI is out of scope.

## Open Directions
- M4: Export universal contracts as ShipProof's `agent.md` standards pack.
- L4: Autonomous tool loop, deferred until a real project is extracted.
