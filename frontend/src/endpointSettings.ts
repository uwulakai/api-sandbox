import { ApiError } from './api';
import type { PathType, RequestCondition, ResponseVariant } from './api';
import { defaultHeaderErrors } from './mockSettings';

const parameterName = /^[A-Za-z_][A-Za-z0-9_]*$/;
const headerName = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

export function pathParameters(path: string, type: PathType): string[] {
  if (type === 'exact') return [];
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const segments = normalized.replace(/\/+$/, '').slice(1).split('/');
  if (!segments.every(Boolean) || /[?#]/.test(normalized)) {
    throw new ApiError(400, 'Путь должен состоять из непустых сегментов без query и фрагмента.');
  }
  const names = segments.filter(segment => segment.startsWith(':')).map(segment => segment.slice(1));
  if (!names.length || names.some(name => !parameterName.test(name)) || new Set(names).size !== names.length) {
    throw new ApiError(400, 'Добавьте уникальный параметр вида :id в отдельном сегменте пути.');
  }
  return names;
}

export function parseResponseHeaders(raw: string): Record<string, string> {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
      || Object.values(parsed).some(value => typeof value !== 'string')) {
    throw new ApiError(400, 'Заголовки должны быть JSON-объектом со строковыми значениями.');
  }
  const headers = parsed as Record<string, string>;
  const errors = defaultHeaderErrors(Object.entries(headers).map(([name, value]) => ({ name, value })));
  if (errors.some(error => error.name || error.value)) {
    throw new ApiError(400, 'Проверьте имена и значения заголовков ответа.');
  }
  return headers;
}

export interface VariantDraft {
  id: string;
  conditions: (RequestCondition & { id: string })[];
  status_code: number;
  response_headers: string;
  response_body: string;
  delay_ms: number;
}

export function variantDraft(variant?: ResponseVariant): VariantDraft {
  return {
    id: crypto.randomUUID(),
    conditions: variant?.conditions.map(condition => ({ ...condition, id: crypto.randomUUID() }))
      ?? [{ id: crypto.randomUUID(), source: 'query', name: '', value: '' }],
    status_code: variant?.status_code ?? 200,
    response_headers: JSON.stringify(variant?.response_headers ?? {}, null, 2),
    response_body: JSON.stringify(variant ? variant.response_body : {}, null, 2),
    delay_ms: variant?.delay_ms ?? 0,
  };
}

export function serializeVariants(drafts: VariantDraft[], parameters: string[]): ResponseVariant[] {
  return drafts.map((draft, index) => {
    if (draft.conditions.length < 1 || draft.conditions.length > 10) {
      throw new ApiError(400, `Ответ ${index + 1}: укажите от 1 до 10 условий.`);
    }
    for (const condition of draft.conditions) {
      if (!condition.name || condition.name.length > 256 || condition.value.length > 2048
          || (condition.source === 'path' && !parameters.includes(condition.name))
          || (condition.source === 'header' && !headerName.test(condition.name))) {
        throw new ApiError(400, `Ответ ${index + 1}: проверьте имя и значение условия.`);
      }
    }
    if (!Number.isInteger(draft.status_code) || draft.status_code < 200 || draft.status_code > 599
        || !Number.isInteger(draft.delay_ms) || draft.delay_ms < 0 || draft.delay_ms > 60_000) {
      throw new ApiError(400, `Ответ ${index + 1}: проверьте код и задержку.`);
    }
    return {
      conditions: draft.conditions.map(({ source, name, value }) => ({ source, name, value })),
      status_code: draft.status_code,
      delay_ms: draft.delay_ms,
      response_headers: parseResponseHeaders(draft.response_headers),
      response_body: JSON.parse(draft.response_body),
    };
  });
}

export function buildProbePath(template: string, values: Record<string, string>, query: string,
  pathType: PathType): string {
  const [pathname, existingQuery = ''] = template.split('?');
  const path = pathType === 'exact' ? pathname : pathname.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_, name: string) => {
    const value = values[name];
    if (!value || value.includes('/')) throw new ApiError(400, `Укажите значение параметра ${name} без слеша.`);
    return encodeURIComponent(value);
  });
  const params = new URLSearchParams(existingQuery);
  new URLSearchParams(query.trim().replace(/^\?/, '')).forEach((value, name) => params.append(name, value));
  const encodedQuery = params.toString();
  return encodedQuery ? `${path}?${encodedQuery}` : path;
}
