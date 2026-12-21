import React from 'react';
import { useApi, useT } from '../shared/api';
import { Badge, Boundary, Empty, Panel, Stamp } from '../shared/ui';
import { type Resources } from '../shared/types';

export function Infrastructure() {
  const t = useT();
  const r = useApi<Resources>('resources', true, 5000);
  return (
    <>
      <header className="page-title">
        <h1>{t('Infrastructure', 'Infraestructura')}</h1>
        <p>
          {t(
            'Live resource lease and hardware telemetry, when reported.',
            'Reserva de recursos y telemetría, cuando están disponibles.',
          )}
        </p>
      </header>
      <Boundary loading={r.isLoading} error={r.error}>
        <Panel title={t('Resource coordination', 'Coordinación de recursos')}>
          <div className="list-row">
            <span>{t('GPU lease', 'Reserva GPU')}</span>
            <Badge state={r.data?.state ?? 'unknown'} />
          </div>
          <div className="list-row">
            <span>{t('Lane', 'Canal')}</span>
            <b>{r.data?.lane ?? '—'}</b>
          </div>
          <div className="list-row">
            <span>{t('Expires', 'Vencimiento')}</span>
            <Stamp value={r.data?.expires} />
          </div>
        </Panel>
        <Panel title={t('Hardware telemetry', 'Telemetría de hardware')}>
          {r.data?.telemetry ? (
            <>
              <p>
                {t('Last sample', 'Última muestra')} <Stamp value={r.data.telemetry.at} />
              </p>
              <div className="list-row">
                <span>CPU</span>
                <b>{r.data.telemetry.cpuPercent}%</b>
              </div>
              <div className="list-row">
                <span>{t('Free RAM', 'RAM libre')}</span>
                <b>{r.data.telemetry.ramFreeMiB} MiB</b>
              </div>
              {r.data.telemetry.gpus.map((g) => (
                <div key={g.id} className="list-row">
                  <span>{g.name}</span>
                  <span>
                    {g.freeMiB} MiB {t('free', 'libres')}
                  </span>
                  <b>{g.temperature} °C</b>
                </div>
              ))}
            </>
          ) : (
            <Empty>
              {t(
                'No hardware telemetry has been reported.',
                'No se recibió telemetría de hardware.',
              )}
            </Empty>
          )}
        </Panel>
      </Boundary>
    </>
  );
}
