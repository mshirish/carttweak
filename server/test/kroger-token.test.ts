import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { krogerToken, resetTokenCache, setTokenRetryDelays } from '../src/kroger.ts';

const ok = () => new Response(JSON.stringify({ access_token: 'tok-1', expires_in: 1800 }), { status: 200 });
const denied = () => new Response('<HTML>Access Denied</HTML>', { status: 403 });

function scripted(responses: (() => Response)[]) {
  let calls = 0;
  const fetch = (async () => responses[Math.min(calls++, responses.length - 1)]!()) as any;
  return { fetch, calls: () => calls };
}

describe('krogerToken', () => {
  beforeEach(() => {
    resetTokenCache();
    setTokenRetryDelays([0, 0, 0]);
  });
  afterEach(() => setTokenRetryDelays([2_000, 5_000, 10_000]));

  it('retries an edge 403 and succeeds', async () => {
    const f = scripted([denied, denied, ok]);
    await expect(krogerToken({ clientId: 'a', clientSecret: 'b', fetch: f.fetch })).resolves.toBe('tok-1');
    expect(f.calls()).toBe(3);
  });

  it('gives up after the retries', async () => {
    const f = scripted([denied]);
    await expect(krogerToken({ clientId: 'a', clientSecret: 'b', fetch: f.fetch })).rejects.toThrow('HTTP 403');
    expect(f.calls()).toBe(4);
  });

  it('does not retry bad credentials (401)', async () => {
    const f = scripted([() => new Response('{}', { status: 401 })]);
    await expect(krogerToken({ clientId: 'a', clientSecret: 'b', fetch: f.fetch })).rejects.toThrow('HTTP 401');
    expect(f.calls()).toBe(1);
  });

  it('parallel callers share one token request', async () => {
    const f = scripted([ok]);
    const cfg = { clientId: 'a', clientSecret: 'b', fetch: f.fetch };
    const toks = await Promise.all([krogerToken(cfg), krogerToken(cfg), krogerToken(cfg)]);
    expect(toks).toEqual(['tok-1', 'tok-1', 'tok-1']);
    expect(f.calls()).toBe(1);
  });
});
