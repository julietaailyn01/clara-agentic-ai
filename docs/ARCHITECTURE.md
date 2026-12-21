# Architecture and engineering decisions

## Boundaries

`apps/service/worker.ts` dispatches authenticated API requests. `store.ts` wraps SQLite records keyed by scope, kind and ID. `workspaces.ts` validates project state and owns conversational memory and the persistent plan DAG. The primary panel is a React/TypeScript application built by Vite. Feature modules consume the existing API with project-scoped TanStack Query keys, validated forms and explicit capability gates. The former static panel remains available at /legacy for advanced existing adapter operations.

`agent/clara_agent.py` claims bounded jobs, prepares context, requests local Ollama inference and returns results. `semantic_memory.py` reranks only candidates supplied by the current project. Context trimming removes older turns without deleting persistent knowledge. `approval.ts` hashes the canonical proposal (project, operation, destination and arguments) and consumes a single-use grant. `resources.ts`, `thermal.py`, `gpu_handoff.py` and `arranque_recursos.py` coordinate lease ownership, cooling and recovery. `code-projects.ts` implements job preparation, approval, cancellation and review. `ejecucion_aislada.py` and `verificar_sandbox.py` constrain the container; `programar_local.py` exports a patch and commit, leaving integration to a human.

```mermaid
sequenceDiagram
  participant U as Owner
  participant S as Service
  participant A as Agent
  participant D as Docker
  U->>S: Prepare exact task and repository scope
  S-->>U: Draft
  U->>S: Approve draft
  S->>S: Persist single-use permission
  A->>S: Claim with GPU lease
  S-->>A: Approved task
  A->>D: Run generated changes and tests in isolated container
  D-->>A: Test outcome
  A->>S: Patch and commit evidence
  S-->>U: Review pending
  U->>S: Approve exact commit
  Note over U,S: Merge is performed manually
```

## Decisions

| Decision | Rationale | Trade-off |
|---|---|---|
| Local-first runtime | Privacy, predictable operating cost | Hardware-dependent capacity |
| SQLite project scopes | Simple consistent persistence and backups | Single-node operational model |
| Deterministic tool authorization | Model output cannot grant privilege | Requires explicit tool contracts |
| Durable queue and CAS transitions | Recoverable interruption and duplicate prevention | Leases require careful recovery |
| One coordinated GPU lane | Prevent incompatible inference and render workloads | Reduced parallelism |
| Docker isolation and human Git review | Constrain untrusted generated code | Supported coding scope is JavaScript/Node |
| Separate demo fixture | Reproducible inspection without models or credentials | Does not measure LLM quality |

Production adapters use a Windows-oriented runtime. The sanitized copy removes private deployment scripts/configuration. External calls, GPU inference and real multimedia rendering are outside the demo. The current model-action claim filter is heuristic; verified adapter receipts remain authoritative.
