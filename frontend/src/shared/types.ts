import { z } from 'zod';
export const WorkspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  state: z.string(),
  personality: z.string().optional(),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;
export type Chat = {
  id: string;
  text: string;
  answer?: string;
  status: string;
  actionStatus?: string;
  model?: string;
  createdAt?: string;
  error?: string;
};
export type Step = {
  id: string;
  title: string;
  after: string[];
  state: string;
  tool?: string;
  evidence?: string;
  result?: unknown;
};
export type Plan = {
  id: string;
  objective: string;
  expected: string;
  priority: number;
  state: string;
  steps: Step[];
  notBefore?: string | null;
  next?: string[];
};
export type Memory = {
  id: string;
  title: string;
  text: string;
  category?: string;
  updatedAt?: string;
};
export type Draft = {
  id: string;
  text: string;
  status: string;
  proposal?: { expected: string; steps: { id: string; title: string; after: string[] }[] };
};
export type Audit = {
  id: string;
  event?: string;
  tool?: string;
  state?: string;
  at?: string;
  record?: string;
  step?: string;
};
export type Approval = { id: string; status: string; expires: number; usedAt?: string };
export type Profile = {
  coreOnly: boolean;
  projectCode?: boolean;
  projectTelegram?: boolean;
  projectCalendar?: boolean;
  projectMail?: boolean;
  projectResearch?: boolean;
  projectVisual?: boolean;
  projectFiles?: boolean;
  demo?: boolean;
};
export type Resources = {
  state: string;
  lane?: string;
  expires?: number;
  telemetry?: {
    at: number;
    ramFreeMiB: number;
    cpuPercent: number;
    models: string[];
    gpus: { id: string; name: string; freeMiB: number; temperature: number }[];
  };
};
export type CodeJob = {
  id: string;
  repository: string;
  task: string;
  status: string;
  stage?: string;
  patch?: string;
  commit?: string;
  reason?: string;
};
export type CodeData = {
  repositories: { id: string; read: string[]; edit: string[]; test: string[] }[];
  jobs: CodeJob[];
};
export type Integrations = {
  available: Record<string, boolean>;
  selected: Record<string, boolean>;
  active?: Record<string, boolean>;
};
export type Objective = { id: string; title: string; text: string };
export const textField = z.string().trim().min(1).max(1500);
export const memoryForm = z.object({
  title: z.string().trim().min(1).max(180),
  text: z.string().trim().min(1).max(8000),
});
export const workspaceForm = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,47}$/),
  name: z.string().trim().min(1).max(100),
  description: z.string().max(1000),
});
