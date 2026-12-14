import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import type { Endpoint, EndpointFields, Mock, Request } from '../src/api';
import { buildProbePath } from '../src/endpointSettings';
import { EndpointEditor } from '../src/EndpointEditor';
import { Probe } from '../src/Probe';

const mock: Mock = {
  id: '12345678-1234-1234-1234-123456789abc',
  name: 'Orders', description: null, default_response_headers: {}, default_delay_ms: 0,
  public_url: 'http://gateway/mock', desired_status: 'running', runtime_status: 'running',
  config_version: 1, last_error: null,
};
const endpoint: Endpoint = {
  id: 'endpoint-id', method: 'GET', path: '/orders/:id', path_type: 'parameterized',
  name: null, description: null, status_code: 200, delay_ms: 0, response_headers: {},
  response_body: { state: 'ready' }, enabled: true, response_variants: [],
};

describe('conditional endpoint editor', () => {
  it('keeps input after a 409 and sends the route and rules together', async () => {
    const onSave = vi.fn(async (_fields: EndpointFields) => {
      if (onSave.mock.calls.length === 1) throw new ApiError(409, 'Маршрут уже существует.');
    });
    render(<EndpointEditor endpoint={endpoint} onClose={vi.fn()} onSave={onSave} />);
    const user = userEvent.setup();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByLabelText('Тип пути')).toHaveProperty('value', 'parameterized');
    await user.click(dialog.getByRole('button', { name: '＋ Ответ' }));
    const rule = within(dialog.getByRole('region', { name: 'Ответ 1' }));
    await user.selectOptions(rule.getByLabelText('Источник'), 'path');
    await user.selectOptions(rule.getByLabelText('Имя'), 'id');
    await user.type(rule.getByLabelText('Значение'), '42');
    await user.clear(rule.getByLabelText('Код ответа'));
    await user.type(rule.getByLabelText('Код ответа'), '503');
    await user.click(dialog.getByRole('button', { name: 'Сохранить' }));
    expect(await dialog.findByRole('alert')).toHaveProperty('textContent', 'Маршрут уже существует.');
    expect(rule.getByLabelText('Значение')).toHaveProperty('value', '42');
    await user.click(dialog.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1][0]).toMatchObject({
      path: '/orders/:id', path_type: 'parameterized',
      response_variants: [{ conditions: [{ source: 'path', name: 'id', value: '42' }],
        status_code: 503, response_body: {} }],
    });
  });

  it('marks renamed path parameters and preserves the saved order of variants', async () => {
    const existing: Endpoint = { ...endpoint, response_variants: [
      { conditions: [{ source: 'path', name: 'id', value: '42' }], status_code: 503,
        response_headers: {}, response_body: null, delay_ms: 0 },
      { conditions: [{ source: 'query', name: 'mode', value: 'slow' }], status_code: 202,
        response_headers: {}, response_body: {}, delay_ms: 0 },
    ] };
    const onSave = vi.fn(async (_fields: EndpointFields) => {});
    render(<EndpointEditor endpoint={existing} onClose={vi.fn()} onSave={onSave} />);
    const user = userEvent.setup();
    const dialog = within(screen.getByRole('dialog'));
    await user.clear(dialog.getByLabelText('Путь'));
    await user.type(dialog.getByLabelText('Путь'), '/orders/:order_id');
    expect(dialog.getByText(/Параметра id больше нет/)).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Сохранить' }));
    expect(onSave).not.toHaveBeenCalled();
    await user.selectOptions(within(dialog.getByRole('region', { name: 'Ответ 1' })).getByLabelText('Имя'), 'order_id');
    await user.click(dialog.getByRole('button', { name: 'Опустить ответ 1' }));
    await user.click(dialog.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].response_variants.map(variant => variant.status_code)).toEqual([202, 503]);
    expect(onSave.mock.calls[0][0].response_variants[1].conditions[0].name).toBe('order_id');
    expect(onSave.mock.calls[0][0].response_variants[1].response_body).toBeNull();
  });
});

describe('probe route and headers', () => {
  it('sends encoded path parameters, query and user headers', async () => {
    const call = vi.fn(async () => ({ status: 503, elapsedMs: 15, headers: {}, body: '{}' }));
    render(<Probe mock={mock} target={{ method: 'GET', path: '/orders/:id',
      pathType: 'parameterized' }} call={call as Request} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Параметр пути id'), '42?special');
    await user.type(screen.getByLabelText('Параметры запроса'), 'simulate=outage');
    await user.click(screen.getByRole('button', { name: '＋ Заголовок' }));
    await user.type(screen.getByLabelText('Имя 1'), 'X-Test-Mode');
    await user.type(screen.getByLabelText('Значение 1'), 'enabled');
    await user.click(screen.getByRole('button', { name: 'Отправить' }));
    await waitFor(() => expect(call).toHaveBeenCalledOnce());
    expect(call.mock.calls[0][1]).toMatchObject({ body: {
      path: '/orders/42%3Fspecial?simulate=outage', headers: { 'X-Test-Mode': 'enabled' },
    } });
    expect(await screen.findByText('HTTP 503')).toBeTruthy();
  });

  it('keeps literal colon segments on exact routes', () => {
    expect(buildProbePath('/orders/:literal', {}, 'tag=a&tag=b', 'exact'))
      .toBe('/orders/:literal?tag=a&tag=b');
  });
});
