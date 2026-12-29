// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionRenewal } from './session';

const MINUTE = 60_000;
const request = vi.fn(async () => ({ ok: true }));
let hidden = false;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', request);
  request.mockClear();
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('renews the session every ten minutes while the page is visible', () => {
  const { unmount } = renderHook(() => useSessionRenewal('ann'));
  expect(request).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(9 * MINUTE);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(request).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(MINUTE);
  expect(request).toHaveBeenCalledTimes(2);

  hidden = true;
  vi.advanceTimersByTime(20 * MINUTE);
  expect(request).toHaveBeenCalledTimes(2);
  hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  expect(request).toHaveBeenCalledTimes(3);

  unmount();
  vi.advanceTimersByTime(20 * MINUTE);
  expect(request).toHaveBeenCalledTimes(3);
});

it('does nothing for a visitor', () => {
  renderHook(() => useSessionRenewal(undefined));
  expect(request).not.toHaveBeenCalled();
});
