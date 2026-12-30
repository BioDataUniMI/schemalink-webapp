import { MonitorProblem, MonitorSummary, MonitoredClass, MonitoredRelationship } from '@neo4j-arrows/api';
import { CommandKind } from '@neo4j-arrows/model';
import { fingerprint } from './fingerprint';
import { Field, Finding } from './schemaChecks';

/** Title of each problem that a model can report. The reason follows it. */
export const ISSUE_TITLES: Record<string, string> = {
  unclear_name: 'The name is not clear',
  wrong_description: 'The description does not match',
  vague_description: 'The description is vague',
  misplaced_attribute: 'An attribute does not belong here',
  wrong_attribute_type: 'An attribute has an unsuitable type',
  missing_attribute: 'An attribute is missing',
  hidden_relationship: 'An attribute could be a relationship',
  wrong_parent: 'The parent class does not fit',
  missing_parent: 'An inheritance is missing',
  common_parent: 'These classes need a common parent',
  misplaced_relationship: 'The relationship belongs to another class',
  separate_part: 'A part of the schema is separate',
  same_meaning: 'Two classes mean the same',
  single_instance: 'This is not a category',
  only_a_value: 'This could be an attribute',
  unrelated_ontology: 'An ontology does not fit',
  wrong_example: 'An example does not fit',
  missing_relationship: 'A relationship is missing',
  missing_class: 'A class is missing',
  wrong_direction: 'The direction looks reversed',
  implausible: 'The relationship does not make sense',
  repeated_relationship: 'The relationship repeats another one',
  wrong_cardinality: 'The cardinality does not fit',
  placeholder_guidelines: 'The text gives no instructions',
  unrelated_name: 'The name does not match the classes',
  unrelated_guidelines: 'The guidelines do not match the classes',
};

const ISSUE_FIELDS: Record<string, Field> = {
  unclear_name: 'name', wrong_direction: 'name', implausible: 'name', misplaced_relationship: 'name',
  wrong_description: 'description', vague_description: 'description',
  misplaced_attribute: 'attributes', wrong_attribute_type: 'attributes', missing_attribute: 'attributes', hidden_relationship: 'attributes',
  unrelated_ontology: 'ontologies', wrong_example: 'examples', wrong_cardinality: 'cardinality',
};

const OPERATION_LABELS: Partial<Record<keyof typeof CommandKind, string>> = {
  FixInconsistencies: 'Fix with AI',
  FixClassName: 'Suggest a name',
  FixClassDescription: 'Rewrite the description',
  FixClassAttributesType: 'Fix the types',
  FixClassOntology: 'Choose better ontologies',
  FixClassExample: 'Replace the examples',
  AddAttributesToClass: 'Add attributes',
  AddParentClass: 'Add a parent class',
  AddClassAssociatedToClass: 'Add a linked class',
  MergeEquivalentClasses: 'Merge the classes',
  ExtractSuperclass: 'Create the parent class',
  SuggestRelationships: 'Suggest relationships',
  FixRelationshipName: 'Suggest a name',
  FixRelationshipDescription: 'Rewrite the description',
  FixRelationshipCardinality: 'Fix the cardinality',
  SuggestSchemaName: 'Suggest a name',
  AnnotateSchemaDescription: 'Rewrite the description',
  GenerateSchemaGuidelines: 'Rewrite the guidelines',
};

// What the general correction does for each problem
const CORRECTION_LABELS: Record<string, string> = {
  misplaced_attribute: 'Move the attribute', hidden_relationship: 'Turn it into a relationship', only_a_value: 'Turn it into an attribute',
  wrong_parent: 'Correct the parent', implausible: 'Correct the relationship', common_parent: 'Create the parent class',
};

/** The general correction only if no operation is made for the problem. */
const bestOperations = (issue: string, operations: string[]) => {
  // A new relationship alone would leave the attribute
  if (issue === 'hidden_relationship') return ['FixInconsistencies'];
  const specific = operations.filter((name) => name !== 'FixInconsistencies');
  return specific.length ? specific : operations;
};

const SEVERITIES = { red: 'Error', yellow: 'Warning', note: 'Note' } as const;

export const describeProblem = (
  { status, issue, reason, operation, operations = [operation] }: Pick<MonitorProblem, 'status' | 'issue' | 'reason' | 'operation' | 'operations'>
): Pick<Finding, 'issue' | 'severity' | 'field' | 'message' | 'operations'> => {
  const title = ISSUE_TITLES[issue] ?? 'This could be better';
  return {
    issue,
    severity: SEVERITIES[status] ?? 'Warning',
    field: ISSUE_FIELDS[issue],
    message: reason ? `${title}. ${reason}` : `${title}.`,
    operations: bestOperations(issue, operations).flatMap((name) => {
      const kind = CommandKind[name as keyof typeof CommandKind];
      return kind === undefined ? [] : [{ kind, label: (name === 'FixInconsistencies' && CORRECTION_LABELS[issue]) || (OPERATION_LABELS[name as keyof typeof CommandKind] ?? 'Fix with AI') }];
    }),
  };
};

type Entry = MonitoredClass | MonitoredRelationship;

/** What the first checks read. The keys of the problems that the user ignores depend on it. */
export const contentKey = (entry: Entry) => {
  const { id, ontology_names, examples, cardinality, ...content } = entry as MonitoredClass & MonitoredRelationship;
  return fingerprint(JSON.stringify(content));
};

/** Everything that the model knows of an entry. */
export const meaningKey = ({ id, ...content }: Entry) => fingerprint(JSON.stringify(content));

export const entryName = (entry: Entry) =>
  'name' in entry ? entry.name : `${entry.subject} → ${entry.predicate} → ${entry.object}`;

/** A problem found by comparing entries. They are identified by content, because an applied operation changes the ids. */
export interface Concern {
  problem: MonitorProblem;
  // Fingerprint and name of the entry
  content: string;
  name: string;
  related: string[];
}

const entriesOf = ({ classes, relationships }: MonitorSummary, kind: MonitorProblem['kind']): Entry[] =>
  kind === 'class' ? classes : relationships;

export const toConcerns = (problems: MonitorProblem[], summary: MonitorSummary): Concern[] =>
  problems.flatMap((problem) => {
    const entries = entriesOf(summary, problem.kind);
    const entry = entries.find(({ id }) => id === problem.id);
    return entry ? [{
      problem, content: meaningKey(entry), name: entryName(entry),
      related: entries.filter(({ id }) => problem.related?.includes(id)).map(entryName),
    }] : [];
  });

/** A relationship to move does not need another correction of its ends, nor a class two suggestions of the same parent. */
export const joinConcerns = (structure: Concern[], found: Concern[]): Concern[] => {
  const moved = new Set(structure.filter(({ problem }) => problem.issue === 'misplaced_relationship').map(({ problem }) => problem.id));
  const isSame = ({ problem: { issue, id, related } }: Concern) => issue === 'missing_parent' && structure.some(({ problem }) =>
    problem.issue === issue && problem.id === id && problem.related?.[0] === related?.[0]);
  return [...structure, ...found.filter((concern) => {
    const { issue, id } = concern.problem;
    return !isSame(concern) && !(['wrong_direction', 'implausible'].includes(issue) && moved.has(id));
  })];
};

/** Two classes that mean the same are the same concern from both sides. */
export const concernKey = ({ problem: { kind, issue, reason }, name, related }: Concern) =>
  fingerprint(JSON.stringify(['meaning', kind, issue, ...(['same_meaning', 'separate_part'].includes(issue) ? [name, ...related].sort() : [name, ...related, reason])]));

const linked = ({ relationships }: MonitorSummary, a: string, b: string) => relationships.some(({ subject, object }) =>
  (subject === a && object === b) || (subject === b && object === a));

/** Whether relationships and inheritance lead from a class to another one. */
const isConnected = ({ classes, relationships }: MonitorSummary, from: string, to: string) => {
  const links = [...relationships.map(({ subject, object }) => [subject, object]), ...classes.flatMap(({ name, parents }) => parents.map((parent) => [name, parent]))];
  const near = new Map<string, string[]>();
  links.forEach(([a, b]) => {
    near.set(a, [...(near.get(a) ?? []), b]);
    near.set(b, [...(near.get(b) ?? []), a]);
  });
  const seen = new Set([from]);
  // The set grows while it is read
  for (const name of seen) near.get(name)?.forEach((other) => seen.add(other));
  return seen.has(to);
};

/** The concerns that still hold: none of their entries has changed or disappeared. */
export const concernFindings = (summary: MonitorSummary, concerns: Concern[], ignored: (key: string) => boolean): Finding[] => {
  const seen = new Set<string>();
  if (!concerns.length) return [];
  const byContent = Object.fromEntries((['class', 'relationship'] as const).map((kind) =>
    [kind, new Map(entriesOf(summary, kind).map((entry) => [meaningKey(entry), entry]))]));
  return concerns.flatMap((concern): Finding[] => {
    const { problem, content, related } = concern;
    const key = concernKey(concern);
    if (problem.kind === 'schema' || seen.has(key) || ignored(key)) return [];
    const entries = entriesOf(summary, problem.kind);
    const entry = byContent[problem.kind].get(content);
    const others = related.flatMap((name) => entries.find((item) => item.id !== entry?.id && entryName(item) === name) ?? []);
    if (!entry || others.length < related.length) return [];
    if (problem.issue === 'missing_relationship' && related.some((name) => linked(summary, entryName(entry), name))) return [];
    if (problem.issue === 'separate_part' && related.some((name) => isConnected(summary, entryName(entry), name))) return [];
    seen.add(key);
    const described = describeProblem(problem);
    return [{
      ...described, subject: entryName(entry), entity: { kind: problem.kind, id: entry.id }, fixes: [],
      related: others.map(({ id }) => id), values: problem.values ?? [], forModel: described.severity !== 'Note', monitorKey: key,
    }];
  });
};
