import React from 'react';
import { useState } from 'react';
import { useApi, useSession, useT, useWrite, scoped } from '../shared/api';
import { Badge, Boundary, Feedback, Panel, fields } from '../shared/ui';
import { workspaceForm, type Workspace } from '../shared/types';

export function Workspaces() {
  const t = useT();
  const { setProject } = useSession();
  const q = useApi<Workspace[]>('workspaces');
  const w = useWrite();
  const [error, setError] = useState('');
  return (
    <>
      <header className="page-title">
        <h1>{t('Workspaces', 'Espacios de trabajo')}</h1>
        <p>
          {t(
            'Manage independent contexts and their settings.',
            'Administrá contextos independientes y sus ajustes.',
          )}
        </p>
      </header>
      <div className="columns">
        <Panel title={t('Workspace directory', 'Directorio')}>
          <Boundary loading={q.isLoading} error={q.error}>
            {q.data?.map((s) => (
              <article className="list-row" key={s.id}>
                <div>
                  <h3>{s.name}</h3>
                  <p>{s.description || s.id}</p>
                </div>
                <Badge state={s.state} />
                {s.state === 'active' && (
                  <button onClick={() => setProject(s.id)}>{t('Select', 'Elegir')}</button>
                )}
                <button
                  disabled={w.isPending}
                  onClick={() => {
                    if (
                      s.state === 'active' &&
                      !confirm(t('Archive this workspace?', '¿Archivar este espacio?'))
                    )
                      return;
                    w.mutate({
                      path: scoped(s.id),
                      body: {
                        name: s.name,
                        description: s.description ?? '',
                        state: s.state === 'active' ? 'archived' : 'active',
                      },
                    });
                  }}
                >
                  {s.state === 'active' ? t('Archive', 'Archivar') : t('Restore', 'Restaurar')}
                </button>
              </article>
            ))}
          </Boundary>
        </Panel>
        <Panel title={t('Create workspace', 'Crear espacio')}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = workspaceForm.safeParse(fields(e));
              if (!parsed.success) {
                setError(parsed.error.issues[0].message);
                return;
              }
              setError('');
              w.mutate({ path: 'workspaces', body: parsed.data });
            }}
          >
            <label>
              {t('Identifier', 'Identificador')}
              <input name="id" placeholder="research-lab" required pattern="[a-z][a-z0-9-]{1,47}" />
            </label>
            <label>
              {t('Name', 'Nombre')}
              <input name="name" required maxLength={100} />
            </label>
            <label>
              {t('Description', 'Descripción')}
              <textarea name="description" maxLength={1000} />
            </label>
            <button className="primary" disabled={w.isPending}>
              {t('Create workspace', 'Crear espacio')}
            </button>
            <Feedback error={error || w.error} success={w.isSuccess} />
          </form>
        </Panel>
      </div>
    </>
  );
}
