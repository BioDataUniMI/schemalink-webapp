import { useEffect, useMemo, useRef, useState } from 'react';
import { isUnnamed } from '../reducers/diagramName';
import { MonitorSummary, MonitoredClass, MonitoredRelationship, SchemaPart, monitorSchema } from '@neo4j-arrows/api';
import { CommandKind, Graph, Node, Relationship } from '@neo4j-arrows/model';
import { operationDenied } from './intelligentOperations';
import { CheckTarget, EntityTarget, Field, Finding, ancestorsOf, inherits, ontologyIds } from './schemaChecks';
import { Concern, concernFindings, contentKey, describeProblem, meaningKey, toConcerns } from './schemaMeaning';
import { fingerprint } from './fingerprint';
import { Fix, addParent, mergeClasses, moveRelationship, ontologyId, removeExamples, removeOntologies, removeRelationship, reverseRelationship } from './schemaFixes';
import { MonitorResults, SchemaMemory, Verdict } from './schemaMemory';

/** good: nothing to improve; improve: could be better; wrong: must be corrected; checking: not known yet. */
export type Status = 'good' | 'improve' | 'wrong' | 'checking';

/** Verdicts of the model by content: moving a class or undoing a change needs no new request. */
export type Verdicts = ReadonlyMap<string, Verdict>;

// Increase it when the checks of the API change: the results that were saved before are not valid any more
const VERSION = 3;
const BATCH = 25;
// Comparing meanings takes more questions
const MEANING_BATCH = 12;
// How long the schema must stay the same before asking the model
const DELAY = 1500;

export const entityKey = (target: CheckTarget) => `${target.kind}|${target.kind === 'schema' ? target.part ?? '' : target.id}`;

const clip = (text: string | undefined, length = 200) => (text ?? '').trim().slice(0, length);

const SCHEMA_PARTS: Record<SchemaPart, string> = {
  name: 'Name',  description: 'Description', entity_guidelines: 'NER guidelines', relation_guidelines: 'RE guidelines',
};

const schemaText = (graph: Graph, part: SchemaPart, name = '') => clip(
  { name: isUnnamed(name) ? '' : name, description: graph.description, entity_guidelines: graph.nerGuidelines, relation_guidelines: graph.reGuidelines }[part], 4000);

/** The texts that the schema should have. Without relationships, it needs no guidelines for them. The name is not in the graph. */
const schemaParts = (graph: Graph, name?: string): SchemaPart[] => {
  if (!graph.nodes.some((node) => clip(node.caption))) return [];
  const relations = !!schemaText(graph, 'relation_guidelines') || graph.relationships.some((r) => !inherits(r) && clip(r.type));
  return [...(name === undefined ? [] : ['name' as const]), 'description', 'entity_guidelines', ...(relations ? ['relation_guidelines' as const] : [])];
};

/** What the model reads about the schema. Entries without a name are errors already, so they are left out. */
export const summarizeSchema = (graph: Graph, schemaName?: string): MonitorSummary => {
  const names = new Map(graph.nodes.map(({ id, caption }) => [id, clip(caption)]));
  const common = (entity: Node | Relationship) => ({
    id: entity.id,
    description: clip(entity.description, 1000),
    ontologies: ontologyIds(entity).slice(0, 50),
    ontology_names: Object.fromEntries((entity.ontologies ?? []).slice(0, 50)
      .flatMap((ontology) => (typeof ontology === 'object' && clip(ontology.name) ? [[ontologyId(ontology), clip(ontology.name, 300)]] : []))),
    examples: (entity.examples ?? []).map((example) => clip(example, 300)).filter(Boolean).slice(0, 50),
    attributes: Object.entries(entity.properties ?? {}).slice(0, 100).map(([name, { range, description }]) =>
      ({ name: clip(name), range: clip(range) || 'string', description: clip(description, 300) })),
  });
  return {
    classes: graph.nodes.filter(({ id }) => names.get(id)).slice(0, 300).map((node) => ({
      ...common(node),
      name: names.get(node.id) as string,
      parents: graph.relationships.filter((r) => inherits(r) && r.fromId === node.id)
        .flatMap(({ toId }) => names.get(toId) || []).slice(0, 50),
    })),
    relationships: graph.relationships
      .filter((r) => !inherits(r) && clip(r.type) && names.get(r.fromId) && names.get(r.toId)).slice(0, 600)
      .map((r) => ({
        ...common(r),
        subject: names.get(r.fromId) as string,
        predicate: clip(r.type),
        object: names.get(r.toId) as string,
        cardinality: `subject ${r.source_minimum_cardinality ?? 0}..${r.source_maximum_cardinality ?? 'N'}, ` +
          `object ${r.target_minimum_cardinality ?? 0}..${r.target_maximum_cardinality ?? 'N'}`,
      })),
    schema_texts: Object.fromEntries(schemaParts(graph, schemaName).map((part) => [part, schemaText(graph, part, schemaName)]).filter(([, text]) => text)),
  };
};

type SchemaText = { id: SchemaPart; text: string; key: string; ignoreKey: string };
/** The texts about the schema. Whether they fit depends on its classes, but one accepted by the user stays accepted. */
const schemaTexts = ({ classes, schema_texts }: MonitorSummary): SchemaText[] =>
  (Object.entries(schema_texts) as [SchemaPart, string][]).map(([id, text]) => ({
    id, text,
    key: fingerprint(JSON.stringify([id, text, classes.map(({ name }) => name).sort()])),
    ignoreKey: fingerprint(JSON.stringify([id, text])),
  }));

/** What the diagram lacks to be excellent. It needs no model. */
const missingParts = (graph: Graph, schemaName?: string): Finding[] => {
  const finding = (entity: Node | Relationship, subject: string, parts: [boolean, Field, CommandKind, string][]): Finding[] => {
    const missing = parts.filter(([applies]) => applies);
    return missing.length ? [{
      severity: 'Warning', subject, fixes: [],
      entity: { kind: 'fromId' in entity ? 'relationship' : 'class', id: entity.id },
      message: `Could be more complete: no ${missing.map(([, name]) => name).join(', no ')}.`,
      operations: missing.map(([, , kind, label]) => ({ kind, label })),
      byField: missing.map(([, name, kind, label]) => ({ field: name, message: `No ${name}.`, operations: [{ kind, label }] })),
    }] : [];
  };
  const caption = (id: string) => graph.nodes.find((node) => node.id === id)?.caption;
  const hasAttributes = ({ properties }: Node) => Object.keys(properties ?? {}).length > 0;
  const named = graph.nodes.some((node) => clip(node.caption));
  const schemaPart = (part: SchemaPart, message: string, kind: CommandKind, label: string): Finding[] =>
    schemaParts(graph, schemaName).includes(part) && !schemaText(graph, part, schemaName) ? [{
      severity: 'Warning', subject: `Schema · ${SCHEMA_PARTS[part]}`, entity: { kind: 'schema', part }, fixes: [],
      operations: [{ kind, label }], message,
    }] : [];
  return [
    ...schemaPart('name', 'The schema has no name yet.', CommandKind.SuggestSchemaName, 'Suggest a name'),
    ...schemaPart('description', 'No description.', CommandKind.AnnotateSchemaDescription, 'Add a description'),
    ...schemaPart('entity_guidelines', 'No guidelines for entities.', CommandKind.GenerateSchemaGuidelines, 'Write the guidelines'),
    ...schemaPart('relation_guidelines', 'No guidelines for relations.', CommandKind.GenerateSchemaGuidelines, 'Write the guidelines'),
    ...(named && !graph.license ? [{
      severity: 'Note' as const, subject: 'Schema', entity: { kind: 'schema' as const }, fixes: [],
      message: 'No license declared. Choose one if you want others to reuse the schema.',
    }] : []),
    ...graph.nodes.filter((node) => clip(node.caption)).flatMap((node) => finding(node, node.caption, [
      [!clip(node.description), 'description', CommandKind.AnnotateClassDescription, 'Add a description'],
      [![node, ...ancestorsOf(node, graph)].some(hasAttributes), 'attributes', CommandKind.AddAttributesToClass, 'Add attributes'],
      [!ontologyIds(node).length, 'ontologies', CommandKind.AnnotateClassOntology, 'Add ontologies'],
    ])),
    ...graph.relationships.filter((r) => !inherits(r) && clip(r.type)).flatMap((r) =>
      finding(r, `${caption(r.fromId)} → ${r.type} → ${caption(r.toId)}`, [
        [!clip(r.description), 'description', CommandKind.AnnotateRelationshipDescription, 'Add a description'],
      ])),
  ];
};

// Problems whose correction leaves nothing to a model
const CERTAIN = new Set(['wrong_direction', 'repeated_relationship', 'same_meaning', 'misplaced_relationship']);

/** The corrections that need no model. */
const certainFixes = (graph: Graph, { issue, entity, related = [], values = [] }: Finding): Fix[] => {
  if (entity.kind === 'schema') return [];
  const entry = [...(entity.kind === 'class' ? graph.nodes : graph.relationships)].find(({ id }) => id === entity.id);
  if (!entry) return [];
  if (issue === 'missing_parent' && 'caption' in entry) {
    const parent = graph.nodes.find(({ id }) => id === related[0]);
    return parent && !ancestorsOf(parent, graph).includes(entry) ? [addParent(entry, parent)] : [];
  }
  if (issue === 'same_meaning' && 'caption' in entry) {
    const other = graph.nodes.find(({ id }) => id === related[0]);
    return other ? mergeClasses(graph, entry, other) : [];
  }
  if (issue === 'wrong_parent' && 'caption' in entry) {
    const links = graph.relationships.filter((r) => inherits(r) && r.fromId === entry.id && (!related.length || related.includes(r.toId)));
    const parent = links.length === 1 && graph.nodes.find(({ id }) => id === links[0].toId);
    return parent ? [removeRelationship(links[0], `Not a kind of ${parent.caption}`)] : [];
  }
  if (issue === 'misplaced_relationship' && 'fromId' in entry) {
    // Which end, and the name of the class
    const [end, name] = values;
    const target = graph.nodes.find(({ caption }) => clip(caption) === name);
    return target ? [moveRelationship(graph, entry, end === 'subject' ? 'fromId' : 'toId', target)] : [];
  }
  if (issue === 'wrong_direction' && 'fromId' in entry) return [reverseRelationship(graph, entry)];
  if ((issue === 'repeated_relationship' || issue === 'implausible') && 'fromId' in entry) return [removeRelationship(entry, 'Delete relationship')];
  if (issue === 'unrelated_ontology' && values.length) return [removeOntologies(entry, values)];
  if (issue === 'wrong_example' && values.length) return [removeExamples(entry, values)];
  return [];
};

/** Add the corrections that need no model, and leave out the operations that they make useless. */
export const withCertainFixes = (graph: Graph) => (finding: Finding): Finding => {
  const fixes = certainFixes(graph, finding);
  if (!fixes.length) return finding;
  if (CERTAIN.has(finding.issue ?? '')) return { ...finding, fixes, operations: [], forModel: false };
  // The parent is already known
  const operations = finding.operations?.filter(({ kind }) => finding.issue !== 'missing_parent' || kind !== CommandKind.AddParentClass);
  return { ...finding, fixes, operations };
};

/** What the monitor reports, and the entries that the model has not checked yet. */
export const monitorFindings = (
  graph: Graph, verdicts: Verdicts, concerns: Concern[] = [], ignored: ReadonlySet<string> = new Set(), schemaName?: string
) => {
  const summary = summarizeSchema(graph, schemaName);
  const { classes, relationships } = summary;
  const pending = new Set<string>();
  const findings = [
    ...classes.map((entry) => ({
      entity: { kind: 'class' as const, id: entry.id }, subject: entry.name, key: contentKey(entry), ignoreKey: contentKey(entry),
    })),
    ...relationships.map((entry) => ({
      entity: { kind: 'relationship' as const, id: entry.id }, key: contentKey(entry), ignoreKey: contentKey(entry),
      subject: `${entry.subject} → ${entry.predicate} → ${entry.object}`,
    })),
    ...schemaTexts(summary).map(({ id, key, ignoreKey }) => ({
      entity: { kind: 'schema' as const, part: id }, subject: `Schema · ${SCHEMA_PARTS[id]}`, key, ignoreKey,
    })),
  ].flatMap(({ entity, subject, key, ignoreKey }): Finding[] => {
    const verdict = ignored.has(ignoreKey) ? null : verdicts.get(key);
    if (verdict === undefined) pending.add(entityKey(entity));
    if (!verdict) return [];
    return [{ ...describeProblem(verdict), subject, entity, fixes: [], forModel: entity.kind !== 'schema', monitorKey: ignoreKey }];
  });
  const meanings = concernFindings(summary, concerns, (key) => ignored.has(key))
    .map(withCertainFixes(graph));
  return { findings: [...findings.map(withCertainFixes(graph)), ...meanings, ...missingParts(graph, schemaName)], pending };
};

/** The status of the texts about the schema, and of every class and relationship. Inheritance has one only if there is a problem. */
export const schemaStatus = (graph: Graph, findings: Finding[], pending: ReadonlySet<string>, schemaName?: string) => {
  const result = new Map<string, Status>();
  const entities: CheckTarget[] = [
    ...schemaParts(graph, schemaName).map((part) => ({ kind: 'schema' as const, part })),
    ...graph.nodes.map(({ id }) => ({ kind: 'class' as const, id })),
    ...graph.relationships.filter((r) => !inherits(r)).map(({ id }) => ({ kind: 'relationship' as const, id })),
  ];
  entities.map(entityKey).forEach((key) => result.set(key, pending.has(key) ? 'checking' : 'good'));
  findings.forEach(({ severity, entity }) => {
    const key = entityKey(entity);
    if (severity === 'Error') result.set(key, 'wrong');
    else if (severity === 'Warning' && result.get(key) !== 'wrong') result.set(key, 'improve');
  });
  return result;
};

const IGNORED = 'schemalink_monitor_ignored';

/** What was ignored in this browser before the memory of the schemas existed. */
const ignoredBefore = (): string[] => {
  try {
    const keys = JSON.parse(localStorage.getItem(IGNORED) ?? '[]');
    return Array.isArray(keys) ? keys.map(fingerprint) : [];
  } catch {
    return [];
  }
};

const storageKey = (username: string) => `schemalink_monitor_${username}`;

/** The choice of the user, which this browser remembers, and why it is not available to them, if so. */
export const useMonitorChoice = (username?: string) => {
  const [denied, setDenied] = useState<string>();
  const [chosen, setChosen] = useState(false);
  useEffect(() => {
    let current = true;
    setDenied(username ? undefined : 'Sign in to monitor the schema. Available from the Gold plan.');
    setChosen(!!username && localStorage.getItem(storageKey(username)) === 'on');
    if (username) operationDenied(username, 'MonitorSchema').then((reason) => current && setDenied(reason));
    return () => { current = false; };
  }, [username]);
  const choose = (on: boolean) => {
    if (!username) return;
    localStorage.setItem(storageKey(username), on ? 'on' : 'off');
    setChosen(on);
  };
  return { active: chosen && denied === '', denied, choose };
};

interface CheckOptions {
  username: string;
  ignored: ReadonlySet<string>;
  signal: AbortSignal;
  onComparing?: (comparing: boolean) => void;
  // All the verdicts, including the new ones
  onVerdicts: (verdicts: Verdicts) => void;
  // Only what is new
  onCompared: (keys: string[], concerns: Concern[]) => void;
}

/** Ask the model about the entries that it does not know yet. */
export const runChecks = async (
  summary: MonitorSummary, known: { verdicts: Verdicts; compared: ReadonlySet<string> },
  { username, ignored, signal, onComparing, onVerdicts, onCompared }: CheckOptions
) => {
  const ask = (targets: Parameters<typeof monitorSchema>[2], meaning: boolean) =>
    monitorSchema(username, summary, targets, meaning, import.meta.env.VITE_OPENAI_MONITOR_ENDPOINT, signal);
  let { verdicts } = known;
  const unknown = <T extends MonitoredClass | MonitoredRelationship>(entries: T[]) =>
    entries.filter((entry) => !verdicts.has(contentKey(entry)) && !ignored.has(contentKey(entry)));
  const classes = unknown(summary.classes);
  const relationships = unknown(summary.relationships);
  const texts = schemaTexts(summary).filter(({ key, ignoreKey }) => !verdicts.has(key) && !ignored.has(ignoreKey));
  for (let start = 0; start < Math.max(classes.length, relationships.length, texts.length); start += BATCH) {
    const targets = [classes, relationships].map((entries) => entries.slice(start, start + BATCH));
    const textTargets = texts.slice(start, start + BATCH);
    const problems = await ask({
      classes: targets[0].map(({ id }) => id), relationships: targets[1].map(({ id }) => id), schema: textTargets.map(({ id }) => id),
    }, false);
    if (signal.aborted) return;
    const next = new Map(verdicts);
    targets.forEach((entries, index) => entries.forEach((entry) => {
      const kind = index === 0 ? 'class' : 'relationship';
      next.set(contentKey(entry), problems.find((problem) => problem.kind === kind && problem.id === entry.id) ?? null);
    }));
    textTargets.forEach(({ id, key }) =>
      next.set(key, problems.find((problem) => problem.kind === 'schema' && problem.id === id) ?? null));
    verdicts = next;
    onVerdicts(next);
  }
  // Then how each entry fits the others, which takes longer
  const targets = [summary.classes, summary.relationships].map((entries: (MonitoredClass | MonitoredRelationship)[]) =>
    entries.filter((entry) => !known.compared.has(meaningKey(entry))));
  onComparing?.(targets.some(({ length }) => length > 0));
  for (let start = 0; start < Math.max(...targets.map(({ length }) => length)); start += MEANING_BATCH) {
    const [some, links] = targets.map((entries) => entries.slice(start, start + MEANING_BATCH));
    const problems = await ask({ classes: some.map(({ id }) => id), relationships: links.map(({ id }) => id) }, true);
    if (signal.aborted) return;
    onCompared([...some, ...links].map(meaningKey), toConcerns(problems, summary));
  }
  onComparing?.(false);
};

/** Ask the model about what changed, once the user has stopped editing. */
export const useSchemaMonitor = (graph: Graph, active: boolean, username: string | undefined, memory: SchemaMemory, schemaName?: string) => {
  const [verdicts, setVerdicts] = useState<Verdicts>(new Map());
  const [concerns, setConcerns] = useState<Concern[]>([]);
  const [before] = useState(ignoredBefore);
  const [comparing, setComparing] = useState(false);
  // Increased when an entry could need a check, although nothing changed
  const [again, setAgain] = useState(0);
  const compared = useRef(new Set<string>());
  const [error, setError] = useState('');
  const checked = useRef<Verdicts>(verdicts);
  const { ready, results, settled, key: memoryKey, saveResults } = memory;
  const ignored = useMemo(() => new Set([...before, ...settled]), [before, settled]);
  const accepted = useRef(ignored);
  accepted.current = ignored;
  const summary = useMemo(() => (active ? summarizeSchema(graph, schemaName) : undefined), [graph, active, schemaName]);
  // The same while only positions and styles change
  const content = useMemo(() => JSON.stringify(summary), [summary]);

  // Start from what was found the last time. This effect must come before the one that asks the model.
  useEffect(() => {
    if (!ready || results?.version !== VERSION) return;
    checked.current = new Map([...Object.entries(results.verdicts), ...checked.current]);
    setVerdicts(checked.current);
    results.compared.forEach((key) => compared.current.add(key));
    setConcerns((current) => [...current, ...results.concerns]);
    // Only when a schema is opened: afterwards the results come from here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, memoryKey]);

  // Remember what is about the current entries
  useEffect(() => {
    if (!summary || !ready) return;
    const entries = [...summary.classes, ...summary.relationships];
    const contents = new Set(entries.map(meaningKey));
    const keys = [...entries.map(contentKey), ...schemaTexts(summary).map(({ key }) => key)];
    const next: MonitorResults = {
      version: VERSION,
      verdicts: Object.fromEntries(keys.flatMap((key) => {
        const verdict = verdicts.get(key);
        return verdict === undefined ? [] : [[key, verdict]];
      })),
      compared: [...contents].filter((key) => compared.current.has(key)),
      concerns: Array.from(new Map(concerns.filter(({ content }) => contents.has(content)).map((item) => [JSON.stringify(item), item])).values()),
    };
    if (!Object.keys(next.verdicts).length || JSON.stringify(next) === JSON.stringify(results)) return;
    saveResults(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, ready, memoryKey, verdicts, concerns, saveResults]);

  useEffect(() => {
    if (!summary || !username || !ready) return;
    const controller = new AbortController();
    const check = async () => {
      setError('');
      await runChecks(summary, { verdicts: checked.current, compared: compared.current }, {
        username, ignored: accepted.current, signal: controller.signal, onComparing: setComparing,
        onVerdicts: (next) => {
          checked.current = next;
          setVerdicts(next);
        },
        onCompared: (keys, found) => {
          keys.forEach((key) => compared.current.add(key));
          setConcerns((current) => [...current, ...found]);
        },
      });
    };
    const timer = window.setTimeout(() => check().catch((reason) => {
      if (controller.signal.aborted) return;
      setComparing(false);
      setError(reason instanceof Error ? reason.message : 'The monitor is unavailable.');
    }), DELAY);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, username, ready, memoryKey, again]);

  // An entry that was ignored when the schema was opened has never been checked
  const undone = useRef(ignored);
  useEffect(() => {
    if ([...undone.current].some((key) => !ignored.has(key))) setAgain((count) => count + 1);
    undone.current = ignored;
  }, [ignored]);

  /** What is known now, to check a copy of the schema without starting again. */
  const known = () => ({ verdicts: checked.current, concerns, compared: compared.current as ReadonlySet<string> });

  /** Add what someone else has already asked the model. */
  const learn = (more: { verdicts: Verdicts; compared: ReadonlySet<string>; concerns: Concern[] }) => {
    checked.current = new Map([...checked.current, ...more.verdicts]);
    setVerdicts(checked.current);
    more.compared.forEach((key) => compared.current.add(key));
    setConcerns((current) => Array.from(new Map([...current, ...more.concerns].map((item) => [JSON.stringify(item), item])).values()));
  };

  return { verdicts, concerns, ignored, known, learn, comparing: active && comparing, error };
};
