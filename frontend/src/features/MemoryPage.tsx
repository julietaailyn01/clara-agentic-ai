import React from 'react';
import { useState } from 'react';
import { useApi, useSession, useT, useWrite, scoped, request } from '../shared/api';
import { Boundary, Empty, Feedback, Panel, Stamp, fields } from '../shared/ui';
import { memoryForm, type Memory } from '../shared/types';

export function MemoryPage() {
  const t = useT();
  const { project, token } = useSession();
  const q = useApi<Memory[]>(scoped(project, 'memory'), !!project);
  const w = useWrite();
  const [query, setQuery] = useState('');
  const [recallRows, setRecallRows] = useState<Memory[] | null>(null);
  const [recallError, setRecallError] = useState<unknown>(null);
  const [recalling, setRecalling] = useState(false);
  const [edit, setEdit] = useState<Memory | null>(null);
  const [formError, setFormError] = useState('');
  return (
    <>
      <header className="page-title">
        <h1>{t('Memory', 'Memoria')}</h1>
        <p>
          {t(
            'Persistent, scoped knowledge available to the assistant.',
            'Conocimiento persistente del espacio disponible para Clara.',
          )}
        </p>
      </header>
      <div className="columns">
        <Panel title={t('Saved knowledge', 'Conocimiento guardado')}>
          <input
            aria-label={t('Filter memory', 'Filtrar memoria')}
            placeholder={t('Filter memory…', 'Filtrar memoria…')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="actions">
            <button
              disabled={!query.trim() || recalling}
              onClick={async () => {
                setRecalling(true);
                setRecallError(null);
                try {
                  setRecallRows(
                    await request<Memory[]>(token, scoped(project, 'recall'), { query }),
                  );
                } catch (error) {
                  setRecallError(error);
                } finally {
                  setRecalling(false);
                }
              }}
            >
              {t('Recall from backend', 'Buscar en memoria')}
            </button>
            {recallRows && (
              <button onClick={() => setRecallRows(null)}>
                {t('Clear recall', 'Limpiar búsqueda')}
              </button>
            )}
          </div>
          <Feedback error={recallError} />
          <Boundary loading={q.isLoading} error={q.error}>
            {(recallRows ?? q.data)
              ?.filter(
                (m) =>
                  recallRows !== null ||
                  (m.title + ' ' + m.text).toLowerCase().includes(query.toLowerCase()),
              )
              .map((m) => (
                <article className="list-row" key={m.id}>
                  <div>
                    <h3>{m.title}</h3>
                    <p className="preserve">{m.text}</p>
                    <small>
                      <Stamp value={m.updatedAt} />
                    </small>
                  </div>
                  <button onClick={() => setEdit(m)}>{t('Edit', 'Editar')}</button>
                  <button
                    className="danger"
                    disabled={w.isPending}
                    onClick={() => {
                      if (
                        confirm(
                          t(
                            'Permanently forget this record?',
                            '¿Olvidar este recuerdo permanentemente?',
                          ),
                        )
                      )
                        w.mutate({
                          path: scoped(project, 'memory/' + m.id),
                          body: { op: 'forget' },
                        });
                    }}
                  >
                    {t('Forget', 'Olvidar')}
                  </button>
                </article>
              ))}
            {!q.data?.length && (
              <Empty>{t('No saved knowledge.', 'No hay recuerdos guardados.')}</Empty>
            )}
          </Boundary>
        </Panel>
        <Panel
          title={edit ? t('Edit record', 'Editar recuerdo') : t('New memory', 'Nuevo recuerdo')}
        >
          <form
            key={edit?.id ?? 'new'}
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = memoryForm.safeParse(fields(e));
              if (!parsed.success) {
                setFormError(parsed.error.issues[0].message);
                return;
              }
              setFormError('');
              w.mutate(
                {
                  path: scoped(project, 'memory' + (edit ? '/' + edit.id : '')),
                  body: parsed.data,
                },
                { onSuccess: () => setEdit(null) },
              );
            }}
          >
            <label>
              {t('Title', 'Título')}
              <input name="title" defaultValue={edit?.title} required maxLength={180} />
            </label>
            <label>
              {t('Knowledge', 'Conocimiento')}
              <textarea name="text" defaultValue={edit?.text} required maxLength={8000} />
            </label>
            <button className="primary" disabled={w.isPending}>
              {t('Save memory', 'Guardar memoria')}
            </button>
            {edit && (
              <button type="button" onClick={() => setEdit(null)}>
                {t('Cancel', 'Cancelar')}
              </button>
            )}
            <Feedback error={formError || w.error} success={w.isSuccess} />
          </form>
        </Panel>
      </div>
    </>
  );
}
