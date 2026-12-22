# Demo automatizada para portfolio

[English](DEMO.md) · Español

El generador inicia dos entornos independientes en memoria. Playwright opera la aplicación real en inglés y español. Captura fotogramas del navegador y capturas profesionales. FFmpeg convierte los fotogramas en videos H.264 con subtítulos incorporados en cada idioma. No requiere micrófono, locución, credenciales externas ni bases de producción. Las respuestas del LLM y borradores de planes se identifican como simuladas. La memoria, aislamiento, aprobación, auditoría y cálculo utilizan el backend de Clara.

## Generar los dos videos

Instalá Node.js 24, FFmpeg y FFprobe. Utilizá un navegador Chromium local o `npx playwright install chromium`. Si hace falta, indicá el ejecutable mediante `CLARA_TEST_BROWSER`. FFmpeg y FFprobe pueden estar en PATH o configurarse con `CLARA_FFMPEG` y `CLARA_FFPROBE`.

```sh
npm ci
npm run frontend:build
npm run demo:record -- ../outputs/portfolio-clara
```

Se generan `clara-demo-es.mp4`, `clara-demo-en.mp4`, subtítulos SRT y capturas localizadas. Los videos en 1920×1080, H.264 a 30 fps, son silenciosos y están optimizados para reproducción progresiva. El generador valida el formato con FFprobe. Playwright bloquea solicitudes fuera del origen local de la demo y usa tokens efímeros sin grabar la pantalla de acceso ni la terminal.

## Guion visual

Resumen y cálculo verificado, memoria aislada, conversación simulada, cambio de espacio, borrador simulado, aprobación humana, verificación del paso, auditoría y disponibilidad de recursos, y límites de programación.

La demostración identifica la inferencia simulada y las capacidades que requieren un entorno autorizado. Para una futura grabación de inferencia real, utilizá datos ficticios e indicá el modelo y los resultados comprobados.
