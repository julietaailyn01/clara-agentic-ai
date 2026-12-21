import React, { useState } from 'react';
import { request, useSession, useT, useApi, useWrite } from '../shared/api';
import { Panel, Feedback, Boundary, Badge, fields, Empty } from '../shared/ui';
import type { Profile } from '../shared/types';

type CalendarResult = {
  status?: string;
  state?: string;
  id?: string;
  direct?: boolean;
  action?: { operation: string; title: string; start: string };
  events?: { id: string; summary: string; start?: { dateTime?: string; date?: string } }[];
  partial?: boolean;
  receipt?: { provider: string; eventId: string };
};
type Report = {
  id: string;
  query?: string;
  at?: string;
  sources?: { url: string; title?: string; citation?: string; kind?: string }[];
};
type Binding = { id: string; thread: number; project: string | null; voiceMode?: string };
type VisualJob = {
  id: string;
  app: string;
  state: string;
  steps?: { operation: string; control: string; text?: string }[];
};
export function IntegrationTools() {
  const { project, token } = useSession();
  const t = useT();
  const profile = useApi<Profile>('profile-mode');
  const w = useWrite();
  const research = useApi<Report[]>(
    'research-projects/' + project,
    profile.data?.projectResearch === true,
  );
  const bindings = useApi<Binding[]>('telegram-projects', profile.data?.projectTelegram === true);
  const visuals = useApi<VisualJob[]>(
    'visual-projects/' + project,
    profile.data?.projectVisual === true,
    3000,
  );
  const [calendar, setCalendar] = useState<CalendarResult | null>(null);
  const [result, setResult] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function send<T>(path: string, body: unknown, receive: (data: T) => void) {
    setBusy(true);
    setError(null);
    try {
      receive(await request<T>(token, path, body));
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }
  if (!profile.data) return null;
  return (
    <>
      <Feedback error={error || w.error} />
      {profile.data.projectCalendar && (
        <Panel title={t('Calendar', 'Calendario')}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void send<CalendarResult>(
                'calendar-preview/' + project,
                { op: 'submit', text: fields(e).text },
                setCalendar,
              );
            }}
          >
            <label>
              {t('Calendar request', 'Pedido de agenda')}
              <textarea name="text" required maxLength={500} />
            </label>
            <button className="primary" disabled={busy}>
              {t('Process request', 'Procesar pedido')}
            </button>
          </form>
          {calendar?.status === 'prepared' && calendar.action && (
            <div className="list-row">
              <div>
                <b>{calendar.action.title}</b>
                <p>
                  {calendar.action.operation} · {calendar.action.start}
                </p>
              </div>
              <button
                disabled={busy}
                onClick={() => {
                  if (
                    confirm(
                      t('Confirm this exact calendar change?', '¿Confirmar este cambio exacto?'),
                    )
                  )
                    void send<CalendarResult>(
                      'calendar-preview/' + project,
                      { op: 'confirm', id: calendar.id, authorize: true },
                      setCalendar,
                    );
                }}
              >
                {t('Confirm', 'Confirmar')}
              </button>
            </div>
          )}
          {calendar?.events?.map((event) => (
            <div className="list-row" key={event.id}>
              <b>{event.summary}</b>
              <span>{event.start?.dateTime ?? event.start?.date}</span>
            </div>
          ))}
          {calendar?.state && (
            <p role="status">
              <Badge state={calendar.state} />
              {calendar.receipt ? ` · ${calendar.receipt.provider}` : ''}
            </p>
          )}
          {calendar?.partial && <p>{t('Partial results', 'Resultados parciales')}</p>}
        </Panel>
      )}
      {profile.data.projectResearch && (
        <Panel title={t('Public research', 'Investigación pública')}>
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              w.mutate({
                path: 'research-projects/' + project,
                body: { query: fields(e).query, authorizePublicQuery: true },
              });
            }}
          >
            <input
              name="query"
              aria-label={t('Public topic', 'Tema público')}
              required
              placeholder={t('Public topic', 'Tema público')}
            />
            <button className="primary" disabled={w.isPending}>
              {t('Search', 'Buscar')}
            </button>
          </form>
          <Boundary loading={research.isLoading} error={research.error}>
            {research.data?.map((report) => (
              <article className="workflow" key={report.id}>
                <h3>{report.query ?? report.id}</h3>
                {report.sources?.map((source) => (
                  <p key={source.url}>
                    {/^https:\/\//.test(source.url) ? (
                      <a href={source.url} target="_blank" rel="noreferrer">
                        {source.title ?? source.citation ?? source.url}
                      </a>
                    ) : (
                      (source.title ?? source.url)
                    )}
                  </p>
                ))}
              </article>
            ))}
            {!research.data?.length && (
              <Empty>{t('No research reports', 'Sin informes de investigación')}</Empty>
            )}
          </Boundary>
        </Panel>
      )}
      {profile.data.projectTelegram && (
        <Panel title="Telegram">
          <Boundary loading={bindings.isLoading} error={bindings.error}>
            {bindings.data?.map((row) => (
              <div className="list-row" key={row.id}>
                <span>
                  {t('Topic', 'Tema')} {row.thread} · {row.project ?? '—'}
                </span>
                <button
                  onClick={() =>
                    w.mutate({
                      path: 'telegram-projects',
                      body: { thread: row.thread, project, voiceMode: row.voiceMode ?? 'text' },
                    })
                  }
                >
                  {t('Bind to selected workspace', 'Vincular al espacio seleccionado')}
                </button>
              </div>
            ))}
          </Boundary>
        </Panel>
      )}
      {profile.data.projectMail && (
        <Panel title={t('Mail', 'Correo')}>
          <div className="actions">
            <button
              disabled={busy}
              onClick={() =>
                void send('mail-projects/' + project, { operation: 'capabilities' }, setResult)
              }
            >
              {t('Check permissions', 'Consultar permisos')}
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void send('mail-projects/' + project, { operation: 'read' }, setResult)
              }
            >
              {t('Read messages', 'Leer mensajes')}
            </button>
          </div>
          {result !== null && <pre className="patch">{JSON.stringify(result, null, 2)}</pre>}
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void send(
                'mail-projects/' + project,
                { operation: 'draft', ...fields(e) },
                setResult,
              );
            }}
          >
            <label>
              {t('Recipient', 'Destinatario')}
              <input name="to" type="email" required />
            </label>
            <label>
              {t('Subject', 'Asunto')}
              <input name="subject" required />
            </label>
            <label>
              {t('Draft', 'Borrador')}
              <textarea name="text" required />
            </label>
            <button disabled={busy}>{t('Save draft', 'Guardar borrador')}</button>
          </form>
        </Panel>
      )}
      {profile.data.projectVisual && (
        <Panel title={t('Visual operations', 'Operaciones visuales')}>
          <Boundary loading={visuals.isLoading} error={visuals.error}>
            {visuals.data?.map((job) => (
              <article key={job.id} className="workflow">
                <h3>{job.app}</h3>
                <Badge state={job.state} />
                <ol>
                  {job.steps?.map((step, i) => (
                    <li key={i}>
                      {step.operation} · {step.control} {step.text}
                    </li>
                  ))}
                </ol>
                {['draft', 'paused'].includes(job.state) && (
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          t('Approve exact visual sequence?', '¿Aprobar la secuencia exacta?'),
                        )
                      )
                        w.mutate({
                          path: 'visual-projects/' + project,
                          body: { operation: 'approve', id: job.id, authorize: true },
                        });
                    }}
                  >
                    {t('Approve', 'Aprobar')}
                  </button>
                )}
                {['draft', 'approved', 'paused', 'running'].includes(job.state) && (
                  <button
                    onClick={() =>
                      w.mutate({
                        path: 'visual-projects/' + project,
                        body: { operation: 'cancel', id: job.id },
                      })
                    }
                  >
                    {t('Cancel', 'Cancelar')}
                  </button>
                )}
              </article>
            ))}
          </Boundary>
        </Panel>
      )}
    </>
  );
}
