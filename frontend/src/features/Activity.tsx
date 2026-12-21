import React from 'react';
import { useApi, useSession, useT, scoped } from '../shared/api';
import { Badge, Boundary, Empty, Panel, Stamp } from '../shared/ui';
import { type Audit } from '../shared/types';

export function Activity() {
  const t = useT();
  const { project } = useSession();
  const audit = useApi<Audit[]>(scoped(project, 'audit'), !!project, 5000);
  return (
    <>
      <header className="page-title">
        <h1>{t('Activity', 'Actividad')}</h1>
        <p>
          {t(
            'Recorded transitions and audit events.',
            'Transiciones y eventos de auditoría registrados.',
          )}
        </p>
      </header>
      <Panel title={t('Audit trail', 'Registro de auditoría')}>
        <Boundary loading={audit.isLoading} error={audit.error}>
          {audit.data?.length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t('Event', 'Evento')}</th>
                    <th>{t('State', 'Estado')}</th>
                    <th>{t('Timestamp', 'Fecha')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...audit.data].reverse().map((a) => (
                    <tr key={a.id}>
                      <td>{a.event ?? a.tool ?? a.step ?? a.id}</td>
                      <td>{a.state ? <Badge state={a.state} /> : '—'}</td>
                      <td>
                        <Stamp value={a.at} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>{t('No audit events recorded.', 'No hay eventos de auditoría.')}</Empty>
          )}
        </Boundary>
      </Panel>
    </>
  );
}
