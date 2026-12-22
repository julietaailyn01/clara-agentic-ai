import { MessageMarkdown } from '../shared/MessageMarkdown';
import React from 'react';
import { useState } from 'react';
import { useApi, useSession, useT, useWrite, scoped } from '../shared/api';
import { Badge, Boundary, Empty, Feedback, Stamp } from '../shared/ui';
import { type Chat } from '../shared/types';
import { Send, MessageSquare } from 'lucide-react';

export function Assistant() {
  const { project } = useSession();
  const t = useT();
  const chats = useApi<Chat[]>(scoped(project, 'chat'), !!project, 2000);
  const write = useWrite();
  const [message, setMessage] = useState('');
  return (
    <>
      <header className="page-title">
        <h1>{t('Assistant', 'Asistente')}</h1>
        <p>
          {t(
            'Your conversation is private to the selected workspace.',
            'Tu conversación es privada del espacio seleccionado.',
          )}
        </p>
      </header>
      <section className="panel chat-panel">
        <Boundary loading={chats.isLoading} error={chats.error}>
          <div className="chat-log" aria-live="polite">
            {chats.data?.length ? (
              chats.data.map((row) => (
                <div className="turn" key={row.id}>
                  <div className="question">
                    <small>
                      {t('You', 'Vos')} · <Stamp value={row.createdAt} />
                    </small>
                    <p>{row.text}</p>
                  </div>
                  <div className="reply">
                    <div className="agent-mark">C</div>
                    <div>
                      <div className="reply-meta">
                        <strong>Clara</strong>
                        <Badge state={row.status} />
                        {row.model && <small>{row.model}</small>}
                      </div>
                      {row.answer ? (
                        <MessageMarkdown text={row.answer} />
                      ) : (
                        <p>
                          {row.status === 'failed'
                            ? (row.error ?? t('Request failed', 'La solicitud falló'))
                            : t('Waiting for the agent…', 'Esperando al agente…')}
                        </p>
                      )}
                      {row.actionStatus && (
                        <small>
                          {(
                            {
                              not_executed: t('No tool execution', 'Sin ejecución de herramientas'),
                              completed: t('Action verified', 'Acción verificada'),
                              failed: t('Action failed', 'Acción fallida'),
                              pending: t('Action pending', 'Acción pendiente'),
                              not_authorized: t('Not authorized', 'No autorizada'),
                            } as Record<string, string>
                          )[row.actionStatus] ?? row.actionStatus}
                        </small>
                      )}
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <Empty>
                <MessageSquare size={32} />
                <h2>{t('Start a conversation', 'Iniciá una conversación')}</h2>
                <p>
                  {t(
                    'Ask about this workspace, its objectives or saved memory.',
                    'Consultá sobre el espacio, sus objetivos o recuerdos.',
                  )}
                </p>
              </Empty>
            )}
          </div>
        </Boundary>
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            if (!message.trim()) return;
            write.mutate(
              { path: scoped(project, 'chat'), body: { text: message } },
              { onSuccess: () => setMessage('') },
            );
          }}
        >
          <label className="sr-only" htmlFor="message">
            {t('Message', 'Mensaje')}
          </label>
          <textarea
            id="message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={4000}
            required
            placeholder={t('Message Clara…', 'Escribile a Clara…')}
          />
          <div>
            <small>{message.length}/4000</small>
            <button className="primary" disabled={write.isPending || !message.trim()}>
              <Send size={16} />
              {t('Send', 'Enviar')}
            </button>
          </div>
        </form>
        <Feedback error={write.error} />
      </section>
    </>
  );
}
