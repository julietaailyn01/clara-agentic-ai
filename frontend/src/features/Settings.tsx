import { IntegrationTools } from './IntegrationTools';
import React from 'react';
import { useApi, useSession, useT, useWrite } from '../shared/api';
import { Badge, Boundary, Empty, Feedback, Panel, fields } from '../shared/ui';
import type { Profile, Integrations } from '../shared/types';

export function Settings() {
  const t = useT();
  const { token, setToken, language, setLanguage, project } = useSession();
  const profile = useApi<Profile>('profile-mode');
  const settings = useApi<Integrations>('integration-settings', !!token);
  const w = useWrite();
  const repo = useApi<{
    cacheConfigured: boolean;
    repositories: { id: string; path: string; read: string[]; edit: string[]; test: string[] }[];
  }>('repo-settings/' + project, !!project);
  return (
    <>
      <header className="page-title">
        <h1>{t('Settings', 'Configuración')}</h1>
        <p>
          {t(
            'Runtime capabilities and local preferences.',
            'Capacidades activas y preferencias locales.',
          )}
        </p>
        <a href="/legacy" target="_blank" rel="noreferrer">
          {t(
            'Advanced integration tools (legacy panel)',
            'Herramientas avanzadas (panel anterior)',
          )}
        </a>
      </header>
      <div className="columns">
        <Panel title={t('Preferences', 'Preferencias')}>
          <div className="list-row">
            <label htmlFor="language">{t('Language', 'Idioma')}</label>
            <select
              id="language"
              value={language}
              onChange={(e) => setLanguage(e.target.value === 'es' ? 'es' : 'en')}
            >
              <option value="en">English</option>
              <option value="es">Español</option>
            </select>
          </div>
          <div className="list-row">
            <span>{t('Local session', 'Sesión local')}</span>
            <button onClick={() => setToken('')}>{t('Sign out', 'Cerrar sesión')}</button>
          </div>
        </Panel>
        <Panel title={t('Effective capabilities', 'Capacidades efectivas')}>
          <Boundary loading={profile.isLoading} error={profile.error}>
            {Object.entries(profile.data ?? {}).map(([name, enabled]) => (
              <div className="list-row" key={name}>
                <span>{name}</span>
                <Badge state={enabled ? 'active' : 'paused'} />
              </div>
            ))}
          </Boundary>
        </Panel>
      </div>
      <Panel title={t('Integration configuration', 'Configuración de integraciones')}>
        <Boundary loading={settings.isLoading} error={null}>
          {settings.data ? (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const selection = Object.fromEntries(
                  Object.keys(settings.data!.available)
                    .filter((k) => settings.data!.available[k])
                    .map((k) => [k, (form.elements.namedItem(k) as HTMLInputElement).checked]),
                );
                w.mutate({ path: 'integration-settings', body: selection });
              }}
            >
              {Object.entries(settings.data.available).map(([name, available]) => (
                <label className="check-row" key={name}>
                  <input
                    type="checkbox"
                    name={name}
                    disabled={!available}
                    defaultChecked={settings.data?.selected[name]}
                  />
                  <span>{name}</span>
                  <small>
                    {available ? t('Configured', 'Configurado') : t('Unavailable', 'No disponible')}
                  </small>
                </label>
              ))}
              <button className="primary" disabled={w.isPending}>
                {t('Save configuration', 'Guardar configuración')}
              </button>
            </form>
          ) : (
            <Empty>
              {t(
                'Configuration is not exposed by this runtime.',
                'Este entorno no expone la configuración.',
              )}
            </Empty>
          )}
        </Boundary>
        <Feedback error={w.error} success={w.isSuccess} />
      </Panel>
      <Panel title={t('Repository authorization', 'Autorización de repositorios')}>
        {repo.data ? (
          <>
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                const data = fields(e);
                const list = (key: string) =>
                  String(data[key] ?? '')
                    .split('\n')
                    .map((v) => v.trim())
                    .filter(Boolean);
                if (
                  confirm(
                    t('Authorize these exact file scopes?', '¿Autorizar estos ámbitos exactos?'),
                  )
                )
                  w.mutate({
                    path: 'repo-settings/' + project,
                    body: {
                      repository: data.repository,
                      path: data.path,
                      cache: data.cache,
                      read: list('read'),
                      edit: list('edit'),
                      test: list('test'),
                      operation: 'save',
                      authorize: true,
                    },
                  });
              }}
            >
              <label>
                {t('Repository identifier', 'Identificador')}
                <input name="repository" required />
              </label>
              <label>
                {t('Git path', 'Ruta Git')}
                <input name="path" required />
              </label>
              <label>
                {t('Isolated cache', 'Caché aislado')}
                <input name="cache" required={!repo.data.cacheConfigured} />
              </label>
              {['read', 'edit', 'test'].map((key) => (
                <label key={key}>
                  {key}
                  <textarea name={key} required />
                </label>
              ))}
              <button className="primary" disabled={w.isPending}>
                {t('Authorize repository', 'Autorizar repositorio')}
              </button>
            </form>
            {repo.data.repositories.map((r) => (
              <div className="list-row" key={r.id}>
                <div>
                  <strong>{r.id}</strong>
                  <p>{r.path}</p>
                </div>
                <button
                  onClick={() => {
                    if (confirm(t('Revoke repository?', '¿Revocar repositorio?')))
                      w.mutate({
                        path: 'repo-settings/' + project,
                        body: { repository: r.id, operation: 'remove', authorize: true },
                      });
                  }}
                >
                  {t('Revoke', 'Revocar')}
                </button>
              </div>
            ))}
          </>
        ) : (
          <Empty>
            {t(
              'Repository configuration is unavailable in this runtime.',
              'Configuración de repositorios no disponible en este entorno.',
            )}
          </Empty>
        )}
      </Panel>
      <IntegrationTools />
    </>
  );
}
