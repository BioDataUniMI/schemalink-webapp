import { AccountError, accountSchemas } from './accountSchemas';

export interface Snapshot {
  name: string;
  graph: any;
}
export type SaveStatus = 'PUT' | 'PUTTING' | 'READY' | 'FAILED';

type Api = Pick<typeof accountSchemas, 'save' | 'load'>;
type Report = (id: string, status: SaveStatus, error?: AccountError) => void;

const DELAY = 1500;
const RETRY = 15_000;
// The schema changed or disappeared elsewhere: it must be opened again
const LOST = [404, 409];

const textOf = ({ name, graph }: Snapshot) => JSON.stringify([name.slice(0, 300), graph]);

/** Saves the changes of the schemas in the account, one request at a time and only the last of several close changes. */
export const createSaver = (api: Api, report: Report) => {
  // What the server has
  const known = new Map<string, { revision: number; text: string }>();
  const pending = new Map<string, Snapshot>();
  const failed = new Map<string, AccountError>();
  // Sent without an answer: the server may have it
  const unsure = new Map<string, string>();
  let timer: number | undefined;
  let running: Promise<void> | undefined;

  const schedule = (delay: number) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { flush(); }, delay);
  };

  const send = async (id: string, snapshot: Snapshot): Promise<void> => {
    const { revision, text: saved } = known.get(id)!;
    const text = textOf(snapshot);
    const done = (next: number, content: string) => {
      unsure.delete(id);
      if (!known.has(id)) return; // forgotten in the meantime
      known.set(id, { revision: next, text: content });
    };
    if (text === saved && !unsure.has(id)) return;
    try {
      done((await api.save(id, snapshot.name, snapshot.graph, revision)).revision, text);
    } catch (reason) {
      const error = reason as AccountError;
      const sent = unsure.get(id);
      if (error.status === 409 && sent) {
        const remote = await api.load(id);
        if (textOf(remote) === sent) {
          done(remote.revision, sent);
          return send(id, snapshot);
        }
      }
      if (error.status === 0) unsure.set(id, text);
      throw error;
    }
  };

  const run = async () => {
    const tried = new Set<string>();
    for (;;) {
      const id = [...pending.keys()].find((key) => !tried.has(key) && !LOST.includes(failed.get(key)?.status ?? 0));
      if (!id) return;
      const snapshot = pending.get(id)!;
      report(id, 'PUTTING');
      try {
        await send(id, snapshot);
        failed.delete(id);
        // Otherwise it changed while it was being saved: the loop saves it again
        if (pending.get(id) === snapshot) {
          pending.delete(id);
          report(id, 'READY');
        }
      } catch (reason) {
        tried.add(id);
        if (!pending.has(id)) continue;
        const error = reason instanceof AccountError ? reason : new AccountError('The schema could not be saved.', 500);
        failed.set(id, error);
        report(id, 'FAILED', error);
        if (error.status === 0 || error.status >= 500) schedule(RETRY);
      }
    }
  };

  /** Save now. Whether everything is saved. */
  const flush = async (): Promise<boolean> => {
    window.clearTimeout(timer);
    running ??= run().finally(() => { running = undefined; });
    await running;
    return pending.size === 0;
  };

  const forget = (id: string) => {
    [known, pending, failed, unsure].forEach((map) => map.delete(id));
  };

  return {
    flush,
    forget,
    /** The page has just read or created this schema. */
    opened: (id: string, revision: number, snapshot: Snapshot) => {
      forget(id);
      known.set(id, { revision, text: textOf(snapshot) });
    },
    changed: (id: string, snapshot: Snapshot) => {
      if (!known.has(id)) return;
      pending.set(id, snapshot);
      const error = failed.get(id);
      if (error && LOST.includes(error.status)) {
        report(id, 'FAILED', error);
        return;
      }
      report(id, 'PUT');
      schedule(DELAY);
    },
    /** The changes that could not be saved. */
    unsaved: (id: string) => (failed.has(id) ? pending.get(id) : undefined),
    hasPending: () => pending.size > 0,
  };
};

export type Saver = ReturnType<typeof createSaver>;
