import { CommandKind, Graph, Node, Ontology, Relationship } from '@neo4j-arrows/model';
import { toAttributeName, toClassName } from '@neo4j-arrows/linkml';
import { Finding, ancestorsOf, inherits, inspectSchema } from './schemaChecks';
import { Fix, ontologyId } from './schemaFixes';
import { Concern, contentKey, meaningKey } from './schemaMeaning';
import { Verdicts, monitorFindings, runChecks, summarizeSchema } from './schemaMonitor';
import { SCHEMA_NAME, diffGraphs, previewChanges } from './schemaPreview';
import { InvalidProposal, Proposal, proposeChanges } from './schemaProposal';

/** What the monitor already knows, so that only what changes is checked again. */
export interface Known {
  verdicts: Verdicts;
  compared: ReadonlySet<string>;
  concerns: Concern[];
}

export interface TryOptions {
  username: string;
  diagramName: string;
  ontologies: Ontology[];
  separation: number;
  ignored: ReadonlySet<string>;
  signal: AbortSignal;
  // What the user said about earlier corrections
  notes?: string;
  // How many times to ask the model before leaving the decision to the user. It can change in the meantime.
  attempts?: () => number;
  // Called as soon as there is a proposal, before it is checked, and without one when it is discarded
  onProposal?: (proposal?: Proposal) => void;
}

export interface Checked {
  findings: Finding[];
  known: Known;
}

/** A way to solve some problems: a certain change, or a request to a model. */
export type Action = { label: string } & (
  | { fix: Fix }
  | {
    kind: CommandKind; prompt: string; nodes: Node[]; relationships: Relationship[];
    // The answers that were already discarded, as the model must know them, and the doubts about the one that the user saw
    discarded?: string[]; because?: string[];
  }
);

export interface Outcome {
  // Undefined if no answer was usable: the reasons tell why
  proposal?: Proposal;
  // What is known of the schema that it leads to
  checked?: Checked;
  // What the checks have against it. The user decides.
  doubts: string[];
  // Problems that were hidden or that come next: they do not depend on this correction
  followUps: string[];
  attempts: number;
  // Why the other answers were discarded
  reasons: string[];
  // For another request: all the discarded answers, the proposed one last
  discarded?: string[];
}

const MAX_ATTEMPTS = 2;
const STILL_THERE = 'The problem is still there.';

const stopIfAborted = (signal: AbortSignal) => {
  if (signal.aborted) throw new DOMException('Stopped.', 'AbortError');
};

/** Every problem of a schema: the certain ones and, for what is not known yet, those that the model finds. */
export const checkSchema = async (graph: Graph, known: Known, { username, ontologies, ignored, signal, diagramName }: TryOptions): Promise<Checked> => {
  let next = known;
  await runChecks(summarizeSchema(graph, diagramName), known, {
    username, ignored, signal,
    onVerdicts: (verdicts) => { next = { ...next, verdicts }; },
    onCompared: (keys, concerns) => {
      next = { ...next, compared: new Set([...next.compared, ...keys]), concerns: [...next.concerns, ...concerns] };
    },
  });
  stopIfAborted(signal);
  return {
    findings: [...inspectSchema(graph, { kind: 'schema' }, ontologies).findings, ...monitorFindings(graph, next.verdicts, next.concerns, ignored, diagramName).findings],
    known: next,
  };
};

type Kind = 'class' | 'relationship';
// A class and a relationship can have the same id
export const keyOf = (kind: Kind, id: string) => `${kind}|${id}`;

/** For each entry of the second schema, the key of the same one in the first. */
export type Ids = ReadonlyMap<string, string>;

export const matchEntries = (before: Graph, after: Graph): Ids => {
  const { nodeIds, relationshipIds } = diffGraphs(before, after);
  return new Map([
    ...[...nodeIds].map(([id, old]): [string, string] => [keyOf('class', id), keyOf('class', old)]),
    ...[...relationshipIds].map(([id, old]): [string, string] => [keyOf('relationship', id), keyOf('relationship', old)]),
  ]);
};

/** The same after a certain correction, which keeps the ids: a relationship with other ends is still the same one. */
const keptEntries = (before: Graph, after: Graph): Ids => {
  const kept = (kind: Kind, old: { id: string }[], now: { id: string }[]) => {
    const ids = new Set(old.map(({ id }) => id));
    return now.filter(({ id }) => ids.has(id)).map(({ id }): [string, string] => [keyOf(kind, id), keyOf(kind, id)]);
  };
  return new Map([...kept('class', before.nodes, after.nodes), ...kept('relationship', before.relationships, after.relationships)]);
};

/** What the model must check again: what changed, the classes whose parents changed, and the relationships of a renamed class. */
const touchedEntries = (before: Graph, { after, changes }: Proposal, original: Ids): ReadonlySet<string> => {
  const parents = ({ nodes, relationships }: Graph, id: string, name: (id: string) => string | undefined) =>
    JSON.stringify(relationships.filter((r) => inherits(r) && r.fromId === id && nodes.some((node) => node.id === r.toId))
      .map(({ toId }) => name(toId) ?? `new|${toId}`).sort());
  const old = new Map(before.nodes.map((node) => [keyOf('class', node.id), node]));
  const renamed = new Set(after.nodes.filter(({ id, caption }) =>
    toClassName(old.get(original.get(keyOf('class', id)) ?? '')?.caption ?? '') !== toClassName(caption)).map(({ id }) => id));
  return new Set([
    ...changes.flatMap(({ entity, afterId }) => (afterId ? [keyOf(entity, afterId)] : [])),
    ...after.nodes.filter(({ id }) => {
      const source = old.get(original.get(keyOf('class', id)) ?? '');
      return !source || parents(before, source.id, (parent) => keyOf('class', parent)) !== parents(after, id, (parent) => original.get(keyOf('class', parent)));
    }).map(({ id }) => keyOf('class', id)),
    ...after.relationships.filter(({ fromId, toId }) => renamed.has(fromId) || renamed.has(toId)).map(({ id }) => keyOf('relationship', id)),
  ]);
};

/** The conversion to LinkML can rewrite entries that nobody touched: what is known about them is still valid. */
const carryOver = (before: Graph, after: Graph, original: Ids, touched: ReadonlySet<string>, known: Known): Known => {
  const entries = (graph: Graph) => {
    const { classes, relationships } = summarizeSchema(graph);
    return [...classes.map((entry) => ({ entry, key: keyOf('class', entry.id) })), ...relationships.map((entry) => ({ entry, key: keyOf('relationship', entry.id) }))];
  };
  const old = new Map(entries(before).map(({ key, entry }) => [key, entry]));
  const [verdicts, compared, concerns] = [new Map(known.verdicts), new Set(known.compared), [...known.concerns]];
  entries(after).forEach(({ key, entry }) => {
    const source = old.get(original.get(key) ?? '');
    if (!source || touched.has(key)) return;
    const verdict = known.verdicts.get(contentKey(source));
    if (verdict !== undefined) verdicts.set(contentKey(entry), verdict);
    const [from, to] = [meaningKey(source), meaningKey(entry)];
    if (from === to || !known.compared.has(from)) return;
    compared.add(to);
    concerns.push(...known.concerns.filter(({ content }) => content === from).map((concern) => ({ ...concern, content: to })));
  });
  return { verdicts, compared, concerns };
};

// Problems that can only be solved by removing one of the entries that they are about
const REMOVABLE = new Set(['same_meaning', 'repeated_relationship', 'only_a_value', 'single_instance', 'implausible', 'wrong_direction']);
// Problems that are solved without a model
export const DIRECT = new Set(['missing_parent', 'wrong_direction', 'same_meaning', 'repeated_relationship', 'repeated_attribute', 'unrelated_ontology', 'wrong_example']);
/** Whether a problem is about this attribute, so that its correction can remove it. */
const isAbout = ({ issue, values, message }: Finding, attribute: string) =>
  issue === 'hidden_relationship' ? (values ?? []).some((value) => toAttributeName(value) === attribute)
    : issue === 'misplaced_attribute' && message.split(/[^\p{L}\p{N}_]+/u).some((word) => toAttributeName(word) === attribute);

const effectiveAttributes = (node: Node, graph: Graph) =>
  new Set([node, ...ancestorsOf(node, graph)].flatMap(({ properties }) => Object.keys(properties ?? {}).map(toAttributeName)));

/** What disappeared without a reason to. */
const losses = (before: Graph, after: Graph, original: Ids, finding: Finding): string[] => {
  const { entity, issue = '', related = [] } = finding;
  const involved = new Set(entity.kind === 'schema' ? [] : [entity.id, ...related].map((id) => keyOf(entity.kind, id)));
  const kept = new Set(original.values());
  const mayGo = (key: string) => REMOVABLE.has(issue) && involved.has(key);
  const caption = (id: string) => before.nodes.find((node) => node.id === id)?.caption ?? '';
  const current = new Map(after.nodes.map((node) => [original.get(keyOf('class', node.id)), node]));
  // Inheritance is part of some problems
  const aboutParents = issue === 'wrong_parent' || /circular|cycle/i.test(finding.message);
  return [
    ...before.nodes.filter(({ id }) => !kept.has(keyOf('class', id)) && !mayGo(keyOf('class', id))).map((node) => `the class ${node.caption}`),
    ...before.relationships.filter((r) => !kept.has(keyOf('relationship', r.id)) && !mayGo(keyOf('relationship', r.id)) &&
      !(aboutParents && inherits(r)) && ![r.fromId, r.toId].some((id) => !kept.has(keyOf('class', id)) || mayGo(keyOf('class', id))))
      // A direct parent can become an ancestor
      .filter((r) => {
        const child = current.get(keyOf('class', r.fromId));
        return !inherits(r) || !child || !ancestorsOf(child, after).some(({ id }) => original.get(keyOf('class', id)) === keyOf('class', r.toId));
      })
      .map((r) => `the ${inherits(r) ? 'inheritance' : 'relationship'} ${caption(r.fromId)} → ${inherits(r) ? '' : `${r.type} → `}${caption(r.toId)}`),
    ...before.nodes.flatMap((node) => {
      const now = current.get(keyOf('class', node.id));
      if (!now) return [];
      const own = entity.kind === 'class' && entity.id === node.id;
      const names = effectiveAttributes(now, after);
      return [...effectiveAttributes(node, before)].filter((name) => name && !names.has(name) && !(own && isAbout(finding, name))).map((name) => `the attribute ${name} of ${node.caption}`);
    }),
  ];
};

/** The parts of a finding, identified by the ids of the first schema and not by names, which a correction can change. */
const signatures = (finding: Finding, idOf: (key: string) => string): { key: string; message: string }[] => {
  const { entity, issue, monitorKey, related = [], byField } = finding;
  const id = entity.kind === 'schema' ? `schema|${entity.part ?? ''}` : idOf(keyOf(entity.kind, entity.id));
  if (monitorKey) return [{ key: JSON.stringify([issue, ...[id, ...related.map((other) => idOf(keyOf(entity.kind as Kind, other)))].sort()]), message: finding.message }];
  return (byField ?? [finding]).map(({ message }) => ({ key: JSON.stringify([id, message]), message }));
};

/** For some problems the schema itself tells whether they are solved, better than a model. */
const stillThere = (finding: Finding, before: Graph, after: Graph, original: Ids): string => {
  const { entity, issue, related = [] } = finding;
  if (entity.kind !== 'class' || !related.length) return '';
  const [first, second] = [entity.id, related[0]].map((id) => after.nodes.find((node) => original.get(keyOf('class', node.id)) === keyOf('class', id)));
  const name = (id: string) => before.nodes.find((node) => node.id === id)?.caption;
  if (!first || !second) return '';
  if (issue === 'missing_parent' && !ancestorsOf(first, after).includes(second)) return `${name(entity.id)} does not inherit from ${name(related[0])} yet.`;
  if (issue === 'hidden_relationship') {
    const other = related.find((id) => {
      const target = after.nodes.find((node) => original.get(keyOf('class', node.id)) === keyOf('class', id));
      return target && !after.relationships.some((r) => !inherits(r) &&
        ((r.fromId === first.id && r.toId === target.id) || (r.fromId === target.id && r.toId === first.id)));
    });
    return other ? `No relationship connects ${name(entity.id)} and ${name(other)}.` : '';
  }
  if (issue === 'same_meaning') return `${name(entity.id)} and ${name(related[0])} are still two classes.`;
  return '';
};

type Aspect = 'name' | 'description' | 'attributes' | 'parents' | 'ontologies' | 'examples' | 'ends' | 'cardinality';

// What each problem depends on. The others depend on everything.
const DEPENDS: Record<string, Aspect[]> = {
  unclear_name: ['name'], single_instance: ['name'], only_a_value: ['name'],
  wrong_description: ['name', 'description'], vague_description: ['name', 'description'],
  misplaced_attribute: ['name', 'attributes', 'parents'], wrong_attribute_type: ['name', 'attributes'],
  hidden_relationship: ['name', 'attributes'], unrelated_ontology: ['name', 'ontologies'], wrong_example: ['name', 'examples'],
  wrong_direction: ['name', 'ends'], implausible: ['name', 'ends'], wrong_cardinality: ['name', 'cardinality', 'ends'],
};

/** What is different in an entry that both schemas have. */
const changedAspects = (before: Graph, after: Graph, original: Ids, kind: Kind, id: string): Set<Aspect> | undefined => {
  const source = original.get(keyOf(kind, id));
  const aspects = (graph: Graph, key: string, idOf: (key: string) => string): Partial<Record<Aspect, unknown>> => {
    const caption = (nodeId: string) => toClassName(graph.nodes.find((node) => node.id === nodeId)?.caption ?? '');
    const entry = kind === 'class' ? graph.nodes.find((node) => keyOf(kind, node.id) === key) : graph.relationships.find((r) => keyOf(kind, r.id) === key);
    if (!entry) return {};
    const common = {
      description: (entry.description ?? '').trim(),
      attributes: Object.entries(entry.properties ?? {}).map(([name, { range }]) => `${toAttributeName(name)}: ${range}`).sort(),
      ontologies: (entry.ontologies ?? []).map((ontology) => ontologyId(ontology)).sort(),
      examples: [...(entry.examples ?? [])].sort(),
    };
    if (!('fromId' in entry)) {
      return { ...common, name: toClassName(entry.caption), parents: graph.relationships.filter((r) => inherits(r) && r.fromId === entry.id).map(({ toId }) => idOf(keyOf('class', toId))).sort() };
    }
    return {
      ...common, name: entry.type ?? '', ends: [caption(entry.fromId), caption(entry.toId)],
      cardinality: [entry.source_minimum_cardinality ?? 0, entry.source_maximum_cardinality ?? 'N', entry.target_minimum_cardinality ?? 0, entry.target_maximum_cardinality ?? 'N'],
    };
  };
  if (!source) return undefined;
  const [old, now] = [aspects(before, source, (key) => key), aspects(after, keyOf(kind, id), (key) => original.get(key) ?? `new|${key}`)];
  return new Set((Object.keys(now) as Aspect[]).filter((aspect) => JSON.stringify(old[aspect]) !== JSON.stringify(now[aspect])));
};

/** Whether a new problem was only hidden before, or is the natural next step, so it says nothing against the correction. */
const comesNext = (solved: Finding, found: Finding, message: string, changed: Set<Aspect> | undefined): boolean => {
  // Nothing is lost by removing it, for example after a class gets a parent with the same attribute
  if (found.issue === 'repeated_attribute') return true;
  const same = found.entity.kind === solved.entity.kind && !!changed;
  if (same && solved.issue === 'missing_parent') {
    // An instance is not a kind of its class
    if (found.issue === 'single_instance') return false;
    // With a parent, the ontologies that both have become a repetition
    if (!found.issue && found.field === 'ontologies' && changed.has('parents')) return true;
    // The model confirmed this parent in two ways, so a hasty check does not count
    if (found.issue === 'wrong_parent') return true;
  }
  // Without the wrong ones, there can be none left
  if (solved.issue === 'unrelated_ontology' && message === 'No ontologies.') return true;
  const aspects = DEPENDS[found.issue ?? ''];
  return !!changed && !!aspects && !aspects.some((aspect) => changed.has(aspect));
};

/** Why a proposal must be discarded, if there is a reason, and the problems that come next. */
export const judge = (
  before: Graph, after: Graph, finding: Finding, earlier: Finding[], later: Finding[], original = matchEntries(before, after)
): { reasons: string[]; followUps: string[] } => {
  const idOf = (key: string) => original.get(key) ?? `new|${key}`;
  const lost = losses(before, after, original, finding);
  const known = new Set(earlier.filter(({ severity }) => severity !== 'Note').flatMap((item) => signatures(item, (key) => key)).map(({ key }) => key));
  const targets = new Set(signatures(finding, (key) => key).map(({ key }) => key));
  const remaining = later.flatMap((item) => signatures(item, idOf)).filter(({ key }) => targets.has(key));
  const evident = stillThere(finding, before, after, original);
  const [created, followUps]: string[][] = [[], []];
  later.filter(({ severity }) => severity !== 'Note').forEach((item) => {
    const { entity, subject, byField } = item;
    const isNew = entity.kind !== 'schema' && !original.has(keyOf(entity.kind, entity.id));
    const changed = entity.kind === 'schema' ? undefined : changedAspects(before, after, original, entity.kind, entity.id);
    signatures(item, idOf).filter(({ key }) => !known.has(key) && !targets.has(key)).forEach(({ message }) => {
      // A new entry can be completed later
      const next = (isNew && !!byField) || comesNext(finding, item, message, changed);
      (next ? followUps : created).push(`${subject}: ${message}`);
    });
  });
  return {
    reasons: [
      ...(evident || remaining.length ? [`${STILL_THERE} ${evident || `${finding.subject}: ${remaining[0].message}`}`] : []),
      ...(lost.length ? [`It removed ${lost.join(', ')}.`] : []),
      ...(created.length ? [`It created new problems. ${created.join(' ')}`] : []),
    ],
    followUps,
  };
};

/** The verdict on a correction of more problems: what one of them explains is not a loss. */
export const judgeAll = (before: Graph, after: Graph, findings: Finding[], earlier: Finding[], later: Finding[], original?: Ids) => {
  const verdicts = findings.map((finding) => judge(before, after, finding, earlier, later, original));
  const isLeft = (reason: string) => reason.startsWith(STILL_THERE);
  return {
    reasons: [...new Set(verdicts.flatMap(({ reasons }) => reasons))]
      .filter((reason) => isLeft(reason) || verdicts.every(({ reasons }) => reasons.includes(reason))),
    followUps: [...new Set(verdicts.flatMap(({ followUps }) => followUps))],
  };
};

/** A discarded answer, so that the model can keep what was right and change the rest. */
const describeAnswer = (reason: string, proposal?: Proposal) => {
  const changes = proposal ? [
    ...[...(proposal.renamed ? [{ label: SCHEMA_NAME, ...proposal.renamed }] : []), ...proposal.schemaChanges].map((field) => ({ title: 'Schema', status: 'modified', fields: [field] })), ...proposal.changes,
  ].map(({ title, status, fields }) => `- ${status} ${title}${fields.map(({ label, after }) => `; ${label}: ${(label === 'Ontologies' && after?.split(', ').map((id) => `sqlite:obo:${id}`).join(', ')) || after || 'none'}`).join('')}`).join('\n') : '';
  return `${changes ? `It proposed:\n${changes.slice(0, 2000)}\n` : ''}What is wrong with it: ${reason}`;
};

const withDiscarded = (prompt: string, discarded: string[]) => (discarded.length ? [
  prompt, 'These answers to the same request were discarded.', ...discarded.slice(-3).map((answer, index) => `Answer ${index + 1}. ${answer}`),
  'Give a better answer. Change everything that is wrong in them, do not propose it again, and keep what is right.',
].join('\n\n') : prompt);

/**
 * Try to solve some problems on a copy of the schema, and check the result. A second attempt knows what was wrong with the first.
 * Rejects only if the user stops it or the checks are not available.
 */
export const tryFix = async (graph: Graph, findings: Finding[], action: Action, { findings: earlier, known }: Checked, options: TryOptions): Promise<Outcome> => {
  const { diagramName, ontologies, separation, signal } = options;
  const check = async (proposal: Proposal) => {
    const original = ('fix' in action ? keptEntries : matchEntries)(graph, proposal.after);
    const start = carryOver(graph, proposal.after, original, touchedEntries(graph, proposal, original), known);
    const checked = await checkSchema(proposal.after, start, { ...options, diagramName: proposal.diagramName });
    const { reasons: doubts, followUps } = judgeAll(graph, proposal.after, findings, earlier, checked.findings, original);
    return { proposal, checked, doubts, followUps };
  };

  if ('fix' in action) {
    const after = action.fix.apply(graph);
    const proposal: Proposal = { ...previewChanges(graph, graph, after), after, diagramName, changed: true };
    options.onProposal?.(proposal);
    return { ...await check(proposal), attempts: 1, reasons: [] };
  }

  const { kind, nodes, relationships } = action;
  const prompt = [action.prompt, options.notes].filter(Boolean).join('\n\n');
  const attempts = options.attempts ?? (() => MAX_ATTEMPTS);
  const reasons: string[] = [];
  const discarded = [...(action.discarded ?? [])];
  let best: (Awaited<ReturnType<typeof check>> & { described: string }) | undefined;
  const discard = (reason: string, proposal?: Proposal) => {
    const described = describeAnswer(reason, proposal);
    reasons.push(reason);
    discarded.push(described);
    return described;
  };
  let attempt = 0;
  while (attempt < attempts()) {
    attempt++;
    options.onProposal?.();
    let proposal: Proposal;
    try {
      proposal = await proposeChanges(withDiscarded(prompt, discarded), { kind, graph, diagramName, ontologies, separation, nodes, relationships }, { signal, quiet: true });
    } catch (error) {
      stopIfAborted(signal);
      if (error instanceof InvalidProposal) discard('The answer was not a valid schema.');
      else reasons.push((error as Error).message);
      continue;
    }
    const { unavailable } = proposal;
    const leftOut = unavailable ? [`It chose ontologies that are not available: ${unavailable.join(', ')}.`] : [];
    if (!proposal.changed) {
      discard(['The answer did not change the schema.', ...leftOut].join(' '));
      continue;
    }
    options.onProposal?.(proposal);
    const checked = await check(proposal);
    // What was left out matters only if something is missing
    const result = checked.doubts.length ? { ...checked, doubts: [...checked.doubts, ...leftOut] } : checked;
    if (!result.doubts.length) return { ...result, attempts: attempt, reasons };
    const described = discard(result.doubts.join(' '), proposal);
    // The user may be reading the last one already
    if (!best || result.doubts.length <= best.doubts.length || attempts() < attempt) best = { ...result, described };
  }
  const { described, ...shown } = best ?? { doubts: [], followUps: [], described: undefined };
  return {
    ...shown, attempts: attempt, reasons,
    discarded: described ? [...discarded.filter((answer) => answer !== described), described] : discarded,
  };
};
