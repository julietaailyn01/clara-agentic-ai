# CLARA — Local Agentic AI Platform

English · [Español](README.es.md)

A local-first assistant architecture for project-scoped memory, persistent planning, supervised tool use, and GPU-aware LLM inference. The system combines a TypeScript service with Python inference and execution workers. Its public edition uses fictional organizations and contains a credential-free interactive demo.

## Quick start (no GPU, Docker, or credentials)

Install Node.js 24 and run:

```sh
npm ci
npm run frontend:build
npm run demo
```

Open **http://127.0.0.1:8797** and enter the session token printed in the terminal. Select **Workspaces**, then Northstar Goods. A fictional memory, objective and arithmetic plan are already seeded. Send a message or inspect the plan. The demo explicitly labels its deterministic fixture responses and uses the real service, SQLite schema and project isolation. It resets when stopped and never contacts external services. The new React interface supports English and Spanish, light and dark themes, and responsive navigation. Advanced adapters remain accessible through the legacy tools link in Settings.

```sh
npm run frontend:lint
npm run frontend:test
npm run frontend:build
npm run frontend:e2e
npm run demo:smoke
npm test
python -m pip install -r requirements.txt
python -B -m unittest discover -s agent
```

![Clara demo overview](docs/images/overview-en.png)

[Watch the English demo](docs/media/clara-demo-en.mp4) · [View all 10 screenshots](docs/GALLERY.md)

## Architecture

```mermaid
flowchart LR
    P[Local web panel] --> S[TypeScript HTTP service]
    T[Private messaging adapter] --> S
    S --> B[Deterministic permission broker]
    S --> D[(SQLite project records)]
    S --> Q[Persistent task and plan queues]
    Q --> A[Python agent]
    A --> M[Ollama LLM and embeddings]
    A --> G[GPU resource leases and thermal guard]
    B --> X[Reviewed adapters]
    A --> C[Restricted Docker execution]
    X --> D
```

| Subsystem | Implemented and tested |
|---|---|
| Memory | Project-scoped records, explicit correction, lexical recall, optional local embedding reranking |
| Orchestration | Persistent DAG plans, task leases, dependency verification, cancellation and recovery |
| Safety | Scope-bound one-time grants, deterministic checks, owner/agent authentication, audit entries |
| Coding | Restricted Docker runner, authorized file scopes, isolated Git branch, test evidence and human review |
| GPU | Exclusive resource leases, telemetry validation, thermal guard and model unload checks |
| Persistence | SQLite, consistent backup, encrypted configuration backup and restore verification |

## Runtime modes and limitations

For an optional real local run on a separate Windows/NVIDIA machine with Ollama and the models already installed, run `npm run local:setup` once, then `npm run dev` and `python -B agent/clara_agent.py` in separate terminals. The setup requires free loopback port 8787, uses a new strict profile and never imports another installation. Use the generated owner token. Do not launch this runtime alongside another Clara instance or incompatible GPU work. The demo remains the supported recruiter quick start.

The public demo is CPU-only and deterministic. The original Windows/NVIDIA runtime uses Ollama and the Python agent for real inference. It is retained in the source; it requires local configuration, an idle compatible GPU and installed models. The provisional general model is Qwen3 14B. Qwen2.5-Coder 7B was validated in one isolated JavaScript task; no comparative winner is claimed. No model weights, private database, credentials or third-party binaries are distributed.

Calendar, mail, research, Telegram and visual adapters have varying levels of integration and test evidence. Provider credentials and real provider verification are required before operational use. The creative CPU export has been tested historically; generative GPU image/video, desktop automation and voice integrations remain experimental. Model-generated claims are never equivalent to a provider receipt; natural-language filtering is a defense-in-depth heuristic. Do not expose the service to the internet. See [architecture and decisions](docs/ARCHITECTURE.md), [security](SECURITY.md), and [benchmark methodology](benchmarks/README.md).

## Stack

React 19, TypeScript strict mode, Vite, TanStack Query, React Router, Zod, Lucide, Vitest, Testing Library, Playwright and axe-core. The existing backend uses Node.js 24.2.0, native TypeScript, Python 3.13.2, SQLite, Ollama 0.40.25 (historical runtime), Docker and Git. Python test dependencies and the npm lockfile are pinned. GPU and external adapter dependencies are optional and platform-specific.

## Evidence

- 113 Node.js and 34 Python automated tests passed on Windows in the sanitized checkout (147 total).
- Separate executable demo smoke test verifies access control, project isolation and panel availability.
- Historical evaluation records contain measured scoring and timing fields only. See [reproducible general evaluation](benchmarks/README.md).
- GitHub Actions workflow is configured for Windows testing and security scanning. Hosted execution is pending repository publication.

## Contributing and demo recording

The automated bilingual videos are generated by Playwright and FFmpeg; see [Demo generation](docs/DEMO.md) or [Español](docs/DEMO.es.md).

See [frontend architecture](docs/FRONTEND_ARCHITECTURE.md), [CONTRIBUTING.md](CONTRIBUTING.md) and [demo recording guide](docs/DEMO.md). The original project source is licensed under MIT. Third-party dependencies retain their own licenses.
