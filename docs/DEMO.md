# Automated portfolio demo

English · [Español](DEMO.es.md)

The recorder starts two independent in-memory local environments. Playwright interacts with the real application in English and Spanish. It captures actual browser frames and professional screenshots, then FFmpeg encodes H.264 MP4 videos with localized burned-in subtitles. No microphone, audio narration, production database or third-party account is required. The demo's LLM responses and plan drafts are explicitly labeled as simulated, while memory lookup, project isolation, plan approval, audit records and arithmetic execution use the application backend.

## Generate both videos

Install Node.js 24, FFmpeg and FFprobe. Use a locally installed Chromium-compatible browser or `npx playwright install chromium`. Set `CLARA_TEST_BROWSER` if a custom executable is needed. FFmpeg and FFprobe may be found on PATH or specified by the environment variables `CLARA_FFMPEG` and `CLARA_FFPROBE`.

```sh
npm ci
npm run frontend:build
npm run demo:record -- ../outputs/portfolio-clara
```

The output includes `clara-demo-en.mp4`, `clara-demo-es.mp4`, companion SRT subtitles, and localized screenshots. Videos are 1920×1080, H.264, 30 fps, silent, and optimized for progressive playback. The script validates each output with FFprobe. The recorder blocks browser requests outside the demo loopback origin and uses ephemeral tokens without recording the login or terminal.

## Storyboard

Overview and verified arithmetic; scoped memory; simulated conversational recall; workspace isolation; simulated plan draft; human approval; step verification; audit and resource availability; coding capability limitations.

Do not represent the demo as real model inference, an external provider run or a production coding task. Optional separate real inference footage must use synthetic inputs and disclose the model and verified results.
