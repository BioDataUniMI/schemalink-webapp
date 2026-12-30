import { useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { Graph } from '@neo4j-arrows/model';
import { replaceGraph } from '../actions/graph';
import { renameDiagram } from '../actions/diagramName';
import { nodeSeparation } from '../actions/import';
import { ArrowsState } from '../reducers';
import { getPresentGraph } from '../selectors';
import { operationDenied, recordOperation } from './intelligentOperations';
import { SchemaMemory } from './schemaMemory';
import { PreparedStep, Progress, contentOf, customAction, keepPlaces, improveStep, prepareStep, proposeStep } from './schemaPlan';
import { SCHEMA_NAME, Selection } from './schemaPreview';
import { Action, Known, TryOptions } from './tryFix';

const OPERATION = 'PreparePlan';

/** What the user decided about a step of this plan. */
export interface Decided {
  title: string;
  outcome: 'applied' | 'skipped' | 'rejected';
  keys: string[];
  before: Graph;
}

/** What the user wrote when rejecting other corrections. */
const notesFrom = (decisions: SchemaMemory['decisions']) => {
  const reasons = decisions.filter(({ outcome, reason }) => outcome === 'rejected' && reason).slice(0, 5)
    .map(({ subject, message, reason }) => `- ${subject}: ${message} The user refused to change it: ${reason}`);
  return reasons.length ? `Respect what the user decided before:\n${reasons.join('\n')}` : '';
};

/** The problems that a plan must not propose again. */
export const rejectedProblems = (decisions: SchemaMemory['decisions']) =>
  new Set(decisions.filter(({ outcome }) => outcome === 'rejected').map(({ problem }) => problem));

const join = (a: Known, b: Known): Known => ({
  verdicts: new Map([...a.verdicts, ...b.verdicts]), compared: new Set([...a.compared, ...b.compared]), concerns: [...a.concerns, ...b.concerns],
});

/**
 * Go through all the problems of the schema with the user. Each step proposes a correction and waits: the next one starts from what
 * the user decided, and from what they changed by themselves in the meantime.
 */
export const useSchemaPlan = (
  username: string | undefined, known: () => Known, learn: (known: Known) => void, ignored: ReadonlySet<string>, memory: SchemaMemory
) => {
  const store = useStore<ArrowsState>();
  const dispatch = useDispatch();
  // idle: no plan; working: preparing a step; waiting: the user decides; done: nothing left; failed: the step could not be prepared
  const [phase, setPhase] = useState<'idle' | 'working' | 'waiting' | 'done' | 'failed'>('idle');
  const [progress, setProgress] = useState<Progress>();
  const [current, setCurrent] = useState<PreparedStep>();
  const [history, setHistory] = useState<Decided[]>([]);
  const [message, setMessage] = useState('');
  // Changes with each proposal
  const [serial, setSerial] = useState(0);
  const run = useRef<AbortController>();
  // The step after this one, prepared while the user reads, as if they accepted everything
  const early = useRef<{
    graph: Graph; step: Promise<PreparedStep | undefined>; controller: AbortController;
    // The proposal that is being checked, and who shows it once the user gets there
    unchecked?: PreparedStep; watch?: (step?: PreparedStep) => void;
  }>();
  const recorded = useRef(false);
  const latest = useRef({ history, memory, ignored });
  latest.current = { ...latest.current, memory, ignored };
  const present = useSelector((state: ArrowsState) => getPresentGraph(state));

  const remember = (next: Decided[]) => {
    latest.current.history = next;
    setHistory(next);
  };
  const forgetEarly = () => {
    early.current?.controller.abort();
    early.current = undefined;
  };
  const reset = () => {
    run.current?.abort();
    run.current = undefined;
    forgetEarly();
    recorded.current = false;
    setPhase('idle');
    setProgress(undefined);
    setCurrent(undefined);
    remember([]);
    setMessage('');
  };
  // Another schema or another user
  useEffect(() => reset, [memory.key, username]);

  const options = (signal: AbortSignal, attempts = () => 1, diagramName?: string): TryOptions => {
    const state = store.getState();
    return {
      username: username ?? '', attempts, ignored: latest.current.ignored, signal, diagramName: diagramName ?? state.diagramName, ontologies: state.ontologies.ontologies,
      separation: nodeSeparation(state), notes: notesFrom(latest.current.memory.decisions),
    };
  };
  const decided = (keys: string[] = []) => new Set([
    ...rejectedProblems(latest.current.memory.decisions), ...latest.current.history.flatMap((item) => item.keys), ...keys,
  ]);

  const show = async (prepared: PreparedStep | undefined) => {
    setProgress(undefined);
    setCurrent(prepared);
    setPhase(prepared ? 'waiting' : 'done');
    if (!prepared) return;
    const { step, outcome } = prepared;
    if (outcome?.proposal && outcome.checked) {
      const controller = new AbortController();
      const { proposal: { after, diagramName }, checked } = outcome;
      const ahead: NonNullable<typeof early.current> = {
        graph: after, controller,
        // Try twice, unless the user is already waiting for it
        step: prepareStep(after, join(known(), checked.known), decided(step.keys), options(controller.signal, () => (ahead.watch ? 1 : 2), diagramName),
          () => undefined, (unchecked) => { ahead.unchecked = unchecked; ahead.watch?.(unchecked); }),
      };
      // Whoever uses it handles the failure
      ahead.step.catch(() => undefined);
      early.current = ahead;
    }
    if (!recorded.current && username) {
      recorded.current = true;
      if (!await recordOperation(username, OPERATION)) setMessage('The usage of this plan could not be recorded.');
    }
  };

  /** Run something that ends with a step to show. The user can read and decide while the proposal is being checked. */
  const work = async (task: (signal: AbortSignal, onUnchecked: (step?: PreparedStep) => void) => Promise<PreparedStep | undefined>) => {
    run.current?.abort();
    const controller = new AbortController();
    run.current = controller;
    setPhase('working');
    setMessage('');
    setSerial((number) => number + 1);
    try {
      const prepared = await task(controller.signal, (step) => {
        if (controller.signal.aborted || !step) return;
        setProgress(undefined);
        setCurrent(step);
        setPhase('waiting');
      });
      if (!controller.signal.aborted) await show(prepared);
    } catch (error) {
      if (controller.signal.aborted) return;
      setProgress(undefined);
      setPhase('failed');
      setMessage(error instanceof Error ? error.message : 'The checks are not available.');
    }
  };

  /** Go to the next problem of the schema as it is now. */
  const advance = (more?: Known) => {
    const graph = getPresentGraph(store.getState());
    const ready = early.current;
    early.current = undefined;
    setCurrent(undefined);
    setProgress({ ahead: 0 });
    return work(async (signal, onUnchecked) => {
      if (ready?.graph === graph) {
        signal.addEventListener('abort', () => ready.controller.abort());
        ready.watch = onUnchecked;
        onUnchecked(ready.unchecked);
        return ready.step;
      }
      ready?.controller.abort();
      return prepareStep(graph, more ? join(known(), more) : known(), decided(), options(signal), (next) => !signal.aborted && setProgress(next), onUnchecked);
    });
  };

  const start = async () => {
    if (!username || phase === 'working') return;
    reset();
    setPhase('working');
    setProgress({ ahead: 0 });
    const denied = await operationDenied(username, OPERATION);
    if (denied) {
      setPhase('idle');
      setProgress(undefined);
      setMessage(denied);
      return;
    }
    await advance();
  };

  const outdated = useMemo(() => !!current && phase === 'waiting' && current.graph !== present && contentOf(current.graph) !== contentOf(present),
    [current, phase, present]);

  // An undo takes back the decisions that came after
  useEffect(() => {
    const index = latest.current.history.findIndex(({ before, outcome }) => outcome === 'applied' && before === present);
    if (index >= 0) remember(latest.current.history.slice(0, index));
  }, [present]);

  const record = (outcome: 'accepted' | 'rejected', reason = '') => {
    if (!current) return;
    const { step: { findings, keys }, chosen } = current;
    findings.forEach(({ issue = '', subject, message: problem }, index) => memory.decide({
      problem: keys[index], issue, subject, message: problem, outcome, ...(chosen ? { operation: chosen.label.slice(0, 50) } : {}),
      ...(reason.trim() ? { reason: reason.trim().slice(0, 500) } : {}),
    }));
  };
  const conclude = (outcome: Decided['outcome']) => {
    if (!current) return;
    const { step: { title, keys } } = current;
    remember([...latest.current.history, { title, keys, outcome, before: getPresentGraph(store.getState()) }]);
  };

  /** Apply the proposal, or the part of it that is selected. */
  const apply = (selection?: Selection) => {
    const { proposal, checked } = current?.outcome ?? {};
    if (!current || !proposal || outdated) return;
    const before = getPresentGraph(store.getState());
    const after = selection ? proposal.merge(selection) : proposal.after;
    record('accepted');
    conclude('applied');
    // The monitor does not need to ask the same again
    if (checked) learn(checked.known);
    const { renamed } = proposal;
    if (renamed && (!selection || selection.has(SCHEMA_NAME))) dispatch(renameDiagram(renamed.after));
    dispatch(replaceGraph(before === current.graph ? after : keepPlaces(before, after)));
    advance(checked?.known);
  };

  const skip = () => {
    conclude('skipped');
    forgetEarly();
    advance(current?.checked.known);
  };

  const reject = (reason: string) => {
    record('rejected', reason);
    conclude('rejected');
    forgetEarly();
    advance(current?.checked.known);
  };

  /** Propose something else for the same step. */
  const proposeAgain = (action?: Action) => {
    if (!current) return;
    forgetEarly();
    setProgress({ title: current.step.title, ahead: current.ahead.length });
    work((signal, onUnchecked) => (action ? proposeStep({ ...current, unimproved: undefined }, action, options(signal), onUnchecked)
      : improveStep(current, options(signal), onUnchecked)));
  };

  const stop = () => {
    run.current?.abort();
    forgetEarly();
    setProgress(undefined);
    setCurrent(undefined);
    setPhase(latest.current.history.length ? 'done' : 'idle');
  };

  return {
    phase, serial, progress, current, history, message, outdated, start, apply, skip, reject, stop, reset,
    choose: proposeAgain, ask: (text: string) => current && proposeAgain(customAction(current.graph, current.step, text)),
    retry: () => proposeAgain(),
    // After a failure, or after the user changed the schema
    again: () => { forgetEarly(); advance(current?.checked.known); },
  };
};

export type SchemaPlan = ReturnType<typeof useSchemaPlan>;
