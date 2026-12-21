# Security policy

This project is intended for single-user, loopback-only use. Use synthetic data for demos. Report vulnerabilities privately through GitHub Security Advisories once a repository is published; never include live credentials or personal records in an issue.

The service validates owner and agent identities, project scope, exact operation and arguments. An approval is consumed once. Tool output requires verification and sensitive external effects require owner authorization. Docker execution uses a pinned image, non-root user, read-only root, constrained CPU/memory/PIDs, isolated network and no host socket, with a preflight probe. GPU leases require fresh telemetry and explicit safe recovery. These controls do not constitute an external security certificate. In particular, prompt injection, native parser vulnerabilities, unreviewed adapters, model-output heuristics and host configuration remain risks.

Keep `.env`, `.dev`, databases, generated files, private Git patches and model caches outside the repository. Run `python tools/audit_public.py` before committing and use dependency audits in CI. A clean heuristic scan does not prove absence of every possible secret.
