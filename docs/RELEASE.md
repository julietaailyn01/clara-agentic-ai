# Release verification

This repository was assembled from a reviewed source snapshot into a fresh, independent Git history. The company names, operator, examples and commercial fixture values were replaced with invented demo data; private documentation, installation scripts, environment values, databases, logs, output patches and model files were excluded. Historical benchmark files retain only allowlisted scoring and timing fields. The original installation was not changed.

| Check | Result |
|---|---|
| Node.js test suite | 113 passed, 0 failed |
| Python unittest | 34 passed, 0 failed |
| Credential-free demo smoke | Passed: panel, auth, project isolation, fixture chat and plan calculation |
| Local secret-pattern scan | Passed; no findings |
| Comparison against existing private credential values | No matching files; no values recorded |
| npm and Python core audits | Zero reported vulnerabilities after dependency updates |
| Optional Python audit | One unresolved Pillow advisory, documented in [dependencies](DEPENDENCIES.md); ImageMath is unused |
| Portfolio media and links | 20 screenshots, two MP4s, two SRTs; hashes match originals; 55 local links checked |
| GitHub Actions | Configured; private remote verification in progress |
| License | MIT approved by the owner |

The local secret scan is heuristic and should be supplemented with a dedicated secret scanner and manual review before release. Dependency audit failures are not evidence of a clean dependency vulnerability report.

## Publication checklist

1. Verify that LICENSE identifies the authorized copyright holder and retains the standard MIT text.
2. Review the sanitized files and run `python tools/audit_public.py`, `npm test`, `npm run demo:smoke` and Python unittest.
3. The remote is initially private. Public visibility requires explicit final approval.
4. In this repository only, add the remote and push the new history:

```sh
git remote add origin https://github.com/julietaailyn01/clara-agentic-ai.git
git push -u origin main
```

5. Check GitHub Actions results, resolve any dependency or secret-scan findings and configure branch protection. Use a public demo recording with fictional content only.

The configured Git author is the confirmed GitHub user, with a GitHub noreply address. Earlier local commits retain their original generic attribution. This project does not currently claim audit certification, hosted CI success or complete provider integration.
