import React from 'react';
import { useApi, useSession, useT, useWrite } from '../shared/api';
import { Badge, Boundary, Empty, Feedback, Panel, fields } from '../shared/ui';
import type { CodeData, Profile } from '../shared/types';

export function Coding() {
  const t = useT();
  const { project } = useSession();
  const profile = useApi<Profile>('profile-mode');
  const q = useApi<CodeData>(
    'code-projects/' + project,
    !!project && profile.data?.projectCode === true,
    3000,
  );
  const w = useWrite();
  return (
    <>
      <header className="page-title">
        <h1>{t('Coding agent', 'Agente de programación')}</h1>
        <p>
          {t(
            'Authorized repositories, isolated tests and reviewed commits.',
            'Repositorios autorizados, pruebas aisladas y commits revisados.',
          )}
        </p>
      </header>
      <Boundary loading={profile.isLoading} error={profile.error}>
        {!profile.data?.projectCode ? (
          <Panel title={t('Execution unavailable', 'Ejecución no disponible')}>
            <Empty>
              {t(
                'No coding configuration is active in this runtime. Enable a verified repository and isolated cache in the local setup.',
                'No hay configuración de programación activa. Configurá un repositorio verificado y caché aislado en el entorno local.',
              )}
            </Empty>
          </Panel>
        ) : (
          <div className="columns">
            <Panel title={t('Coding jobs', 'Trabajos de programación')}>
              <Boundary loading={q.isLoading} error={q.error}>
                {q.data?.jobs.map((job) => (
                  <article className="workflow" key={job.id}>
                    <div className="workflow-heading">
                      <div>
                        <h3>{job.repository}</h3>
                        <p>{job.task}</p>
                      </div>
                      <Badge state={job.status} />
                    </div>
                    <p>{job.stage ?? job.reason}</p>
                    {job.patch && <pre className="patch">{job.patch}</pre>}
                    {job.commit && <code>{job.commit}</code>}
                    <div className="actions">
                      {job.status === 'draft' && (
                        <button
                          onClick={() => {
                            if (
                              confirm(
                                t('Approve the exact coding task?', '¿Autorizar la tarea exacta?'),
                              )
                            )
                              w.mutate({
                                path: 'code-projects/' + project,
                                body: { operation: 'approve', id: job.id, authorize: true },
                              });
                          }}
                        >
                          {t('Approve', 'Autorizar')}
                        </button>
                      )}
                      {['draft', 'queued', 'running'].includes(job.status) && (
                        <button
                          onClick={() =>
                            w.mutate({
                              path: 'code-projects/' + project,
                              body: { operation: 'cancel', id: job.id },
                            })
                          }
                        >
                          {t('Cancel', 'Cancelar')}
                        </button>
                      )}
                      {job.status === 'review' && (
                        <button
                          onClick={() => {
                            if (
                              confirm(
                                t(
                                  'Approve this exact commit for manual review?',
                                  '¿Aprobar este commit exacto para revisión manual?',
                                ),
                              )
                            )
                              w.mutate({
                                path: 'code-projects/' + project,
                                body: {
                                  operation: 'review',
                                  id: job.id,
                                  commit: job.commit,
                                  authorize: true,
                                },
                              });
                          }}
                        >
                          {t('Approve commit', 'Aprobar commit')}
                        </button>
                      )}
                    </div>
                  </article>
                ))}
                {!q.data?.jobs.length && (
                  <Empty>{t('No coding jobs.', 'No hay trabajos de programación.')}</Empty>
                )}
              </Boundary>
            </Panel>
            <Panel title={t('Prepare task', 'Preparar tarea')}>
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  w.mutate({
                    path: 'code-projects/' + project,
                    body: { operation: 'prepare', ...fields(e) },
                  });
                }}
              >
                <label>
                  {t('Repository', 'Repositorio')}
                  <select name="repository" required>
                    {q.data?.repositories.map((r) => <option key={r.id}>{r.id}</option>)}
                  </select>
                </label>
                <label>
                  {t('Task', 'Tarea')}
                  <textarea name="task" required maxLength={1500} />
                </label>
                <button className="primary" disabled={!q.data?.repositories.length || w.isPending}>
                  {t('Prepare', 'Preparar')}
                </button>
                <Feedback error={w.error} success={w.isSuccess} />
              </form>
            </Panel>
          </div>
        )}
      </Boundary>
    </>
  );
}
