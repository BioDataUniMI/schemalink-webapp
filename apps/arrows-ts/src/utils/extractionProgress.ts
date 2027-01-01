/**
 * Live state of an extraction, from the events that the engine streams.
 * The engine extracts classes that do not depend on each other at the same
 * time, so several of them can be in progress together.
 */
export interface ExtractionStep {
  id: string;
  /** The name shown to the user */
  className: string;
  type: 'entity' | 'relation';
  /** The normalized name that the engine uses */
  key: string;
  status: 'pending' | 'extracting' | 'done' | 'skipped';
  /** Requests in progress: the children of an abstract class share its name */
  running: number;
}

interface Node {
  id: string;
  caption?: string;
}

interface Relationship {
  id: string;
  type?: string;
  fromId: string;
  toId: string;
  relationshipType?: string;
}

const normalize = (name?: string) =>
  (name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

export const extractionSteps = (
  nodes: Node[],
  relationships: Relationship[]
): ExtractionStep[] => {
  const captions = new Map(nodes.map(({ id, caption }) => [id, caption]));
  const start = { status: 'pending', running: 0 } as const;
  return [
    ...nodes
      .filter(({ caption }) => caption)
      .map(({ id, caption }) => ({
        ...start,
        id,
        className: caption as string,
        type: 'entity' as const,
        key: normalize(caption),
      })),
    ...relationships
      .filter(
        ({ type, relationshipType }) =>
          type && relationshipType !== 'INHERITANCE'
      )
      .map(({ id, type, fromId, toId }) => ({
        ...start,
        id,
        className: type as string,
        type: 'relation' as const,
        key: normalize(
          `${captions.get(fromId)}${type}${captions.get(toId)}Relationship`
        ),
      })),
  ];
};

/** A class and a relationship can have the same id: the type tells them apart. */
export const statusIn = (
  steps: ExtractionStep[],
  id: string,
  type: ExtractionStep['type']
): ExtractionStep['status'] =>
  steps.find((step) => step.id === id && step.type === type)?.status ??
  'pending';

/** The steps that an event of the engine is about. */
export const stepsOf = (
  steps: ExtractionStep[],
  engineClass: string,
  type: ExtractionStep['type']
): ExtractionStep[] => {
  const key = normalize(engineClass);
  const candidates = steps.filter((step) => step.type === type);
  const exact = candidates.filter((step) => step.key === key);
  if (exact.length || !key) return exact;
  // The engine can write a name in another way, such as the singular
  return candidates.filter((step) => {
    const name = normalize(step.className);
    return name !== '' && (name.includes(key) || key.includes(name));
  });
};

/** The steps after an event: *_START opens a request and *_DONE closes it. */
export const applyEvent = (
  steps: ExtractionStep[],
  event: string,
  engineClass: string
): ExtractionStep[] => {
  const [, prefix, kind] = /^(NE|RE)_(START|DONE)$/.exec(event) ?? [];
  if (!kind) return steps;
  const touched = new Set(
    stepsOf(steps, engineClass, prefix === 'NE' ? 'entity' : 'relation')
  );
  if (!touched.size) return steps;
  return steps.map((step) => {
    if (!touched.has(step)) return step;
    const running = Math.max(0, step.running + (kind === 'START' ? 1 : -1));
    return { ...step, running, status: running ? 'extracting' : 'done' };
  });
};

/** What is in progress now, or null. */
export const describeRunning = (steps: ExtractionStep[]): string | null => {
  const running = steps.filter(({ status }) => status === 'extracting');
  if (!running.length) return null;
  const names = [...new Set(running.map(({ className }) => className))];
  const shown = names.slice(0, 3).join(', ');
  const more = names.length > 3 ? ` and ${names.length - 3} more` : '';
  const relations = running.every(({ type }) => type === 'relation');
  const noun = relations
    ? `relation${names.length > 1 ? 's' : ''} `
    : '';
  return `Extracting ${noun}${shown}${more}…`;
};
