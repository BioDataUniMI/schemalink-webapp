// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetSchema, useSchemaMemory } from './schemaMemory';
import { fingerprint } from './fingerprint';

const decision = { problem: fingerprint('p'), issue: 'missing_parent', subject: 'Truck', message: 'Every Truck is a Vehicle.', outcome: 'ignored' as const };
const results = { version: 1, verdicts: { ab: null }, compared: [], concerns: [] };
const ann = { username: 'ann' };
let status = 200;
let owner = 'ann';
let remote: Record<string, any>;
let calls: [string, any][];

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  [status, owner, remote, calls] = [200, 'ann', { results: null, decisions: [] }, []];
  vi.stubGlobal('fetch', async (url: string, { body }: RequestInit) => {
    const path = url.split('/').slice(-2)[0];
    calls.push([path, JSON.parse(String(body))]);
    return { ok: status === 200, status, json: async () => (path === 'load' ? { username: owner, ...remote } : {}) };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const open = async (user: typeof ann | null = ann, id = 's1') => {
  const hook = renderHook(({ user, id }) => useSchemaMemory(user, id, 'Fleet'), { initialProps: { user, id } });
  await settle();
  return hook;
};
const sent = (path: string) => calls.filter(([name]) => name === path).map(([, body]) => body);

describe('Memory of a schema', () => {
  it('saves the results once the monitor has finished, for the schema that they are about', async () => {
    const { result, rerender } = await open();
    act(() => result.current.saveResults({ ...results, compared: ['1'] }));
    act(() => result.current.saveResults(results));
    expect(result.current.results).toEqual(results);
    rerender({ user: ann, id: 's2' });
    expect(result.current.ready).toBe(false);
    expect(result.current.results).toBe(null);
    await settle(1000);
    expect(result.current.results).toBe(null);
    expect(sent('save')).toEqual([{ schema_id: 's1', name: 'Fleet', results }]);
  });

  it('remembers a decision and can undo it', async () => {
    const { result } = await open();
    await act(() => result.current.decide(decision));
    expect(sent('decide')).toEqual([{ schema_id: 's1', ...decision }]);
    expect([...result.current.settled]).toEqual([decision.problem]);
    await act(() => result.current.undo(decision.problem));
    expect(sent('undo')).toEqual([{ schema_id: 's1', problem: decision.problem }]);
    expect(result.current.decisions).toEqual([]);
  });

  it('works in the browser without a session, and saves everything after the login', async () => {
    status = 401;
    const { result, rerender } = await open();
    expect(result.current.error).toContain('log in again');
    await act(() => result.current.decide(decision));
    expect([...result.current.settled]).toEqual([decision.problem]);
    expect(calls.map(([path]) => path)).toEqual(['load']);

    status = 200;
    remote.decisions = [{ ...decision, problem: fingerprint('other'), date: '2026-01-01' }];
    rerender({ user: { ...ann }, id: 's1' });
    await settle();
    expect(result.current.error).toBe('');
    expect(sent('decide')).toMatchObject([decision]);
    expect(result.current.decisions.map(({ unsaved }) => !!unsaved)).toEqual([false, false]);
  });

  it('does not use the session of another account', async () => {
    owner = 'bob';
    remote.decisions = [{ ...decision, date: '2026-01-01' }];
    const { result } = await open();
    expect(result.current.decisions).toEqual([]);
    await act(() => result.current.decide(decision));
    expect(sent('decide')).toEqual([]);
  });

  it('keeps nothing for a visitor', async () => {
    const { result } = await open(null);
    act(() => result.current.saveResults(results));
    await act(() => result.current.decide(decision));
    await settle(1000);
    expect([calls, localStorage.length]).toEqual([[], 0]);
  });

  it('forgets a schema that the user deletes', async () => {
    await open();
    expect(localStorage.length).toBe(1);
    await forgetSchema('ann', 's1');
    expect(sent('delete')).toEqual([{ schema_id: 's1' }]);
    expect(localStorage.length).toBe(0);
  });
});
