import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MonitorProblem } from '@neo4j-arrows/api';
import { Concern } from './schemaMeaning';

export type Verdict = Omit<MonitorProblem, 'kind' | 'id'> | null;

/** What the monitor found, by fingerprint of the content. */
export interface MonitorResults {
  version: number;
  verdicts: Record<string, Verdict>;
  compared: string[];
  concerns: Concern[];
}

/** What the user decided about a problem. */
export interface Decision {
  problem: string;
  issue: string;
  subject: string;
  message: string;
  operation?: string | null;
  outcome: 'accepted' | 'rejected' | 'ignored';
  reason?: string | null;
  date: string;
  // The server does not have it yet
  unsaved?: boolean;
}

interface Memory {
  decisions: Decision[];
  results: MonitorResults | null;
}

const TIMEOUT = 6000;
const DELAY = 1000;
export const SIGNED_OUT = 'Your session has expired: log out and log in again to save the memory of the schema in your account. ' +
  'Until then, it stays in this browser.';
const UNREACHABLE = 'The memory of the schema could not be saved in your account. For now, it stays in this browser.';

const empty = (): Memory => ({ decisions: [], results: null });

const storageKey = (username: string, schemaId: string) => `schemalink_memory_${username}_${schemaId}`;

const readLocal = (key: string): Memory => {
  try {
    const { decisions, results } = JSON.parse(localStorage.getItem(key) ?? '{}');
    return { decisions: Array.isArray(decisions) ? decisions : [], results: results ?? null };
  } catch {
    return empty();
  }
};

const writeLocal = (key: string, memory: Memory) => {
  try {
    localStorage.setItem(key, JSON.stringify(memory));
  } catch {
    // The storage is full: the account keeps the memory
  }
};

const post = async (path: string, body: object) => {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const response = await fetch(`${import.meta.env.VITE_MEMORY_ENDPOINT}${path}/`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error([401, 403].includes(response.status) ? SIGNED_OUT : UNREACHABLE);
    return await response.json();
  } catch (reason) {
    throw reason instanceof Error && reason.message === SIGNED_OUT ? reason : new Error(UNREACHABLE);
  } finally {
    window.clearTimeout(timer);
  }
};

const saveDecision = (schemaId: string, { unsaved, date, ...decision }: Decision) =>
  post('decide', { schema_id: schemaId, ...decision });

/** Forget a schema that the user deleted from the browser. */
export const forgetSchema = async (username: string | undefined, schemaId: string) => {
  if (!username) return;
  localStorage.removeItem(storageKey(username, schemaId));
  // Without a session it stays in the account
  await post('delete', { schema_id: schemaId }).catch(() => undefined);
};

/**
 * What is remembered of a schema: what the monitor found and the decisions of the user.
 * The account keeps it. The browser has a copy, used while the server does not know who the user is.
 */
export const useSchemaMemory = (user: { username?: string } | null | undefined, schemaId: string | undefined, name: string) => {
  const username = user?.username;
  const key = username && schemaId ? storageKey(username, schemaId) : '';
  // The key tells which schema the memory is about, because the current one can change at any time
  const [state, setState] = useState<{ key: string; memory: Memory }>({ key: '', memory: empty() });
  const [error, setError] = useState('');
  const latest = useRef(state);
  const online = useRef(false);
  const timers = useRef(new Map<string, number>());
  const nameRef = useRef(name);
  nameRef.current = name;

  const replace = useCallback((next: typeof state) => {
    latest.current = next;
    setState(next);
    if (next.key) writeLocal(next.key, next.memory);
  }, []);

  /** Change the memory, if its schema is still the current one. */
  const update = useCallback((of: string, change: (memory: Memory) => Memory) => {
    if (latest.current.key === of) replace({ key: of, memory: change(latest.current.memory) });
    else if (of) writeLocal(of, change(readLocal(of)));
  }, [replace]);

  /** Run a request, and tell whether the server did it. */
  const send = useCallback(async (request: () => Promise<unknown>) => {
    if (!online.current) return false;
    try {
      await request();
      setError('');
      return true;
    } catch (reason) {
      setError((reason as Error).message);
      if ((reason as Error).message === SIGNED_OUT) online.current = false;
      return false;
    }
  }, []);

  useEffect(() => {
    if (!key || !schemaId) {
      latest.current = { key: '', memory: empty() };
      setState(latest.current);
      setError('');
      return;
    }
    let current = true;
    const local = readLocal(key);
    post('load', { schema_id: schemaId }).then((remote) => {
      if (!current) return;
      // The cookie can belong to another account
      if (remote.username !== username) throw new Error(SIGNED_OUT);
      online.current = true;
      setError('');
      const unsaved = local.decisions.filter((decision) => decision.unsaved);
      const known = new Set(unsaved.map(({ problem }) => problem));
      replace({ key, memory: {
        results: remote.results,
        decisions: [...unsaved, ...remote.decisions.filter(({ problem }: Decision) => !known.has(problem))],
      } });
      unsaved.forEach(async (decision) => {
        if (await send(() => saveDecision(schemaId, decision))) {
          update(key, (memory) => ({ ...memory, decisions: memory.decisions.map((item) => (item === decision ? { ...item, unsaved: false } : item)) }));
        }
      });
    }).catch((reason) => {
      if (!current) return;
      online.current = false;
      setError(reason.message);
      replace({ key, memory: local });
    });
    return () => { current = false; };
    // A new login replaces the user, even if the name is the same
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, user]);

  const ready = !key || state.key === key;
  const memory = state.key === key ? state.memory : undefined;

  const decide = async (decision: Omit<Decision, 'date' | 'unsaved'>) => {
    if (!ready) return;
    const full: Decision = {
      ...decision, issue: decision.issue.slice(0, 50), subject: decision.subject.slice(0, 500), message: decision.message.slice(0, 1000),
      date: new Date().toISOString(), unsaved: true,
    };
    const decisions = ({ decisions: old }: Memory) => [full, ...old.filter(({ problem }) => problem !== full.problem)];
    if (!key || !schemaId) {
      replace({ key: '', memory: { ...latest.current.memory, decisions: decisions(latest.current.memory) } });
      return;
    }
    update(key, (current) => ({ ...current, decisions: decisions(current) }));
    if (await send(() => saveDecision(schemaId, full))) {
      update(key, (current) => ({ ...current, decisions: current.decisions.map((item) => (item === full ? { ...item, unsaved: false } : item)) }));
    }
  };

  /** Forget a decision. Without a session, only one that the account does not have. */
  const undo = async (problem: string) => {
    if (!ready) return;
    const unsaved = latest.current.memory.decisions.find((item) => item.problem === problem)?.unsaved;
    if (key && schemaId && (online.current || !unsaved)) {
      if (!online.current) {
        setError(SIGNED_OUT);
        return;
      }
      if (!await send(() => post('undo', { schema_id: schemaId, problem }))) return;
    }
    const without = (current: Memory) => ({ ...current, decisions: current.decisions.filter((item) => item.problem !== problem) });
    if (key) update(key, without);
    else replace({ key: '', memory: without(latest.current.memory) });
  };

  const saveResults = useCallback((results: MonitorResults) => {
    if (!key || !schemaId || latest.current.key !== key) return;
    update(key, (current) => ({ ...current, results }));
    // Only the last of several close changes
    window.clearTimeout(timers.current.get(key));
    timers.current.set(key, window.setTimeout(() => {
      send(() => post('save', { schema_id: schemaId, name: nameRef.current.slice(0, 300), results }));
    }, DELAY));
  }, [key, schemaId, update, send]);

  const decisions = memory?.decisions;
  /** The problems that must not be reported again. A rejected correction does not make its problem acceptable. */
  const settled = useMemo(() => new Set((decisions ?? []).filter(({ outcome }) => outcome === 'ignored').map(({ problem }) => problem)), [decisions]);

  return {
    ready, error, settled, key,
    decisions: decisions ?? [], results: memory?.results ?? null,
    decide, undo, saveResults,
  };
};

export type SchemaMemory = ReturnType<typeof useSchemaMemory>;
