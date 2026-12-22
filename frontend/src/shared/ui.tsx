import React from 'react';
import type { ReactNode, FormEvent } from 'react';
import { useT } from './api';
export function Badge({ state }: { state: string }) {
  const t = useT();
  const labels: Record<string, string> = {
    done: t('Completed', 'Completado'),
    running: t('Running', 'En ejecución'),
    pending: t('Pending', 'Pendiente'),
    prepared: t('Prepared', 'Preparado'),
    failed: t('Failed', 'Fallido'),
    active: t('Active', 'Activo'),
    review: t('Review', 'Revisión'),
    unreserved: t('Unreserved', 'Sin reserva'),
    paused: t('Paused', 'Pausado'),
    cancelled: t('Cancelled', 'Cancelado'),
    blocked: t('Blocked', 'Bloqueado'),
    archived: t('Archived', 'Archivado'),
    approved: t('Approved', 'Aprobado'),
    accepted: t('Accepted', 'Aceptado'),
    draft: t('Draft', 'Borrador'),
    queued: t('Queued', 'En cola'),
    reviewed: t('Reviewed', 'Revisado'),
    cancelling: t('Cancelling', 'Cancelando'),
    used: t('Used', 'Utilizado'),
  };
  return (
    <span className={`badge badge-${state}`}>
      <i />
      {labels[state] ?? state}
    </span>
  );
}
export function Panel({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function Boundary({
  loading,
  error,
  children,
}: {
  loading: boolean;
  error: unknown;
  children: ReactNode;
}) {
  const t = useT();
  if (loading)
    return (
      <div className="loading" role="status">
        <span className="spinner" />
        {t('Loading…', 'Cargando…')}
      </div>
    );
  if (error)
    return (
      <div role="alert" className="error">
        {error instanceof Error ? error.message : String(error)}
      </div>
    );
  return <>{children}</>;
}
export function Feedback({ error, success }: { error: unknown; success?: boolean }) {
  const t = useT();
  if (error)
    return (
      <p role="alert" className="error">
        {error instanceof Error ? error.message : String(error)}
      </p>
    );
  if (success)
    return (
      <p role="status" className="success">
        {t('Changes saved.', 'Cambios guardados.')}
      </p>
    );
  return null;
}
export const fields = (event: FormEvent<HTMLFormElement>) =>
  Object.fromEntries(new FormData(event.currentTarget).entries());
export function Stamp({ value }: { value?: string | number }) {
  return <time>{value ? new Date(value).toLocaleString() : '—'}</time>;
}
