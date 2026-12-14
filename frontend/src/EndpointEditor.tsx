import { useState } from 'react';
import { ApiError, methods } from './api';
import type { Endpoint, EndpointFields, Method, PathType } from './api';
import { pathParameters, parseResponseHeaders, serializeVariants, variantDraft } from './endpointSettings';
import type { VariantDraft } from './endpointSettings';
import { Editor } from './ui';

export function EndpointEditor({ endpoint, onClose, onSave }: {
  endpoint: Endpoint | null;
  onClose: () => void;
  onSave: (fields: EndpointFields) => Promise<void>;
}) {
  const [path, setPath] = useState(endpoint?.path ?? '');
  const [pathType, setPathType] = useState<PathType>(endpoint?.path_type ?? 'exact');
  const [variants, setVariants] = useState<VariantDraft[]>(
    () => (endpoint?.response_variants ?? []).map(variantDraft),
  );
  let parameters: string[] = [];
  try { parameters = pathParameters(path, pathType); } catch { /* Display validation on save. */ }

  function updateVariant(id: string, changes: Partial<VariantDraft>) {
    setVariants(previous => previous.map(variant => variant.id === id ? { ...variant, ...changes } : variant));
  }

  async function save(form: FormData) {
    const names = pathParameters(path.trim(), pathType);
    const status = Number(form.get('status_code'));
    const delay = Number(form.get('delay_ms'));
    if (!path.trim()) throw new ApiError(400, 'Укажите путь эндпоинта.');
    if (!Number.isInteger(status) || status < 100 || status > 599
        || !Number.isInteger(delay) || delay < 0 || delay > 60_000) {
      throw new ApiError(400, 'Проверьте код ответа и задержку.');
    }
    await onSave({
      name: String(form.get('name') ?? '').trim() || null,
      description: String(form.get('description') ?? '').trim() || null,
      method: String(form.get('method')) as Method,
      path: path.trim(),
      path_type: pathType,
      status_code: status,
      delay_ms: delay,
      enabled: form.has('enabled'),
      response_headers: parseResponseHeaders(String(form.get('response_headers'))),
      response_body: JSON.parse(String(form.get('response_body'))),
      response_variants: serializeVariants(variants, names),
    });
  }

  return <Editor className="endpoint-editor-dialog" title={endpoint ? 'Изменить эндпоинт' : 'Новый эндпоинт'} onClose={onClose} onSave={save}>
    <label>Название<input name="name" maxLength={120} defaultValue={endpoint?.name ?? ''} placeholder="Например, Список пользователей" /></label>
    <label>Описание<textarea name="description" maxLength={500} rows={2} defaultValue={endpoint?.description ?? ''} placeholder="Что возвращает этот маршрут" /></label>
    <div className="fields-row">
      <label>Метод<select name="method" defaultValue={endpoint?.method ?? 'GET'}>
        {methods.map(method => <option key={method}>{method}</option>)}
      </select></label>
      <label>Тип пути<select value={pathType} onChange={event => setPathType(event.target.value as PathType)}>
        <option value="exact">Точный путь</option>
        <option value="parameterized">Путь с параметрами</option>
      </select></label>
    </div>
    <label>Путь<input name="path" className="mono" value={path} onChange={event => setPath(event.target.value)}
      placeholder={pathType === 'exact' ? '/users' : '/orders/:id'} required maxLength={2048} /></label>
    {pathType === 'parameterized' && <p className="auth-hint">Параметр занимает целый сегмент, например /orders/:id. Имена параметров уникальны.</p>}

    <section className="endpoint-default-response">
      <h3>Ответ по умолчанию</h3>
      <div className="fields-row equal">
        <label>Код ответа<input name="status_code" type="number" min={100} max={599} defaultValue={endpoint?.status_code ?? 200} required /></label>
        <label>Задержка (мс)<input name="delay_ms" type="number" min={0} max={60000} defaultValue={endpoint?.delay_ms ?? 0} required /></label>
      </div>
      <label>Тело ответа (JSON)<textarea name="response_body" className="mono" rows={5}
        defaultValue={endpoint ? JSON.stringify(endpoint.response_body, null, 2) : '{\n  "ok": true\n}'} required /></label>
      <label>Заголовки ответа (JSON)<textarea name="response_headers" className="mono" rows={3}
        defaultValue={JSON.stringify(endpoint?.response_headers ?? {}, null, 2)} required /></label>
    </section>

    <section className="variants-editor" aria-label="Условные ответы">
      <div className="panel-heading">
        <h3>Условные ответы</h3>
        <button type="button" disabled={variants.length >= 10}
          onClick={() => setVariants(previous => [...previous, variantDraft()])}>＋ Ответ</button>
      </div>
      {variants.map((variant, index) => <section className="variant-editor" key={variant.id} aria-label={`Ответ ${index + 1}`}>
        <div className="panel-heading">
          <h4>Ответ {index + 1}</h4>
          <div className="actions">
            <button type="button" aria-label={`Поднять ответ ${index + 1}`} disabled={index === 0}
              onClick={() => setVariants(previous => {
                const next = [...previous];
                [next[index - 1], next[index]] = [next[index], next[index - 1]];
                return next;
              })}>↑</button>
            <button type="button" aria-label={`Опустить ответ ${index + 1}`} disabled={index === variants.length - 1}
              onClick={() => setVariants(previous => {
                const next = [...previous];
                [next[index], next[index + 1]] = [next[index + 1], next[index]];
                return next;
              })}>↓</button>
            <button type="button" className="danger" aria-label={`Удалить ответ ${index + 1}`}
              onClick={() => setVariants(previous => previous.filter(item => item.id !== variant.id))}>Удалить</button>
          </div>
        </div>
        <div className="variant-conditions">
          {variant.conditions.map((condition, conditionIndex) => {
            const invalidPath = condition.source === 'path' && !parameters.includes(condition.name);
            return <div className="condition-row" key={condition.id}>
              <label>Источник<select value={condition.source} onChange={event => updateVariant(variant.id, {
                conditions: variant.conditions.map(item => item.id === condition.id
                  ? { ...item, source: event.target.value as typeof item.source, name: '' } : item),
              })}>
                <option value="path">Параметр пути</option>
                <option value="query">Параметр запроса</option>
                <option value="header">HTTP-заголовок</option>
              </select></label>
              <label>Имя{condition.source === 'path' ? <select value={condition.name}
                aria-invalid={invalidPath} onChange={event => updateVariant(variant.id, {
                  conditions: variant.conditions.map(item => item.id === condition.id
                    ? { ...item, name: event.target.value } : item),
                })}>
                <option value="">Выберите параметр</option>
                {invalidPath && <option value={condition.name}>{condition.name} (нет в пути)</option>}
                {parameters.map(name => <option key={name} value={name}>{name}</option>)}
              </select> : <input value={condition.name} maxLength={256} required
                placeholder={condition.source === 'header' ? 'X-Test-Mode' : 'simulate'}
                onChange={event => updateVariant(variant.id, {
                  conditions: variant.conditions.map(item => item.id === condition.id
                    ? { ...item, name: event.target.value } : item),
                })} />}</label>
              <label>Значение<input value={condition.value} maxLength={2048}
                onChange={event => updateVariant(variant.id, {
                  conditions: variant.conditions.map(item => item.id === condition.id
                    ? { ...item, value: event.target.value } : item),
                })} /></label>
              <button type="button" className="danger" aria-label={`Удалить условие ${conditionIndex + 1} ответа ${index + 1}`}
                disabled={variant.conditions.length === 1}
                onClick={() => updateVariant(variant.id, {
                  conditions: variant.conditions.filter(item => item.id !== condition.id),
                })}>×</button>
              {invalidPath && <small className="field-error">Параметра {condition.name} больше нет в пути.</small>}
            </div>;
          })}
          <button type="button" disabled={variant.conditions.length >= 10} onClick={() => updateVariant(variant.id, {
            conditions: [...variant.conditions, { id: crypto.randomUUID(), source: 'query', name: '', value: '' }],
          })}>＋ Условие</button>
        </div>
        <div className="fields-row equal">
          <label>Код ответа<input type="number" min={200} max={599} required value={variant.status_code}
            onChange={event => updateVariant(variant.id, { status_code: Number(event.target.value) })} /></label>
          <label>Задержка (мс)<input type="number" min={0} max={60000} required value={variant.delay_ms}
            onChange={event => updateVariant(variant.id, { delay_ms: Number(event.target.value) })} /></label>
        </div>
        <label>Тело ответа (JSON)<textarea className="mono" rows={4} required value={variant.response_body}
          onChange={event => updateVariant(variant.id, { response_body: event.target.value })} /></label>
        <label>Заголовки ответа (JSON)<textarea className="mono" rows={3} required value={variant.response_headers}
          onChange={event => updateVariant(variant.id, { response_headers: event.target.value })} /></label>
      </section>)}
      {!variants.length && <p className="muted">Если условия не заданы, вернётся ответ по умолчанию.</p>}
    </section>
    <label className="check"><input name="enabled" type="checkbox" defaultChecked={endpoint?.enabled ?? true} /> Эндпоинт включен</label>
  </Editor>;
}
