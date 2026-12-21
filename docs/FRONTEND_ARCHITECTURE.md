# Frontend architecture proposal

The application shell owns session authentication, language, theme and active workspace. React Router hash routes work on both the local service and the demo without a rewrite rule. Feature modules own their queries and mutations. TanStack Query keys include workspace and resource, ensuring that results from different projects are never mixed. Strict TypeScript models API contracts; Zod validates write forms. Backend authorization remains authoritative. Shared components are limited to repeated controls, status badges, forms and empty/error states.

| Route | Backend contract |
|---|---|
| Overview | GET workspaces, project/chat, project/plan, project/objective, resources |
| Assistant | GET/POST project/chat, cancellation where supported |
| Workspaces | GET/POST workspaces, GET/POST workspaces/:id |
| Workflows | GET/POST project/plan, plan-draft, plan/:id, replan-draft |
| Memory | GET/POST project/memory, recall, memory/:id |
| Approvals | GET project/approval, plan-draft; approval through exact owner operations |
| Coding | GET/POST code-projects/:id, repo-settings/:id |
| Activity | GET project/audit, project/chat, project/plan |
| Infrastructure | GET resources |
| Settings | GET profile-mode, GET/POST integration-settings; project-specific settings |

Design: persistent compact sidebar, contextual workspace header, off-white or charcoal surfaces, teal accent, accessible text badges, restrained borders, responsive layout. No external fonts, analytics or fabricated metrics. The UI shows measured telemetry only when present and marks unavailable capabilities. The demo is a separate fixture server with clearly labeled simulated inference.

## Implementation choices

React 19, Router 7, TanStack Query 5, Vite 7, Zod 4, Lucide icons and strict TypeScript. CSS variables and responsive CSS provide a compact design system; form handling uses native controls and Zod where useful. Vitest, Testing Library, Playwright and axe-core verify the frontend. Recharts remains unnecessary because the service does not expose time series. The existing legacy panel remains linked from Settings for specialized attachment, multimedia, mail and visual workflows that are not fully migrated. New pages consume only actual API responses; no fake devices or external execution are reported.

Run `npm ci`, `npm run frontend:build`, `npm run demo`; alternatively run `npm run frontend:dev` alongside the demo service. Vite proxies /api to the demo, and both local runtimes serve the built assets. The demo labels fixture chat and draft generation. For real local inference, follow the existing Windows setup.

## Validation

- Strict TypeScript compilation and Vite build passed. ESLint passed. Four frontend unit/interaction contract tests passed.
- Browser end-to-end flow passed on Edge: login, ten desktop and ten mobile routes, memory creation and workspace isolation, simulated chat, manual workflow creation, AI-draft fixture approval, theme and language switching. No page errors or horizontal viewport overflow.
- axe-core automated WCAG 2.0/2.1 A/AA checks passed across all twenty viewports. This is an automated accessibility result, not a certification or manual screen-reader evaluation.
- Existing 113 Node.js and 34 Python tests passed. The demo smoke test passed. npm audit reported zero vulnerabilities after dependency updates.
- React-based Settings includes real conditional calendar, research, basic mail, Telegram and visual review APIs. The old panel remains for specialized operations, including full document management and multimedia and advanced mail flows.
