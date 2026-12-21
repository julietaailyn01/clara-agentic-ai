import React from 'react';
import { useApi, useSession, useT, scoped } from '../shared/api';
import { Badge, Boundary, Empty, Panel } from '../shared/ui';
import {
  type Chat,
  type Memory,
  type Workspace,
  type Plan,
  type Objective,
  type Resources,
} from '../shared/types';
import { ArrowUpRight, Database, GitBranch, MessageSquare, CheckCircle2 } from 'lucide-react';
import { Link } from 'react-router-dom';

export function Overview() {
  const { project } = useSession();
  const t = useT();
  const spaces = useApi<Workspace[]>('workspaces');
  const chats = useApi<Chat[]>(scoped(project, 'chat'), !!project, 4000);
  const plans = useApi<Plan[]>(scoped(project, 'plan'), !!project, 4000);
  const memories = useApi<Memory[]>(scoped(project, 'memory'), !!project);
  const objectives = useApi<Objective[]>(scoped(project, 'objective'), !!project);
  const resources = useApi<Resources>('resources', true, 5000);
  const counts = [
    {
      label: t('Workspaces', 'Espacios'),
      value: spaces.data?.filter((x) => x.state === 'active').length,
      icon: Database,
      to: '/workspaces',
    },
    {
      label: t('Messages', 'Mensajes'),
      value: chats.data?.length,
      icon: MessageSquare,
      to: '/assistant',
    },
    {
      label: t('Active workflows', 'Flujos activos'),
      value: plans.data?.filter((x) =>
        ['prepared', 'running', 'paused', 'blocked'].includes(x.state),
      ).length,
      icon: GitBranch,
      to: '/workflows',
    },
    {
      label: t('Memory records', 'Recuerdos'),
      value: memories.data?.length,
      icon: CheckCircle2,
      to: '/memory',
    },
  ];
  return (
    <>
      <div className="intro">
        <div>
          <span className="eyebrow">{t('Workspace intelligence', 'Inteligencia del espacio')}</span>
          <h1>{t('Operations overview', 'Resumen operativo')}</h1>
          <p>
            {t(
              'Monitor work, decisions and agent execution in your selected workspace.',
              'Supervisá tareas, decisiones y ejecución del espacio seleccionado.',
            )}
          </p>
        </div>
        <Link className="primary link-button" to="/assistant">
          {t('Open assistant', 'Abrir asistente')} <ArrowUpRight size={17} />
        </Link>
      </div>
      <div className="metrics">
        {counts.map(({ label, value, icon: Icon, to }) => (
          <Link key={to} to={to} className="metric">
            <div>
              <Icon size={18} />
              <span>{label}</span>
            </div>
            <strong>{value ?? '—'}</strong>
            <ArrowUpRight size={15} className="metric-arrow" />
          </Link>
        ))}
      </div>
      <div className="columns">
        <Panel
          title={t('Workflow execution', 'Ejecución de flujos')}
          action={<Link to="/workflows">{t('View all', 'Ver todo')}</Link>}
        >
          <Boundary loading={plans.isLoading} error={plans.error}>
            {plans.data?.length ? (
              plans.data.map((p) => (
                <article className="list-row" key={p.id}>
                  <div>
                    <h3>{p.objective}</h3>
                    <small>
                      {p.steps.filter((s) => s.state === 'done').length}/{p.steps.length}{' '}
                      {t('steps verified', 'pasos verificados')}
                    </small>
                    <div className="progress">
                      <span
                        style={{
                          width: `${p.steps.length ? (100 * p.steps.filter((s) => s.state === 'done').length) / p.steps.length : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                  <Badge state={p.state} />
                </article>
              ))
            ) : (
              <Empty>{t('No workflows yet.', 'Todavía no hay flujos.')}</Empty>
            )}
          </Boundary>
        </Panel>
        <Panel
          title={t('Infrastructure', 'Infraestructura')}
          action={<Link to="/infrastructure">{t('Details', 'Detalles')}</Link>}
        >
          <Boundary loading={resources.isLoading} error={resources.error}>
            <div className="resource-summary">
              <Badge state={resources.data?.state ?? 'unknown'} />
              <p>
                {resources.data?.telemetry
                  ? t('GPU telemetry available', 'Telemetría GPU disponible')
                  : t('No live telemetry reported', 'Sin telemetría en vivo')}
              </p>
            </div>
            {resources.data?.telemetry?.gpus.map((g) => (
              <div className="list-row" key={g.id}>
                <span>{g.name}</span>
                <b>{g.temperature} °C</b>
              </div>
            ))}
          </Boundary>
        </Panel>
      </div>
      <Panel title={t('Workspace objectives', 'Objetivos del espacio')}>
        <Boundary loading={objectives.isLoading} error={objectives.error}>
          {objectives.data?.length ? (
            objectives.data.map((o) => (
              <article className="list-row" key={o.id}>
                <div>
                  <h3>{o.title}</h3>
                  <p>{o.text}</p>
                </div>
              </article>
            ))
          ) : (
            <Empty>{t('No objectives recorded.', 'No hay objetivos registrados.')}</Empty>
          )}
        </Boundary>
      </Panel>
    </>
  );
}
