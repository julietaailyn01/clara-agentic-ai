# Dependency and redistribution review

| Component | Version / basis | License evidence |
|---|---|---|
| Playwright Core | 1.65.2, package-lock | Apache-2.0 |
| cryptography | 45.0.3, installed wheel metadata | Apache-2.0 OR BSD-3-Clause |
| psutil | 7.0.0, installed wheel metadata | BSD-3-Clause |
| cffi | 1.17.1, installed package metadata | Verify bundled notices when redistributing |
| pycparser | 2.22, installed package metadata | Verify bundled notices when redistributing |
| NumPy | 2.2.6, installed wheel metadata | BSD-style project license; wheels contain additional notices |
| Pillow | 12.3.0, installed wheel metadata | MIT-CMU |

No dependency binaries, browser bundles, Docker image layers, datasets, model weights or voice assets are included. External services and optional tools are referenced by adapter code only. Their terms and model/voice-specific licenses must be checked independently before redistribution or commercial use. The original code license is proposed pending owner acceptance. Reproducible npm and core Python manifests are provided; optional speech and document dependencies require environment-specific qualification.
