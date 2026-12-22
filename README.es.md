# CLARA — Plataforma local de IA agéntica

[English](README.md) · Español

Arquitectura de asistente local con memoria por proyecto, planificación persistente, herramientas supervisadas e inferencia de modelos con gestión de GPU. Combina un servicio TypeScript y agentes de ejecución e inferencia en Python. La edición pública utiliza organizaciones ficticias e incluye una demostración interactiva sin credenciales externas.

## Inicio rápido (sin GPU, Docker ni credenciales)

Instalá Node.js 24 y ejecutá:

```sh
npm ci
npm run frontend:build
npm run demo
```

Abrí **http://127.0.0.1:8797** e ingresá el token de sesión que aparece en la terminal. Elegí **Espacios** y seleccioná Northstar Goods. El entorno contiene una memoria, un objetivo y un cálculo ficticio. Enviá una consulta o revisá el plan. La demo etiqueta las respuestas simuladas y utiliza el servicio real, el esquema SQLite y el aislamiento entre proyectos. Los datos se reinician al detenerla.

Usá el selector de idioma para español o inglés y el selector de tema para modo claro u oscuro. Para iniciar el demo con los datos de ejemplo en español, en PowerShell:

```powershell
$env:CLARA_DEMO_LANGUAGE = 'es'
npm run demo
```

![Resumen de Clara en español](docs/images/overview-es.png)

[Ver la demo en español](docs/media/clara-demo-es.mp4) · [Ver las 10 capturas](docs/GALLERY.es.md)

## Arquitectura

```mermaid
flowchart LR
    P[Panel web local] --> S[Servicio HTTP TypeScript]
    T[Adaptador de mensajería privada] --> S
    S --> B[Broker determinista de permisos]
    S --> D[(Registros SQLite por proyecto)]
    S --> Q[Colas persistentes de tareas y planes]
    Q --> A[Agente Python]
    A --> M[Ollama: LLM y embeddings]
    A --> G[Reservas GPU y control térmico]
    B --> X[Adaptadores supervisados]
    A --> C[Ejecución aislada Docker]
    X --> D
```

| Subsistema | Implementación y evidencia |
|---|---|
| Memoria | Registros por proyecto, corrección explícita, búsqueda léxica y reranking semántico local opcional |
| Orquestación | Planes DAG persistentes, reservas, verificación de dependencias, cancelación y recuperación |
| Seguridad | Permisos de un solo uso, controles deterministas, autenticación y auditoría |
| Programación | Docker restringido, ámbitos de archivos autorizados, ramas Git independientes y revisión humana |
| GPU | Reservas exclusivas, validación de telemetría y límites térmicos |
| Persistencia | SQLite, respaldos consistentes, cifrado de configuración y verificación de restauración |

## Modos de ejecución y limitaciones

La demo pública ejecuta el backend real con respuestas deterministas simuladas. El entorno local de Windows/NVIDIA conserva la inferencia real mediante Ollama y Python. Para instalarlo de forma independiente, en una máquina con los modelos ya instalados y el puerto 8787 libre:

```sh
npm run local:setup
npm run dev
```

En otra terminal, `python -B agent/clara_agent.py`. El perfil local se crea con permisos estrictos y no importa otra instalación. El modelo general provisional es Qwen3 14B. Qwen2.5-Coder 7B completó una tarea JavaScript aislada real. La comparación de especialistas permanece abierta.

Calendar, Telegram, correo, investigación y navegación visual tienen niveles de validación distintos y requieren configuración privada y comprobación del proveedor para uso operativo. La exportación CPU mediante FFmpeg cuenta con evidencia histórica. La generación multimedia mediante IA, el control de escritorio y la voz siguen siendo experimentales. Las afirmaciones del modelo requieren comprobantes de herramientas y los filtros conversacionales son una defensa adicional. El servicio está diseñado para acceso local.

## Stack

React 19, TypeScript estricto, Vite, TanStack Query, React Router, Zod, Lucide, Vitest, Testing Library, Playwright y axe-core. Backend Node.js 24.2.0, Python 3.13.2, SQLite, Ollama 0.40.25 (entorno histórico), Docker y Git. Las dependencias de pruebas y el archivo npm lock están fijados.

## Pruebas y evidencia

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

- 113 pruebas Node.js y 34 Python aprobadas en la edición sanitizada.
- Cuatro pruebas frontend y un flujo end-to-end que recorre las diez vistas en escritorio y móvil.
- Las evaluaciones históricas contienen métricas medidas y criterios reproducibles, disponibles en [Benchmarks](benchmarks/README.es.md).
- GitHub Actions está configurado. La ejecución alojada está pendiente de publicación.

## Demostraciones bilingües y documentación

La captura automática de los dos videos utiliza Playwright y FFmpeg. Los videos muestran las operaciones reales de la demo, con subtítulos localizados y sin grabación manual. Consultá la [guía de generación](docs/DEMO.es.md) para producir los archivos.

[Arquitectura](docs/ARCHITECTURE.md) · [Frontend](docs/FRONTEND_ARCHITECTURE.md) · [Seguridad](SECURITY.md) · [Contribuciones](CONTRIBUTING.md). El código original del proyecto se distribuye bajo MIT; las dependencias conservan sus propias licencias.
