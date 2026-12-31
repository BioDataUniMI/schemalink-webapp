import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSaver } from './accountSaver';
import { AccountError } from './accountSchemas';

const snap = (name: string) => ({ name, graph: { nodes: [name] } });

describe('saving in the account', () => {
  const save = vi.fn();
  const load = vi.fn();
  const states: string[] = [];
  let saver: ReturnType<typeof createSaver>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    states.length = 0;
    save.mockImplementation(async (_id, _name, _graph, revision) => ({ revision: revision + 1 }));
    saver = createSaver({ save, load }, (id, status) => states.push(`${id} ${status}`));
    saver.opened('a', 1, snap('0'));
  });
  afterEach(() => { vi.useRealTimers(); });
  const names = () => save.mock.calls.map(([, name, , revision]) => `${name}@${revision}`);

  it('saves only the last of several close changes, and nothing if it is as before', async () => {
    saver.changed('a', snap('1'));
    saver.changed('a', snap('2'));
    await vi.runAllTimersAsync();
    expect(names()).toEqual(['2@1']);
    expect(states.at(-1)).toBe('a READY');
    saver.changed('a', snap('2'));
    expect(await saver.flush()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('saves again what changes during a save, with the new revision', async () => {
    let finish: (value: object) => void = () => undefined;
    save.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    saver.changed('a', snap('1'));
    const saved = saver.flush();
    saver.changed('a', snap('2'));
    finish({ revision: 2 });
    expect(await saved).toBe(true);
    expect(names()).toEqual(['1@1', '2@2']);
    expect(saver.hasPending()).toBe(false);
  });

  it('tries again when the server is unreachable', async () => {
    save.mockRejectedValueOnce(new AccountError('x', 0));
    saver.changed('a', snap('1'));
    expect(await saver.flush()).toBe(false);
    expect(saver.unsaved('a')).toEqual(snap('1'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(saver.hasPending()).toBe(false);
  });

  it('recognizes its own save when the answer was lost', async () => {
    save.mockRejectedValueOnce(new AccountError('x', 0)).mockRejectedValueOnce(new AccountError('conflict', 409));
    load.mockResolvedValue({ ...snap('1'), revision: 2 });
    saver.changed('a', snap('1'));
    await saver.flush();
    saver.changed('a', snap('2'));
    expect(await saver.flush()).toBe(true);
    expect(names()).toEqual(['1@1', '2@1', '2@2']);
  });

  it('never overwrites the changes of another page', async () => {
    save.mockRejectedValue(new AccountError('conflict', 409));
    saver.changed('a', snap('1'));
    await saver.flush();
    saver.changed('a', snap('2'));
    await vi.runAllTimersAsync();
    expect(save).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toBe('a FAILED');
    expect(saver.unsaved('a')).toEqual(snap('2'));
    saver.opened('a', 5, snap('9'));
    expect(saver.hasPending()).toBe(false);
  });

  it('waits for a login and then saves', async () => {
    save.mockRejectedValueOnce(new AccountError('x', 401));
    saver.changed('a', snap('1'));
    await saver.flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(await saver.flush()).toBe(true);
  });

  it('does not stop at a schema that fails', async () => {
    saver.opened('b', 1, snap('0'));
    save.mockImplementation(async (id, _n, _g, revision) => {
      if (id === 'a') throw new AccountError('x', 403);
      return { revision: revision + 1 };
    });
    saver.changed('a', snap('1'));
    saver.changed('b', snap('1'));
    expect(await saver.flush()).toBe(false);
    expect(states).toContain('b READY');
    saver.forget('a');
    expect(saver.hasPending()).toBe(false);
  });
});
