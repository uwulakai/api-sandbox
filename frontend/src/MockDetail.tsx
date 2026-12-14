import { useEffect, useRef, useState } from 'react';
import { endpointsPath, errorMessage } from './api';
import type { Endpoint, EndpointFields, Mock, Request } from './api';
import { Editor, ErrorNotice, Status } from './ui';
import { Probe } from './Probe';
import type { ProbeTarget } from './Probe';
import { EndpointEditor } from './EndpointEditor';

export function MockDetail({ mock, call, busy, onEdit, onDelete, onRuntime, onEndpointsChanged }: {
  mock: Mock;
  call: Request;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onRuntime: (command: 'start' | 'stop' | 'restart') => void;
  onEndpointsChanged: () => void;
}) {
  const [endpoints, setEndpoints] = useState<Endpoint[] | null>(null);
  const [editing, setEditing] = useState<Endpoint | 'new' | null>(null);
  const [target, setTarget] = useState<ProbeTarget | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [deleting, setDeleting] = useState<Endpoint | null>(null);
  const [copyNote, setCopyNote] = useState('');
  const urlInput = useRef<HTMLInputElement>(null);
  const path = endpointsPath(mock.id);
  const edited = editing && editing !== 'new' ? editing : null;

  useEffect(() => {
    const controller = new AbortController();
    call<Endpoint[]>(path, { signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) {
          setEndpoints(data);
          setError('');
        }
      })
      .catch(error => { if (!controller.signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, [call, path, refresh]);

  async function saveEndpoint(fields: EndpointFields) {
    const saved = await call<Endpoint>(edited ? `${path}/${edited.id}` : path, {
      method: edited ? 'PATCH' : 'POST',
      body: fields,
    });
    setEndpoints(previous => edited
      ? previous?.map(item => item.id === saved.id ? saved : item) ?? [saved]
      : [...(previous ?? []), saved]);
    onEndpointsChanged();
  }

  async function deleteEndpoint(endpoint: Endpoint) {
    await call<void>(`${path}/${endpoint.id}`, { method: 'DELETE' });
    setEndpoints(previous => previous?.filter(item => item.id !== endpoint.id) ?? []);
    onEndpointsChanged();
  }

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(mock.public_url);
      setCopyNote('Скопировано');
    } catch {
      urlInput.current?.focus();
      urlInput.current?.select();
      setCopyNote('URL выделен');
    }
  }

  const transitional = ['pending', 'starting', 'stopping'].includes(mock.runtime_status);
  return <>
    <header className="mock-heading">
      <div>
        <p className="eyebrow">Мои моки / Обзор</p>
        <h1>{mock.name}</h1>
        {mock.description && <p className="mock-description">{mock.description}</p>}
      </div>
      <div className="actions">
        <button disabled={busy} onClick={onEdit}>Настройки</button>
        <button className="danger" disabled={busy} onClick={onDelete}>Удалить мок</button>
      </div>
    </header>
    <section className="panel runtime-panel" aria-label="Состояние мока">
      <div className="runtime-row">
        <div className="runtime-state">
          <Status status={mock.runtime_status} />
          <span className="muted">Конфигурация v{mock.config_version}</span>
        </div>
        <div className="actions">
          <button disabled={busy || transitional} onClick={() => onRuntime(mock.desired_status === 'running' ? 'stop' : 'start')}>
            {mock.desired_status === 'running' ? 'Остановить' : 'Запустить'}
          </button>
          {mock.desired_status === 'running' && <button disabled={busy || transitional} onClick={() => onRuntime('restart')}>Перезапустить</button>}
        </div>
      </div>
      <ErrorNotice message={mock.last_error ?? ''} />
      <div className="url-field">
        <label htmlFor="mock-url">Публичный URL</label>
        <div className="url-row">
          <input id="mock-url" ref={urlInput} value={mock.public_url} readOnly className="mono" />
          <button type="button" onClick={() => void copyUrl()}>Копировать</button>
        </div>
      </div>
      <span className="copy-note" role="status">{copyNote}</span>
      <div className="mock-defaults-summary">
        <span>Общая задержка: <strong>{mock.default_delay_ms ?? 0} мс</strong></span>
        <span>Общие заголовки: <strong>{Object.keys(mock.default_response_headers ?? {}).length}</strong></span>
      </div>
    </section>
    <nav className="section-switch" aria-label="Разделы мока">
      <button aria-pressed={!target} onClick={() => setTarget(null)}>Эндпоинты <span>{endpoints?.length ?? '—'}</span></button>
      <button aria-pressed={!!target} onClick={() => setTarget(previous => previous ?? { method: 'GET', path: '/' })}>Проверка</button>
    </nav>
    {target ? <Probe key={`${target.method} ${target.pathType ?? 'exact'} ${target.path}`} mock={mock} target={target} call={call} /> :
      <section className="panel endpoints-panel">
        <div className="panel-heading">
          <div><h2>Эндпоинты</h2><p>Задайте метод, путь и ответ для каждого маршрута.</p></div>
          <button className="primary" disabled={endpoints === null} onClick={() => setEditing('new')}>＋ Эндпоинт</button>
        </div>
        <ErrorNotice message={error} />
        {error && <button onClick={() => setRefresh(value => value + 1)}>Обновить эндпоинты</button>}
        {endpoints?.length ? <div className="endpoint-list">
          {endpoints.map(endpoint => <article key={endpoint.id} className="endpoint-row">
            <div className="endpoint-info">
              {endpoint.name && <strong className="endpoint-name">{endpoint.name}</strong>}
              <div className="endpoint-route">
                <span className={`method method-${endpoint.method.toLowerCase()}`}>{endpoint.method}</span>
                <code>{endpoint.path}</code>
              </div>
              {endpoint.description && <p className="endpoint-description">{endpoint.description}</p>}
            </div>
            <div className="endpoint-meta">
              <span>HTTP {endpoint.status_code}</span>
              {!!endpoint.response_variants?.length && <span>Условных ответов: {endpoint.response_variants.length}</span>}
              {(endpoint.delay_ms > 0 || mock.default_delay_ms > 0) && <span title="Общая задержка + задержка эндпоинта, максимум 60 000 мс">{Math.min(60000, (mock.default_delay_ms ?? 0) + endpoint.delay_ms)} мс</span>}
              {!endpoint.enabled && <span>Выключен</span>}
            </div>
            <div className="actions endpoint-actions">
              <button onClick={() => setTarget({ method: endpoint.method, path: endpoint.path, pathType: endpoint.path_type ?? 'exact' })}>Проверить</button>
              <button onClick={() => setEditing(endpoint)}>Изменить</button>
              <button className="danger" onClick={() => setDeleting(endpoint)}>Удалить</button>
            </div>
          </article>)}
        </div> : <p className="endpoint-empty muted">{endpoints ? 'У этого мока пока нет эндпоинтов.' : 'Загружаем эндпоинты…'}</p>}
      </section>}
    {editing && <EndpointEditor key={edited?.id ?? 'new'} endpoint={edited}
      onClose={() => setEditing(null)} onSave={saveEndpoint} />}
    {deleting && <Editor title="Удалить эндпоинт?" submitLabel="Удалить" destructive
      onClose={() => setDeleting(null)} onSave={() => deleteEndpoint(deleting)}>
      <p>Маршрут <code>{deleting.method} {deleting.path}</code> будет удален.</p>
    </Editor>}
  </>;
}
