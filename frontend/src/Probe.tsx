import { useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, methods } from './api';
import type { Method, Mock, ProbeResult, Request } from './api';
import { ErrorNotice } from './ui';
import { buildProbePath, pathParameters } from './endpointSettings';
import type { PathType } from './api';

export type ProbeTarget = { method: Method; path: string; pathType?: PathType };

function formatBody(body: string) {
  if (!body) return 'Тело ответа пустое';
  try { return JSON.stringify(JSON.parse(body), null, 2); }
  catch { return body; }
}

export function Probe({ mock, target, call }: { mock: Mock; target: ProbeTarget; call: Request }) {
  const [method, setMethod] = useState(target.method);
  const [path, setPath] = useState(target.path);
  const [parameters, setParameters] = useState<Record<string, string>>({});
  const [query, setQuery] = useState('');
  const [headers, setHeaders] = useState<{ id: string; name: string; value: string }[]>([]);
  const [result, setResult] = useState<ProbeResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canSendBody = method !== 'GET' && method !== 'HEAD';
  const ready = mock.runtime_status === 'running' && mock.desired_status === 'running';
  let parameterNames: string[] = [];
  try { parameterNames = pathParameters(path, target.pathType ?? 'exact'); } catch { /* Shown when sending. */ }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setResult(null);
    setError('');
    try {
      const json = String(fields.get('body') ?? '').trim();
      const requestPath = buildProbePath(path.trim(), parameters, query, target.pathType ?? 'exact');
      const requestHeaders: Record<string, string> = {};
      for (const header of headers) {
        if (!header.name.trim()) throw new Error('Укажите имя заголовка.');
        if (Object.keys(requestHeaders).some(name => name.toLowerCase() === header.name.toLowerCase())) {
          throw new Error('Имена заголовков не должны повторяться.');
        }
        requestHeaders[header.name] = header.value;
      }
      const data = await call<ProbeResult>('/probe', {
        method: 'POST',
        body: { id: mock.id, method, path: requestPath, headers: requestHeaders,
          ...(json && { body: JSON.parse(json) }) },
      });
      setResult(data);
    } catch (error) {
      setError(error instanceof Error && !(error instanceof SyntaxError) ? error.message : errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel probe-panel">
    <div className="panel-heading">
      <div><h2>Проверка запроса</h2><p>Проверьте ответ с учетом общих заголовков и задержки мока.</p></div>
    </div>
    {!ready && <p className="runtime-notice" role="status">{mock.desired_status === 'stopped'
      ? 'Запустите мок перед проверкой.' : mock.runtime_status === 'error'
        ? 'Мок не запущен из-за ошибки. Проверьте его состояние.' : 'Применяем конфигурацию. Проверка станет доступна, когда мок будет работать.'}</p>}
    <form onSubmit={send}>
      <div className="request-row">
        <label>Метод<select value={method} onChange={event => setMethod(event.target.value as Method)} disabled={busy}>
          {methods.map(item => <option key={item}>{item}</option>)}
        </select></label>
        <label>Путь<input value={path} onChange={event => setPath(event.target.value)} required
          className="mono" maxLength={4096} placeholder="/users" disabled={busy} /></label>
        <button className="primary" disabled={busy || !ready}>{busy ? 'Ждем ответ…' : 'Отправить'}</button>
      </div>
      {parameterNames.map(name => <label key={name}>Параметр пути {name}
        <input value={parameters[name] ?? ''} required disabled={busy} onChange={event =>
          setParameters(previous => ({ ...previous, [name]: event.target.value }))} />
      </label>)}
      <label>Параметры запроса<input value={query} disabled={busy} className="mono"
        placeholder="simulate=outage" onChange={event => setQuery(event.target.value)} /></label>
      <section className="probe-headers" aria-label="Заголовки запроса">
        <div className="panel-heading"><h3>Заголовки запроса</h3>
          <button type="button" disabled={busy} onClick={() => setHeaders(previous =>
            [...previous, { id: crypto.randomUUID(), name: '', value: '' }])}>＋ Заголовок</button></div>
        {headers.map((header, index) => <div className="probe-header-row" key={header.id}>
          <label>Имя {index + 1}<input value={header.name} disabled={busy} required
            onChange={event => setHeaders(previous => previous.map(item => item.id === header.id
              ? { ...item, name: event.target.value } : item))} /></label>
          <label>Значение {index + 1}<input value={header.value} disabled={busy}
            onChange={event => setHeaders(previous => previous.map(item => item.id === header.id
              ? { ...item, value: event.target.value } : item))} /></label>
          <button type="button" className="danger" disabled={busy} aria-label={`Удалить заголовок ${index + 1}`}
            onClick={() => setHeaders(previous => previous.filter(item => item.id !== header.id))}>×</button>
        </div>)}
      </section>
      {canSendBody && <label>Тело запроса (JSON, необязательно)
        <textarea name="body" className="mono" rows={3} placeholder="{}" disabled={busy} />
      </label>}
    </form>
    <ErrorNotice message={error} />
    <div className="probe-output" aria-live="polite">
      {result ? <>
        <div className="result-meta">
          <span className={`result-status ${result.status >= 400 ? 'result-error' : ''}`}>HTTP {result.status}</span>
          <span>{result.elapsedMs} мс</span>
        </div>
        <pre aria-label="Тело ответа">{formatBody(result.body)}</pre>
        <details><summary>Заголовки ответа</summary>
          <pre>{Object.entries(result.headers).map(([name, value]) => `${name}: ${value}`).join('\n')}</pre>
        </details>
      </> : <p className="muted">{busy ? 'Запрос отправлен.' : 'Здесь появится ответ мока.'}</p>}
    </div>
  </section>;
}
