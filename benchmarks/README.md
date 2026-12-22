# Historical model benchmarks

English · [Español](README.es.md)

These are observations from the earlier local evaluation on an RTX 3060 (12 GiB), RTX 3070 Ti (8 GiB), 64 GiB RAM. They are not new measurements or claims of general model accuracy. The evaluation used synthetic requests, strict output contracts and thermal monitoring. `historical/` contains an allowlisted projection of recorded JSONL fields (case ID, model, scoring, timings and token counts); prompts, answers, provider payloads and private runtime data are excluded.

| Model | General shared (22) | New scenarios (9) | Advanced (12) | Expression coding (30) |
|---|---:|---:|---:|---:|
| Qwen3 14B | 22 | 6 | 9 | 5 |
| Qwen3.5 9B | 20 | 8 | 7 | 9 |
| Gemma 4 E4B | 22 | 8 | 5 | 3 |
| Qwen3.5 4B | 16 | 5 | — | — |
| Gemma 2B | 6 | — | — | — |

Expression coding requires passing both fixtures per exercise; the historical restricted-expression evaluator is distinct from the current Docker coding agent. The earlier benchmark produced 21/60, 28/60 and 18/60 individual fixture passes for Qwen3 14B, Qwen3.5 9B and Gemma 4 respectively. A subsequent real Node.js repository task using Qwen2.5-Coder 7B passed the 12 Docker isolation controls and tests on the first attempt (exit 0), exported a patch and entered human review. The comparison was incomplete. No overall winner is asserted.

## Reproduce a general run

On an idle Windows machine with NVIDIA-SMI, Ollama and previously installed models, install the core Python requirements. Stop other inference/render consumers first. The harness uses the same thermal guard and requests model unload after evaluation. It does not download models. Run one model or small batch:

```sh
cd benchmarks/general
python -B evaluar.py --objective-only --per-group 2 --models qwen3:14b --resume --out results-local.jsonl
python -B resumir.py results-local.jsonl
```

The supplied public case file replaces private organization names with fictional labels, so reruns are comparable in structure, not byte-identical. Context is 2048 for the initial shared run and output budgets differ for advanced tasks. `--novel` selects held-out scenarios. Use fresh output files and compare matching case IDs. The complete historical advanced and expression harnesses are outside this release; their numeric results remain available. No model-generated arbitrary code is run by this public benchmark. Actual repository code execution must use the restricted Docker runner.

Median HTTP latencies for the shared sample were 0.430 s (Qwen3 14B), 0.469 s (Qwen3.5 9B), 0.504 s (Qwen3.5 4B), 0.211 s (Gemma 4 E4B) and 0.169 s (Gemma 2B). These short requests exclude queue/runtime overhead and thermal waiting. Historical retention experiment: Gemma 4 second query 11.715 s with zero retention vs 0.320 s with 90 s retention; CPU/GPU load and cold starts affect transferability. The original prototype retained immediate unload for production pending GPU handoff validation.
