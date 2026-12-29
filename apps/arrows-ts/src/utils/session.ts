import { useEffect } from 'react';

// The session of the server lasts 30 minutes
const EVERY = 10 * 60_000;

/** Whether the server still knows who the user is. It extends the session. */
export const renewSession = async (): Promise<boolean> => {
  try {
    const response = await fetch(import.meta.env.VITE_RENEW_SESSION_ENDPOINT, { method: 'POST', credentials: 'include' });
    return response.ok;
  } catch {
    return false;
  }
};

/** Keep the user signed in while the page is in use. */
export const useSessionRenewal = (username?: string) => {
  useEffect(() => {
    if (!username) return;
    let last = 0;
    const renew = () => {
      // The visibility changes often: once per period is enough
      if (document.hidden || Date.now() - last < EVERY) return;
      last = Date.now();
      renewSession();
    };
    renew();
    // More often than the period, or a page shown again at the wrong time would wait for two of them
    const timer = window.setInterval(renew, EVERY / 10);
    document.addEventListener('visibilitychange', renew);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', renew);
    };
  }, [username]);
};
