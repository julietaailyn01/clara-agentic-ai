# Release verification

This repository was assembled from a reviewed source snapshot into a fresh, independent Git history. The company names, operator, examples and commercial fixture values were replaced with invented demo data; private documentation, installation scripts, environment values, databases, logs, output patches and model files were excluded. Historical benchmark files retain only allowlisted scoring and timing fields. The original installation was not changed.

| Check | Result |
|---|---|
| Node.js test suite | 113 passed, 0 failed |
| Python unittest | 34 passed, 0 failed |
| Credential-free demo smoke | Passed: panel, auth, project isolation, fixture chat and plan calculation |
| Local secret-pattern scan | Passed; no findings |
| Comparison against existing private credential values | No matching files; no values recorded |
| Dependency vulnerability audit | Pending external registry access; npm registry request failed and pip-audit was unavailable locally |
| GitHub Actions | Configured; hosted run pending publication |
| License | MIT license proposal, owner approval required |

The local secret scan is heuristic and should be supplemented with a dedicated secret scanner and manual review before release. Dependency audit failures are not evidence of a clean dependency vulnerability report.

## Publication checklist

1. Review the license proposal and confirm copyright ownership; fill in the year and holder in LICENSE before approving release.
2. Review the sanitized files and run `python tools/audit_public.py`, `npm test`, `npm run demo:smoke` and Python unittest.
3. Create an empty repository **clara-agentic-ai** on GitHub under your own account, after explicit publication approval. Do not initialize an additional README or license online.
4. In this repository only, add the remote and push the new history:

```sh
git remote add origin https://github.com/YOUR-ACCOUNT/clara-agentic-ai.git
git push -u origin main
```

5. Check GitHub Actions results, resolve any dependency or secret-scan findings and configure branch protection. Use a public demo recording with fictional content only.

The example Git author identity is a generic placeholder. Set your preferred public attribution before publishing. This project does not currently claim audit certification, hosted CI success or complete provider integration.
