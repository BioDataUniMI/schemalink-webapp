import { isLate, recordWait, usualWait, waitProgress } from './waitingTime';

describe('Waiting for the AI', () => {
  beforeEach(() => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) });
  });

  it('learns the usual time of each kind of request from the last ones', () => {
    expect(usualWait('Generate')).toBeUndefined();
    [100, 4, 30, 5, 6, 5].forEach((seconds) => recordWait('Generate', seconds));
    expect(usualWait('Generate')).toBe(5);
    expect(usualWait('review')).toBeUndefined();
    localStorage.setItem('schemalink_ai_times', 'broken');
    expect(usualWait('Generate')).toBeUndefined();
  });

  it('always moves on, but never looks finished', () => {
    const bar = [0, 2, 5, 10, 60, 600].map((seconds) => waitProgress(seconds, 5));
    expect(bar[0]).toBe(0);
    expect(bar).toEqual([...bar].sort((a, b) => a - b));
    expect(Math.max(...bar)).toBeLessThan(1);
    expect([isLate(9, 2), isLate(11, 2), isLate(30, 20), isLate(41, 20)]).toEqual([false, true, false, true]);
  });
});
