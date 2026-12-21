import React from 'react';
import { useState } from 'react';
import { useApi, useSession, useT, useWrite, scoped } from '../shared/api';
import { Badge, Boundary, Empty, Feedback, Panel, fields } from '../shared/ui';
import type { Plan, Draft } from '../shared/types';
import { GitBranch, ArrowDown } from 'lucide-react';

export function Workflows() {
  const t = useT();
  const { project } = useSession();
  const plans = useApi<Plan[]>(scoped(project, 'plan'), !!project, 2000);
  const drafts = useApi<Draft[]>(scoped(project, 'plan-draft'), !!project, 3000);
  const w = useWrite();
  const [manual, setManual] = useState(false);
  return (
    <>
      <header className="page-title">
        <h1>{t('Workflows', 'Flujos de trabajo')}</h1>
        <p>
          {t(
            'Plan objectives, review dependencies and verify each step.',
            'Planificá objetivos, revisá dependencias y verificá cada paso.',
          )}
        </p>
      </header>
      <div className="columns">
        <Panel title={t('Execution plans', 'Planes de ejecución')}>
          <Boundary loading={plans.isLoading} error={plans.error}>
            {plans.data?.length ? (
              plans.data.map((p) => (
                <article className="workflow" key={p.id}>
                  <div className="workflow-heading">
                    <div>
                      <h3>{p.objective}</h3>
                      <p>{p.expected}</p>
                      <small>
                        {t('Priority', 'Prioridad')} {p.priority}/10
                      </small>
                    </div>
                    <Badge state={p.state} />
                  </div>
                  <div className="steps">
                    {p.steps.map((step, i) => (
                      <div className="step" key={step.id}>
                        <div className="step-number">{i + 1}</div>
                        <div>
                          <h4>{step.title}</h4>
                          <small>
                            {step.after.length
                              ? t('Depends on: ', 'Depende de: ') +
                                step.after
                                  .map((id) => p.steps.find((s) => s.id === id)?.title ?? id)
                                  .join(', ')
                              : t('No dependencies', 'Sin dependencias')}
                          </small>
                          {step.tool && <small> · {step.tool}</small>}
                          {step.evidence && <p>{step.evidence}</p>}
                          {step.result !== undefined && (
                            <pre>{JSON.stringify(step.result, null, 2)}</pre>
                          )}
                          {p.next?.includes(step.id) && !step.tool && (
                            <form
                              className="inline-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                const evidence = String(fields(e).evidence ?? '');
                                w.mutate({
                                  path: scoped(project, 'plan/' + p.id),
                                  body: { op: 'verify', step: step.id, evidence },
                                });
                              }}
                            >
                              <input
                                name="evidence"
                                aria-label={t('Evidence', 'Evidencia')}
                                placeholder={t(
                                  'Verification evidence',
                                  'Evidencia de verificación',
                                )}
                                required
                                maxLength={1500}
                              />
                              <button>{t('Verify', 'Verificar')}</button>
                            </form>
                          )}
                        </div>
                        <Badge state={step.state} />
                        {i < p.steps.length - 1 && <ArrowDown className="step-arrow" size={13} />}
                      </div>
                    ))}
                  </div>
                  {['prepared', 'running', 'paused', 'blocked'].includes(p.state) && (
                    <div className="actions">
                      {p.state !== 'blocked' && (
                        <button
                          disabled={w.isPending}
                          onClick={() =>
                            w.mutate({
                              path: scoped(project, 'plan/' + p.id),
                              body: { op: p.state === 'paused' ? 'resume' : 'pause' },
                            })
                          }
                        >
                          {p.state === 'paused' ? t('Resume', 'Reanudar') : t('Pause', 'Pausar')}
                        </button>
                      )}
                      <button
                        className="danger"
                        disabled={w.isPending}
                        onClick={() => {
                          if (confirm(t('Cancel this workflow?', '¿Cancelar este flujo?')))
                            w.mutate({
                              path: scoped(project, 'plan/' + p.id),
                              body: { op: 'cancel' },
                            });
                        }}
                      >
                        {t('Cancel', 'Cancelar')}
                      </button>
                    </div>
                  )}
                </article>
              ))
            ) : (
              <Empty>
                <GitBranch size={28} />
                {t('No workflows in this workspace.', 'No hay flujos en este espacio.')}
              </Empty>
            )}
          </Boundary>
        </Panel>
        <div className="stack">
          <Panel
            title={t('New workflow', 'Nuevo flujo')}
            action={
              <button onClick={() => setManual(!manual)}>
                {manual ? t('Use assistant', 'Usar asistente') : t('Manual plan', 'Plan manual')}
              </button>
            }
          >
            <form
              className="stack"
              key={String(manual)}
              onSubmit={(e) => {
                e.preventDefault();
                const data = fields(e);
                if (manual) {
                  const steps = String(data.steps)
                    .split('\n')
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .map((title, i) => ({
                      id: `step-${i + 1}`,
                      title,
                      after: i ? [`step-${i}`] : [],
                    }));
                  if (!steps.length) return;
                  w.mutate({
                    path: scoped(project, 'plan'),
                    body: {
                      objective: data.objective,
                      expected: data.expected,
                      priority: Number(data.priority),
                      steps,
                      autonomous: false,
                    },
                  });
                } else
                  w.mutate({
                    path: scoped(project, 'plan-draft'),
                    body: { objective: data.objective },
                  });
              }}
            >
              <label>
                {t('Objective', 'Objetivo')}
                <textarea
                  name="objective"
                  maxLength={1500}
                  required
                  placeholder={t('Describe the outcome…', 'Describí el resultado…')}
                />
              </label>
              {manual && (
                <>
                  <label>
                    {t('Expected result', 'Resultado esperado')}
                    <input name="expected" required maxLength={1000} />
                  </label>
                  <label>
                    {t('Steps, one per line', 'Pasos, uno por línea')}
                    <textarea name="steps" required />
                  </label>
                  <label>
                    {t('Priority', 'Prioridad')}
                    <input name="priority" type="number" min={0} max={10} defaultValue={5} />
                  </label>
                </>
              )}
              <button disabled={w.isPending} className="primary">
                {manual
                  ? t('Create plan', 'Crear plan')
                  : t('Request AI draft', 'Solicitar borrador IA')}
              </button>
            </form>
            <Feedback error={w.error} success={w.isSuccess} />
          </Panel>
          <Panel title={t('Plan drafts', 'Borradores de planes')}>
            <Boundary loading={drafts.isLoading} error={drafts.error}>
              {drafts.data?.length ? (
                drafts.data.map((d) => (
                  <article className="list-row" key={d.id}>
                    <div>
                      <h3>{d.text}</h3>
                      <Badge state={d.status} />
                      {d.proposal && (
                        <ol>
                          {d.proposal.steps.map((s) => (
                            <li key={s.id}>{s.title}</li>
                          ))}
                        </ol>
                      )}
                    </div>
                    {d.status === 'draft' && (
                      <button
                        disabled={w.isPending}
                        onClick={() => {
                          if (
                            confirm(
                              t(
                                'Approve the exact plan and its local tools?',
                                '¿Aprobar el plan exacto y sus herramientas locales?',
                              ),
                            )
                          )
                            w.mutate({
                              path: scoped(project, 'plan-draft/' + d.id),
                              body: { op: 'approve', autonomous: true },
                            });
                        }}
                      >
                        {t('Approve', 'Aprobar')}
                      </button>
                    )}
                  </article>
                ))
              ) : (
                <Empty>{t('No drafts.', 'No hay borradores.')}</Empty>
              )}
            </Boundary>
          </Panel>
        </div>
      </div>
    </>
  );
}
