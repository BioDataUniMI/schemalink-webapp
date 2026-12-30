import { CommandKind, Graph } from '@neo4j-arrows/model';
import { fingerprint } from './fingerprint';
import { defaultPrompt, selectedEntries, solvingRequest } from './intelligentOperations';
import { CheckTarget, Finding } from './schemaChecks';
import { ISSUE_TITLES } from './schemaMeaning';
import { Proposal } from './schemaProposal';
import { Action, Checked, DIRECT, Known, Outcome, TryOptions, checkSchema, keyOf, matchEntries, tryFix } from './tryFix';

// More classes in a request make the answers worse
const MAX_TOGETHER = 8;

/** Some problems that the user solves together, with one decision. */
export interface PlanStep {
  title: string;
  findings: Finding[];
  // One for each finding: they recognize the problems in another plan
  keys: string[];
  // Set if it covers more entries: the operation that changes them all
  together?: { kind: CommandKind; label: string };
}

/** A step with its proposal, waiting for the user. */
export interface PreparedStep {
  // The schema that it starts from
  graph: Graph;
  step: PlanStep;
  // The ways to solve it that the user can choose from
  actions: Action[];
  // The one behind the proposal
  chosen?: Action;
  // Without what is known of its result, the checks are not over
  outcome?: Outcome;
  // Set if another request found nothing: the proposal is still the one before
  unimproved?: string;
  checked: Checked;
  // The titles of the next steps, as far as it is known now
  ahead: string[];
}

export type Progress = { title?: string; ahead: number };

// First which classes exist, then how they are connected, what they contain and how they are described
const ORDER = [
  'error', 'same_meaning', 'only_a_value', 'single_instance', 'unclear_name', 'missing_class', 'wrong_parent', 'missing_parent',
  'wrong_direction', 'implausible', 'repeated_relationship', 'hidden_relationship', 'missing_relationship', 'isolated',
  'misplaced_attribute', 'repeated_attribute', 'wrong_attribute_type', 'missing_attribute', 'attributes', 'wrong_cardinality', 'cardinality',
  'wrong_description', 'vague_description', 'description', 'unrelated_ontology', 'ontologies', 'wrong_example', 'examples', 'other', 'schema',
];

const rank = ({ entity, issue, severity, field, message }: Finding) => {
  const kind = entity.kind === 'schema' ? 'schema' : issue ?? (severity === 'Error' ? 'error' : message.startsWith('Isolated') ? 'isolated' : field ?? 'other');
  const index = ORDER.indexOf(kind);
  return index < 0 ? ORDER.indexOf('other') : index;
};

// The same operation for more entries at once
const TOGETHER: Partial<Record<CommandKind, { kind: CommandKind; label: string }>> = {
  [CommandKind.AnnotateClassDescription]: { kind: CommandKind.AnnotateSubschemaDescription, label: 'Add descriptions' },
  [CommandKind.AnnotateRelationshipDescription]: { kind: CommandKind.AnnotateSubschemaDescription, label: 'Add descriptions' },
  [CommandKind.FixClassDescription]: { kind: CommandKind.FixClassesAndAssociationsDescription, label: 'Rewrite the descriptions' },
  [CommandKind.FixRelationshipDescription]: { kind: CommandKind.FixClassesAndAssociationsDescription, label: 'Rewrite the descriptions' },
  [CommandKind.AnnotateClassOntology]: { kind: CommandKind.AnnotateSubschemaOntology, label: 'Add ontologies' },
  [CommandKind.FixRelationshipCardinality]: { kind: CommandKind.FixSubschemaCardinalities, label: 'Fix the cardinalities' },
  [CommandKind.GenerateSchemaGuidelines]: { kind: CommandKind.GenerateSchemaGuidelines, label: 'Write the guidelines' },
};

/** The same problem, also after the ids and the details of its entries have changed. */
export const planKey = (graph: Graph, { issue, subject, entity, field, message, related = [], values = [] }: Finding) => {
  const names = related.map((id) => (entity.kind === 'class' ? graph.nodes.find((node) => node.id === id)?.caption : id) ?? '');
  // Two classes that mean the same are one problem from both sides
  const entries = issue === 'same_meaning' ? [subject, ...names].sort() : [subject, ...(entity.kind === 'class' ? names.sort() : [])];
  return fingerprint(JSON.stringify(['plan', issue ?? [field, message], entries, [...values].sort()]));
};

const sameEntry = (a: CheckTarget, b: CheckTarget) => a.kind !== 'schema' && b.kind !== 'schema' && a.kind === b.kind && a.id === b.id;

/** All the errors and warnings as steps, in the order to solve them, without the problems that the user has already decided about. */
export const planSteps = (graph: Graph, findings: Finding[], decided: ReadonlySet<string>): PlanStep[] => {
  const parts = findings.filter(({ severity }) => severity !== 'Note')
    .flatMap(({ byField, ...finding }): Finding[] => (byField ? byField.map((part) => ({ ...finding, ...part })) : [finding]))
    // An instance is not a kind of its class
    .filter(({ issue, entity }) => issue !== 'missing_parent' || !findings.some((other) => other.issue === 'single_instance' && sameEntry(entity, other.entity)));
  const problems = [...new Map(parts.map((finding) => [planKey(graph, finding), finding] as const).reverse())].reverse()
    .filter(([key]) => !decided.has(key))
    .map(([key, finding], index) => ({ key, finding, index, order: rank(finding) }))
    .sort((a, b) => a.order - b.order || a.index - b.index);

  const steps: PlanStep[] = [];
  problems.forEach(({ key, finding }) => {
    const kind = finding.operations?.[0]?.kind;
    const together = kind === undefined || finding.fixes.length ? undefined : TOGETHER[kind];
    const open = together && steps.find((step) => step.together?.kind === together.kind && step.findings.length < MAX_TOGETHER);
    if (open) {
      open.findings.push(finding);
      open.keys.push(key);
    } else {
      steps.push({ title: finding.subject, findings: [finding], keys: [key], together });
    }
  });
  return steps.map((step) => {
    const { findings: [first, ...others], together } = step;
    const what = together && others.length ? together.label : first.operations?.[0] && !first.issue ? first.operations[0].label
      : ISSUE_TITLES[first.issue ?? ''] ?? first.message.split('.')[0];
    const names = step.findings.map(({ subject }) => subject);
    return {
      ...step, together: others.length ? together : undefined,
      title: `${what}: ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}`,
    };
  });
};

const problemList = (findings: Finding[]) => findings.map(({ subject, message }) => `- ${subject}: ${message}`).join('\n');

/** The ways to solve a step. The first one is what the plan proposes. */
export const stepActions = (graph: Graph, { findings, together }: PlanStep): Action[] => {
  const [finding] = findings;
  if (together) {
    const ids = findings.flatMap(({ entity }) => (entity.kind === 'schema' ? [] : [keyOf(entity.kind, entity.id)]));
    const nodes = graph.nodes.filter(({ id }) => ids.includes(keyOf('class', id)));
    const relationships = graph.relationships.filter(({ id }) => ids.includes(keyOf('relationship', id)));
    const found = findings.some(({ monitorKey }) => monitorKey) ? `\n\nThese are the problems to solve:\n${problemList(findings)}` : '';
    return [{ ...together, prompt: defaultPrompt(together.kind, graph, nodes, relationships) + found, nodes, relationships }];
  }
  const { fixes, operations = [], forModel, issue } = finding;
  const kinds = operations.length || !forModel ? operations : [{ kind: CommandKind.FixInconsistencies, label: 'Fix with AI' }];
  const certain = fixes.map((fix) => ({ label: fix.label, fix }));
  const asked = kinds.map(({ kind, label }) => {
    const { prompt, nodes, relationships } = solvingRequest(graph, finding, kind);
    return { kind, label, prompt, nodes, relationships };
  });
  return DIRECT.has(issue ?? '') ? [...certain, ...asked] : [...asked, ...certain];
};

/** What the user would prefer, in their own words. */
export const customAction = (graph: Graph, { findings }: PlanStep, text: string): Action => {
  const { nodes, relationships } = findings.reduce((all, { entity, related }) => {
    const some = selectedEntries(graph, entity, related);
    return { nodes: [...new Set([...all.nodes, ...some.nodes])], relationships: [...new Set([...all.relationships, ...some.relationships])] };
  }, { nodes: [], relationships: [] } as ReturnType<typeof selectedEntries>);
  return {
    kind: CommandKind.OpenGPTDialog, label: 'Your request', nodes, relationships,
    prompt: `The schema has these problems:\n${problemList(findings)}\n\nSolve them as the user asks: ${text}`,
  };
};

/** The same request again, telling what was wrong with the answers so far, first of all with the one that the user sees. */
export const retryAction = ({ chosen, outcome }: PreparedStep): Action | undefined =>
  (chosen && 'prompt' in chosen && outcome?.discarded?.length
    ? { ...chosen, discarded: outcome.discarded, because: outcome.doubts.length ? outcome.doubts : outcome.reasons.slice(-1) }
    : undefined);

/** Ask again for a better proposal. Without one, the last proposal stays. */
export const improveStep = async (prepared: PreparedStep, options: TryOptions, onUnchecked?: (step?: PreparedStep) => void): Promise<PreparedStep> => {
  const { outcome } = prepared;
  const next = await proposeStep({ ...prepared, unimproved: undefined }, retryAction(prepared), options, onUnchecked);
  if (!outcome?.proposal) return next;
  const { proposal, reasons, discarded } = next.outcome ?? { reasons: [] };
  const isSame = !!proposal && contentOf(proposal.after) === contentOf(outcome.proposal.after) && proposal.diagramName === outcome.proposal.diagramName;
  if (proposal && !isSame) return next;
  return { ...prepared, unimproved: isSame ? 'The model gave the same answer again. You can tell it what you would prefer.' : reasons[reasons.length - 1] ?? '', outcome: { ...outcome, discarded: discarded ?? outcome.discarded } };
};

/** Propose a correction for a step. */
export const proposeStep = async (
  prepared: Pick<PreparedStep, 'graph' | 'step' | 'actions' | 'checked' | 'ahead' | 'unimproved'>, chosen: Action | undefined, options: TryOptions,
  onUnchecked?: (step?: PreparedStep) => void
): Promise<PreparedStep> => {
  const { graph, step: { findings }, checked } = prepared;
  const onProposal = (proposal?: Proposal) => onUnchecked?.(proposal && { ...prepared, chosen, outcome: { proposal, doubts: [], followUps: [], attempts: 1, reasons: [] } });
  return { ...prepared, chosen, outcome: chosen && await tryFix(graph, findings, chosen, checked, { ...options, onProposal }) };
};

/** Check the schema and propose the next step. Without problems, there is none. */
export const prepareStep = async (
  graph: Graph, known: Known, decided: ReadonlySet<string>, options: TryOptions, onProgress: (progress: Progress) => void,
  onUnchecked?: (step?: PreparedStep) => void
): Promise<PreparedStep | undefined> => {
  const checked = await checkSchema(graph, known, options);
  const [step, ...next] = planSteps(graph, checked.findings, decided);
  if (!step) return undefined;
  const ahead = next.map(({ title }) => title);
  onProgress({ title: step.title, ahead: ahead.length });
  const actions = stepActions(graph, step);
  return proposeStep({ graph, step, actions, checked, ahead }, actions[0], options, onUnchecked);
};

/** Indexes of the proposed changes that the problems do not explain. */
export const unrelatedChanges = ({ graph, step: { findings }, outcome }: PreparedStep): ReadonlySet<number> => {
  const { after, changes } = outcome?.proposal ?? { after: graph, changes: [] };
  const ends = new Set<string>();
  const involved = new Set(findings.flatMap(({ entity, related = [] }) =>
    (entity.kind === 'schema' ? [] : [entity.id, ...related].map((id) => keyOf(entity.kind, id)))));
  // A relationship can be replaced by another one between the same classes
  graph.relationships.filter(({ id }) => involved.has(keyOf('relationship', id)))
    .forEach(({ fromId, toId }) => [fromId, toId].forEach((id) => ends.add(keyOf('class', id))));
  // These problems need something new
  const adds = findings.some(({ issue, message }) => /^missing_|^hidden_|^single_|^only_/.test(issue ?? '') || message.startsWith('Isolated'));
  const original = matchEntries(graph, after);
  return new Set(changes.flatMap(({ entity: kind, status, beforeId, afterId }, index) => {
    if (beforeId && involved.has(keyOf(kind, beforeId))) return [];
    if (kind === 'class') return status === 'added' && adds ? [] : [index];
    const schema = status === 'removed' ? graph : after;
    const link = schema.relationships.find(({ id }) => id === (status === 'removed' ? beforeId : afterId));
    const isInvolved = (id: string, among: ReadonlySet<string>) => among.has((schema === graph ? keyOf('class', id) : original.get(keyOf('class', id))) ?? '');
    return status !== 'modified' && link && 
      ([link.fromId, link.toId].some((id) => isInvolved(id, involved)) || [link.fromId, link.toId].every((id) => isInvolved(id, ends))) ? [] : [index];
  }));
};

/** What the schema says, without where and how it is drawn. */
export const contentOf = ({ nodes, relationships, style, ...schema }: Graph) =>
  JSON.stringify([schema, nodes.map(({ position, style: look, ...node }) => node), relationships.map(({ style: look, ...link }) => link)]);

/** Draw a schema as another version of it is drawn now. */
export const keepPlaces = (present: Graph, after: Graph): Graph => {
  const original = matchEntries(present, after);
  const nodes = new Map(present.nodes.map((node) => [keyOf('class', node.id), node]));
  const links = new Map(present.relationships.map((link) => [keyOf('relationship', link.id), link]));
  return {
    ...after, style: present.style,
    nodes: after.nodes.map((node) => {
      const source = nodes.get(original.get(keyOf('class', node.id)) ?? '');
      return source ? { ...node, position: source.position, style: source.style } : node;
    }),
    relationships: after.relationships.map((link) => {
      const source = links.get(original.get(keyOf('relationship', link.id)) ?? '');
      return source ? { ...link, style: source.style } : link;
    }),
  };
};
