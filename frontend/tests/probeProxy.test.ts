// @vitest-environment node
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';

const servers: Server[] = [];

async function listen(handler: Parameters<typeof createServer>[0]): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not open a port');
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>((resolve, reject) =>
    server.close(error => error ? reject(error) : resolve()))));
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('probe proxy', () => {
  it('forwards configured headers and keeps the account bearer out of the mock', async () => {
    const id = '12345678-1234-1234-1234-123456789abc';
    const api = await listen((request, response) => {
      expect(request.url).toBe(`/api/v1/mocks/${id}`);
      expect(request.headers.authorization).toBe('Bearer account-secret');
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end('{}');
    });
    const gateway = await listen((request, response) => {
      expect(request.url).toBe(`/${id}/orders/42?simulate=outage`);
      expect(request.headers['x-test-mode']).toBe('enabled');
      expect(request.headers.authorization).toBeUndefined();
      response.writeHead(503, { 'Content-Type': 'application/json' });
      response.end('{"state":"unavailable"}');
    });
    vi.stubEnv('API_UPSTREAM', api);
    vi.stubEnv('MOCK_GATEWAY_UPSTREAM', gateway);
    const { handleRoutes } = await import('../server/routes.mjs');
    const frontend = await listen((request, response) => { handleRoutes(request, response); });
    const probe = (headers: Record<string, string>) => fetch(`${frontend}/probe`, {
      method: 'POST',
      headers: { Authorization: 'Bearer account-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, method: 'GET', path: '/orders/42?simulate=outage', headers }),
    });
    const result = await probe({ 'X-Test-Mode': 'enabled' });
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ status: 503, body: '{"state":"unavailable"}' });
    const rejected = await probe({ Authorization: 'user-supplied-secret' });
    expect(rejected.status).toBe(400);
  });
});
