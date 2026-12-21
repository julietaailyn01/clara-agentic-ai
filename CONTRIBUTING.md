# Contributing

Use a separate branch, fictional test data and a local demo. Run `npm ci`, `npm test`, `npm run demo:smoke` and `python -B -m unittest discover -s agent` after installing `requirements.txt`. Keep any new external integration disabled by default. Add a test for changes to permissions, isolation, recovery or external effect receipts. Never execute generated code directly on the host, commit model weights or copy real configuration. Review all changes and avoid automatic merges. Explain limitations and evidence in pull requests.
