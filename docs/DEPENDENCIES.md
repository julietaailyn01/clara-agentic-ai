# Dependency and redistribution review

| Component | Version / basis | License evidence |
|---|---|---|
| Playwright Core | 1.65.2, package-lock | Apache-2.0 |
| cryptography | 50.0.0, installed wheel metadata | Apache-2.0 OR BSD-3-Clause |
| psutil | 7.0.0, installed wheel metadata | BSD-3-Clause |
| cffi | 2.0.0, installed package metadata | MIT |
| pycparser | 2.22, installed package metadata | BSD-3-Clause |
| NumPy | 2.2.6, installed wheel metadata | BSD-style project license; wheels contain additional notices |
| Pillow | 13.0.0, installed wheel metadata | MIT-CMU |

No dependency binaries, browser bundles, Docker image layers, datasets, model weights or voice assets are included. External services and optional tools are referenced by adapter code only. Their terms and model/voice-specific licenses must be checked independently before redistribution or commercial use. The original code is licensed under MIT with owner approval. Reproducible npm and core Python manifests are provided; optional speech and document dependencies require environment-specific qualification.

## Frontend dependencies (installed metadata)

| Package | Version | License |
|---|---|---|
| @tanstack/react-query | 5.80.7 | MIT |
| lucide-react | 0.468.0 | ISC |
| playwright-core | 1.65.2 | Apache-2.0 |
| react | 19.1.0 | MIT |
| react-dom | 19.1.0 | MIT |
| react-router-dom | 7.18.8 | MIT |
| zod | 4.6.7 | MIT |
| @axe-core/playwright | 4.14.1 | MPL-2.0 |
| @playwright/test | 1.65.2 | Apache-2.0 |
| @testing-library/react | 16.2.0 | MIT |
| @types/react | 19.1.8 | MIT |
| @types/react-dom | 19.1.6 | MIT |
| eslint | 9.39.2 | MIT |
| jsdom | 29.1.1 | MIT |
| prettier | 3.5.3 | MIT |
| typescript | 5.9.3 | Apache-2.0 |
| typescript-eslint | 8.77.0 | MIT |
| vite | 7.3.8 | MIT |
| vitest | 5.1.2 | MIT |

The npm audit and Python core dependency audit reported zero vulnerabilities. The optional Pillow 13.0.0 dependency has one unresolved advisory, GHSA-rr9w-vmjp-9cg9 (ImageMath integer division/modulo crash). No fixed version was reported. This API is not used by Clara; its optional image paths import PIL.Image only. CI audits optional dependencies with an explicit exception for this single advisory; the lack of a fix is tracked, and the exception must be removed when patched. The core installation does not include Pillow.
