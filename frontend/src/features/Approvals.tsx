import React from 'react';
import { useApi, useSession, useT, useWrite, scoped } from '../shared/api';
import { Badge, Boundary, Empty, Feedback, Panel, Stamp } from '../shared/ui';
import type { Draft, Approval } from '../shared/types';
import { ShieldCheck } from 'lucide-react';

export function Approvals() {
  const t = useT();
  const { project } = useSession();
  const q = useApi<Approval[]>(scoped(project, 'approval'), !!project, 4000);
  const draft = useApi<Draft[]>(scoped(project, 'plan-draft'), !!project, 4000);
  const w = useWrite();
  return (
    <>
      <header className="page-title">
        <h1>{t('Approvals', 'Aprobaciones')}</h1>
        <p>
          {t(
            'Human review of exact operations. Only the service can authorize execution.',
            'Revisión humana de operaciones exactas. Solo el servicio autoriza la ejecución.',
          )}
        </p>
      </header>
      <Panel title={t('Pending plan reviews', 'Planes pendientes de revisión')}>
        <Boundary loading={draft.isLoading} error={draft.error}>
          {draft.data
            ?.filter((row) => row.status === 'draft')
            .map((row) => (
              <article className="list-row" key={row.id}>
                <div>
                  <h3>{row.text}</h3>
                  <p>{row.proposal?.expected}</p>
                  <ol>{row.proposal?.steps.map((s) => <li key={s.id}>{s.title}</li>)}</ol>
                </div>
                <button
                  className="primary"
                  disabled={w.isPending}
                  onClick={() => {
                    if (confirm(t('Approve this exact draft?', '¿Aprobar este borrador exacto?')))
                      w.mutate({
                        path: scoped(project, 'plan-draft/' + row.id),
                        body: { op: 'approve', autonomous: true },
                      });
                  }}
                >
                  {t('Approve', 'Aprobar')}
                </button>
              </article>
            ))}
          {!draft.data?.some((row) => row.status === 'draft') && (
            <Empty>
              <ShieldCheck size={30} />
              {t('No pending plan reviews.', 'No hay planes pendientes de revisión.')}
            </Empty>
          )}
        </Boundary>
        <Feedback error={w.error} />
      </Panel>
      <Panel title={t('Permission records', 'Registros de permisos')}>
        <Boundary loading={q.isLoading} error={q.error}>
          {q.data?.length ? (
            q.data.map((row) => (
              <div className="list-row" key={row.id}>
                <code>{row.id}</code>
                <Badge state={row.status} />
                <Stamp value={row.expires} />
              </div>
            ))
          ) : (
            <Empty>
              {t('No authorization records yet.', 'Todavía no hay registros de autorización.')}
            </Empty>
          )}
        </Boundary>
      </Panel>
    </>
  );
}
