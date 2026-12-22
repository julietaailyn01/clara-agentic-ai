# Resultados históricos de evaluación de modelos

[English](README.md) · Español

Estos resultados proceden de una evaluación local anterior en dos GPU NVIDIA, RTX 3060 de 12 GiB y RTX 3070 Ti de 8 GiB, con 64 GiB RAM. Son mediciones específicas de las pruebas, no estimaciones de precisión general. La evaluación utilizó solicitudes sintéticas, contratos de salida y monitoreo térmico. `historical/` conserva registros permitidos de puntuación, tiempos e identificadores sintéticos, sin respuestas privadas.

| Modelo | Casos compartidos (22) | Escenarios nuevos (9) | Avanzados (12) | Programación de expresiones (30) |
|---|---:|---:|---:|---:|
| Qwen3 14B | 22 | 6 | 9 | 5 |
| Qwen3.5 9B | 20 | 8 | 7 | 9 |
| Gemma 4 E4B | 22 | 8 | 5 | 3 |
| Qwen3.5 4B | 16 | 5 | — | — |
| Gemma 2B | 6 | — | — | — |

La prueba de expresiones exige superar dos casos por ejercicio. Es distinta de la ejecución actual de repositorios mediante Docker. En una tarea posterior, Qwen2.5-Coder 7B aprobó doce controles de aislamiento Docker, superó las pruebas al primer intento con código de salida 0 y exportó un parche para revisión humana. La comparación entre especialistas quedó incompleta.

Las medianas HTTP de la muestra compartida fueron 0,430 s (Qwen3 14B), 0,469 s (Qwen3.5 9B), 0,504 s (Qwen3.5 4B), 0,211 s (Gemma 4 E4B) y 0,169 s (Gemma 2B). Las solicitudes cortas excluyen el tiempo de cola y espera térmica. El experimento histórico de Gemma 4 observó 11,715 s en la segunda consulta con retención cero y 0,320 s al mantener el modelo durante 90 s. No mide latencia completa de producción.

## Reproducción de una evaluación general

Con la máquina Windows/NVIDIA desocupada, Ollama y los modelos previamente instalados, activá el entorno Python y ejecutá:

```sh
cd benchmarks/general
python -B evaluar.py --objective-only --per-group 2 --models qwen3:14b --resume --out results-local.jsonl
python -B resumir.py results-local.jsonl
```

El generador reutiliza los controles térmicos. No descarga modelos. Los casos de la edición pública sustituyen nombres privados por ejemplos ficticios. La metodología general resulta comparable, pero las entradas no son idénticas byte por byte. `--novel` permite seleccionar escenarios reservados. Compará solo casos equivalentes. El evaluador público no ejecuta código generado arbitrario en el host. Para tareas sobre repositorios, usá el ejecutor Docker restringido.
