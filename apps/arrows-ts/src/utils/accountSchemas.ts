/** The schemas that the user keeps in the account. The server knows the user from the session. */

export interface AccountSchema {
  id: string;
  name: string;
  updated: string;
}

export interface AccountSchemas {
  schemas: AccountSchema[];
  limit: number;
  // Whether the plan allows to save. The schemas can be opened and deleted anyway.
  allowed: boolean;
  reason?: string | null;
}

const TIMEOUT = 20_000;

/** `status` is 0 when the server did not answer: it may have done what was asked. */
export class AccountError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const post = async <T>(path: string, body: object = {}): Promise<T> => {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const response = await fetch(`${import.meta.env.VITE_SCHEMAS_ENDPOINT}${path}/`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    if (response.ok && data) return data;
    const { status } = response;
    throw new AccountError(
      status === 401 ? 'Your session has expired: log in again.'
        : status === 413 ? 'The schema is too large to be saved in your account.'
        : typeof data?.detail === 'string' ? data.detail
        : 'The server could not complete the request.',
      response.ok ? 0 : status
    );
  } catch (reason) {
    if (reason instanceof AccountError) throw reason;
    throw new AccountError('The server cannot be reached.', 0);
  } finally {
    window.clearTimeout(timer);
  }
};

export const accountSchemas = {
  list: () => post<AccountSchemas>('list'),
  load: (id: string) => post<{ name: string; graph: any; revision: number }>('load', { id }),
  create: (name: string, graph: object) => post<{ id: string; revision: number }>('create', { name: name.slice(0, 300), graph }),
  save: (id: string, name: string, graph: object, revision: number) =>
    post<{ revision: number }>('save', { id, name: name.slice(0, 300), graph, revision }),
  remove: (ids: string[]) => post<{ removed: number }>('delete', { ids }),
};
