import { SchemaPart } from '@neo4j-arrows/api';
import { Attribute, CommandKind, Graph, Node, Ontology, Relationship, RelationshipType, RequiredType } from '@neo4j-arrows/model';
import { toAttributeName, toClassName } from '@neo4j-arrows/linkml';
import {
  Fix,
  addIdentifier,
  keepIdentifier,
  makeSingleValue,
  ontologyId,
  removeAttributes,
  removeClass,
  removeConstraints,
  removeOntologies,
  removeRelationship,
  removeUnnamedAttributes,
  renameClass,
  renameRepeatedAttributes,
  repairCardinality,
  toPlainInheritance,
} from './schemaFixes';

export type CheckTarget = { kind: 'schema'; part?: SchemaPart } | { kind: 'class' | 'relationship'; id: string };
export type EntityTarget = Exclude<CheckTarget, { kind: 'schema' }>;
/** A Note is advice: it is listed in the report but not marked on the diagram. */
export type Severity = 'Error' | 'Warning' | 'Note';
/** The box of the inspector that a finding is about. */
export type Field = 'name' | 'description' | 'attributes' | 'ontologies' | 'examples' | 'cardinality';
export interface Finding {
  // The kind of problem, if a model found it or a plan can solve it
  issue?: string;
  // Without it, the finding is about the whole entry
  field?: Field;
  severity: Severity;
  subject: string;
  message: string;
  entity: CheckTarget;
  fixes: Fix[];
  // Whether a model can solve it. LinkML cannot express the others, so the model would not see them.
  forModel?: boolean;
  // Ids of the other entries of the same kind that it involves
  related?: string[];
  // The ontologies, examples or attributes that it is about, if a model found it
  values?: string[];
  // Intelligent operations on this entity that can solve it
  operations?: { kind: CommandKind; label: string }[];
  // The same finding for each field, if it is about more of them
  byField?: Pick<Finding, 'field' | 'message' | 'operations'>[];
  // Set if the model that watches the schema found it, so it can be mistaken: the key to ignore it
  monitorKey?: string;
}

export const inherits = (r: Relationship) =>
  r.relationshipType === RelationshipType.INHERITANCE ||
  r.relationshipType === RelationshipType.EXCLUSIVE_INHERITANCE;

// The checks below are shared with the inspector, so that both show the same problems.

export const EXCLUSIVE_INHERITANCE_MESSAGE =
  'Exclusive inheritance requires at least two child relationships pointing to the same parent';

export const isLoneExclusiveInheritance = (relationship: Relationship, relationships: Relationship[]) =>
  relationship.relationshipType === RelationshipType.EXCLUSIVE_INHERITANCE &&
  relationships.filter((r) =>
    r.relationshipType === RelationshipType.EXCLUSIVE_INHERITANCE && r.toId === relationship.toId
  ).length < 2;

export const ONTOLOGY_NAME_MESSAGE = 'The selected ontologies do not contain the current relationship name';

/** Names of the relationships that these ontologies define. */
export const ontologyRelationshipNames = (ids: string[], ontologies: Ontology[]) => Array.from(new Set(
  ids.flatMap((id) => (ontologies.find((ontology) => ontology.id === id)?.properties ?? [])
    .filter((name) => typeof name === 'string'))
));

export const isNameOutsideOntologies = (name: string | undefined, ids: string[], ontologies: Ontology[]) =>
  !!name && ids.length > 0 &&
  !ontologyRelationshipNames(ids, ontologies).some((known) => known.toLowerCase() === name.toLowerCase());

// Imported schemas can have ids instead of ontologies
export const ontologyIds = (entity: Node | Relationship) =>
  (entity.ontologies ?? []).map(ontologyId);

type SharedOntologies = { ancestor: Node; ids: string[] };

/** The ancestors of a class, at any distance. Nearest first. */
export function ancestorsOf(child: Node, graph: Graph): Node[] {
  const seen = new Set([child.id]);
  const queue = [child.id];
  const ancestors: Node[] = [];
  for (const current of queue) {
    for (const r of graph.relationships) {
      if (!inherits(r) || r.fromId !== current || seen.has(r.toId)) continue;
      seen.add(r.toId);
      queue.push(r.toId);
      const ancestor = graph.nodes.find((n) => n.id === r.toId);
      if (ancestor) ancestors.push(ancestor);
    }
  }
  return ancestors;
}

/** The ancestors of a class that have some of its ontologies. */
export function ancestorsWithSameOntologies(child: Node, graph: Graph): SharedOntologies[] {
  const childIds = new Set(ontologyIds(child));
  if (!childIds.size) return [];
  return ancestorsOf(child, graph)
    .map((ancestor) => ({ ancestor, ids: Array.from(new Set(ontologyIds(ancestor))).filter((id) => childIds.has(id)) }))
    .filter(({ ids }) => ids.length);
}

type RepeatedAttributes = { ancestor: Node; names: string[] };

/** What an attribute states, besides its description: the type, how many values, and whether it is required, optional or an identifier. */
const definition = (entity: Node, name: string) => {
  const { range, requiredType, collectionType, dimensions, unique }: Attribute = entity.properties[name];
  const constraints = (entity.constraints ?? []).flatMap((constraint) => {
    if (!('on' in constraint) || constraint.on !== name) return [];
    const { on, ...rest } = constraint;
    return [JSON.stringify(Object.entries(rest).sort())];
  });
  return JSON.stringify([range || 'string', requiredType ?? RequiredType.OPTIONAL, collectionType ?? null, dimensions ?? null, !!unique, constraints.sort()]);
};

/** The attributes that a class would have anyway, because it inherits the same ones. A redefinition that changes something is not a repetition. */
export function attributesRepeatedFromAncestors(child: Node, graph: Graph): RepeatedAttributes[] {
  const names = Object.keys(child.properties ?? {}).filter((name) => toAttributeName(name));
  if (!names.length) return [];
  const ancestors = ancestorsOf(child, graph).map((ancestor) => ({ ancestor, above: ancestorsOf(ancestor, graph) }))
    // In a cycle, each class would repeat the other
    .filter(({ above }) => !above.includes(child));
  const repeated = new Map<Node, string[]>();
  for (const name of names) {
    const holders = ancestors.flatMap(({ ancestor, above }) => {
      const same = Object.keys(ancestor.properties ?? {}).find((other) => toAttributeName(other) === toAttributeName(name));
      return same === undefined ? [] : [{ ancestor, above, same }];
    });
    // A nearer class can redefine the attribute of a farther one
    const inherited = holders.filter(({ ancestor }) => !holders.some(({ above }) => above.includes(ancestor)));
    if (!inherited.length || inherited.some(({ ancestor, same }) => definition(ancestor, same) !== definition(child, name))) continue;
    const [{ ancestor }] = inherited;
    repeated.set(ancestor, [...(repeated.get(ancestor) ?? []), name]);
  }
  return [...repeated].map(([ancestor, own]) => ({ ancestor, names: own }));
}

const listAncestors = (items: { ancestor: Node; values: string[] }[]) =>
  (items.length > 1 ? 'classes ' : 'class ') +
  items.map(({ ancestor, values }) => `"${ancestor.caption.trim() || '#' + ancestor.id}" (${values.join(', ')})`).join(', ');

export const sharedOntologiesMessage = (shared: SharedOntologies[]) =>
  'This class has the same ontology annotation as its ancestor ' + listAncestors(shared.map(({ ancestor, ids }) => ({ ancestor, values: ids })));

const repeatedAttributesMessage = (repeated: RepeatedAttributes[]) =>
  'This class repeats attributes that it already inherits from its ancestor ' + listAncestors(repeated.map(({ ancestor, names }) => ({ ancestor, values: names })));

function frequencies(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

/** Without the ontologies, for example before they are loaded, their checks are skipped. */
export function inspectSchema(graph: Graph, target: CheckTarget, ontologies: Ontology[] = []) {
  const findings: Finding[] = [];
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const label = (id: string) => nodes.get(id)?.caption.trim() || '#' + id;
  const name = (r: Relationship) =>
    [label(r.fromId), inherits(r) ? 'inherits from' : r.type?.trim() || '(unnamed)', label(r.toId)].join(' → ');
  const classes = target.kind === 'schema' ? graph.nodes :
    graph.nodes.filter(n => target.kind === 'class' && n.id === target.id);
  const links = target.kind === 'schema' ? graph.relationships :
    graph.relationships.filter(r => target.kind === 'relationship' && r.id === target.id);
  const classCounts = frequencies(graph.nodes.map(n => toClassName(n.caption).toLowerCase()));
  const linkKey = (r: Relationship) => JSON.stringify([r.fromId, r.toId, r.relationshipType, toClassName(r.type || '').toLowerCase()]);
  const linkCounts = frequencies(graph.relationships.map(linkKey));
  const parents = new Map<string, string[]>();
  const connected = new Set<string>();
  for (const r of graph.relationships) {
    connected.add(r.fromId);
    connected.add(r.toId);
    if (inherits(r)) {
      if (!parents.has(r.fromId)) parents.set(r.fromId, []);
      parents.get(r.fromId)!.push(r.toId);
    }
  }

  // Check paths back to the target, not cycles elsewhere in its ancestry.
  function reaches(start: string, goal: string) {
    const stack = [start];
    const seen = new Set<string>();
    while (stack.length) {
      const current = stack.pop()!;
      if (current === goal) return true;
      if (seen.has(current)) continue;
      seen.add(current);
      for (const parent of parents.get(current) ?? []) stack.push(parent);
    }
    return false;
  }

  function report(
    entity: Node | Relationship,
    message: string,
    { severity = 'Error', fixes = [], ...more }: Partial<Omit<Finding, 'entity' | 'subject' | 'message'>> = {}
  ) {
    const isLink = 'fromId' in entity;
    findings.push({
      subject: isLink ? name(entity) : label(entity.id),
      message, severity, fixes, ...more,
      entity: { kind: isLink ? 'relationship' : 'class', id: entity.id },
    });
  }

  function freeName(caption: string) {
    let n = 2;
    while (classCounts.has(toClassName(caption + n).toLowerCase())) n++;
    return caption + n;
  }

  function checkProperties(entity: Node | Relationship) {
    const properties = Object.entries(entity.properties || {});
    const names = frequencies(properties.map(([key]) => toAttributeName(key)));
    for (const [key, count] of names) {
      if (!key) report(entity, 'Give each attribute a name.', { field: 'attributes', fixes: [removeUnnamedAttributes(entity)] });
      else if (count > 1) {
        report(entity, 'Several attributes export as "' + key + '". Rename one of them.', { field: 'attributes', fixes: [renameRepeatedAttributes(entity)] });
      }
    }
    for (const [key, attribute] of properties) {
      if (attribute.requiredType === RequiredType.IDENTIFIER && attribute.collectionType) {
        report(entity, 'Identifier "' + key + '" must have a single value.', { field: 'attributes', fixes: [makeSingleValue(entity, key)] });
      }
    }
    for (const constraint of entity.constraints ?? []) {
      if ('on' in constraint && !Object.prototype.hasOwnProperty.call(entity.properties, constraint.on)) {
        report(entity, 'A constraint references missing attribute "' + constraint.on + '".',
          { field: 'attributes', fixes: [removeConstraints(entity, constraint.on)] });
      }
    }
  }

  function checkOntologies(entity: Node | Relationship) {
    if (!ontologies.length) return;
    for (const id of ontologyIds(entity)) {
      if (!ontologies.some(ontology => ontology.id === id)) {
        report(entity, 'Ontology "' + id + '" is not among the available ones.',
          { field: 'ontologies', severity: 'Warning', fixes: [removeOntologies(entity, [id])] });
      }
    }
  }

  // With an ancestor, only the ontologies shared with that class are reported.
  function checkSharedOntologies(n: Node, ancestorId?: string) {
    const shared = ancestorsWithSameOntologies(n, graph)
      .filter(({ ancestor }) => !ancestorId || ancestor.id === ancestorId);
    if (!shared.length) return;
    const ids = Array.from(new Set(shared.flatMap(item => item.ids)));
    report(n, sharedOntologiesMessage(shared) + '.', { field: 'ontologies', severity: 'Warning', fixes: [removeOntologies(n, ids)],
      operations: [{ kind: CommandKind.SpecializeClassOntology, label: 'Suggest a better one' }] });
  }

  // With an ancestor, only the attributes inherited from that class are reported.
  function checkRepeatedAttributes(n: Node, ancestorId?: string) {
    const repeated = attributesRepeatedFromAncestors(n, graph).filter(({ ancestor }) => !ancestorId || ancestor.id === ancestorId);
    if (!repeated.length) return;
    const names = repeated.flatMap(item => item.names);
    report(n, repeatedAttributesMessage(repeated) + '.', { field: 'attributes', severity: 'Warning', issue: 'repeated_attribute',
      related: repeated.map(({ ancestor }) => ancestor.id), values: names, fixes: [removeAttributes(n, names)] });
  }

  function checkExclusiveInheritance(r: Relationship) {
    if (isLoneExclusiveInheritance(r, graph.relationships)) {
      report(r, EXCLUSIVE_INHERITANCE_MESSAGE + '.', { fixes: [toPlainInheritance(r)] });
    }
  }

  for (const n of classes) {
    const key = toClassName(n.caption);
    if (!key) report(n, 'Give this class a name so it can be exported.', { field: 'name' });
    else if ((classCounts.get(key.toLowerCase()) ?? 0) > 1) {
      report(n, 'Multiple classes are named "' + key + '", ignoring case. Choose distinct names.',
        { field: 'name', fixes: [renameClass(n, freeName(n.caption.trim()))] });
    }
    if (graph.nodes.length > 1 && !connected.has(n.id)) {
      report(n, 'Isolated class. Check whether a relationship is missing.',
        { severity: 'Warning', forModel: true, fixes: [removeClass(n)] });
    }
    if ((parents.get(n.id) ?? []).some(parent => reaches(parent, n.id))) {
      report(n, 'Circular inheritance. Review the parent chain.', { forModel: true });
    }
    const ids = Object.keys(n.properties || {}).filter(id => n.properties[id].requiredType === RequiredType.IDENTIFIER);
    if (ids.length > 1) {
      report(n, 'Multiple identifiers. Choose a single identifier.', { field: 'attributes', fixes: ids.map(id => keepIdentifier(n, id)) });
    }
    if (!ids.length && !n.abstract && !parents.has(n.id)) {
      report(n, 'No identifier declared. Consider adding one if instances must be distinguished.',
        { field: 'attributes', severity: 'Note', fixes: [addIdentifier(n)] });
    }
    checkProperties(n);
    checkOntologies(n);
    checkSharedOntologies(n);
    checkRepeatedAttributes(n);
    if (target.kind === 'class') {
      for (const other of graph.nodes) {
        if (other.id === n.id) continue;
        checkSharedOntologies(other, n.id);
        checkRepeatedAttributes(other, n.id);
      }
      for (const r of graph.relationships) if (r.fromId === n.id || r.toId === n.id) checkExclusiveInheritance(r);
    }
  }
  for (const r of links) {
    if (!nodes.has(r.fromId) || !nodes.has(r.toId)) {
      report(r, 'Missing endpoint. Reconnect this relationship.', { fixes: [removeRelationship(r, 'Delete relationship')] });
    }
    if ((linkCounts.get(linkKey(r)) ?? 0) > 1) {
      report(r, 'Duplicate relationship with the same direction and name.', { fixes: [removeRelationship(r, 'Delete this copy')] });
    }
    if (inherits(r)) {
      if (reaches(r.toId, r.fromId)) {
        report(r, 'This inheritance creates a cycle.', { forModel: true, fixes: [removeRelationship(r, 'Remove inheritance')] });
      }
      checkExclusiveInheritance(r);
      // The schema scope already checks every class
      const child = nodes.get(r.fromId);
      if (target.kind === 'relationship' && child) {
        checkSharedOntologies(child);
        checkRepeatedAttributes(child);
      }
      continue;
    }
    if (!toClassName(r.type || '')) report(r, 'Give the relationship a descriptive name.', { field: 'name', forModel: true });
    for (const side of ['source', 'target'] as const) {
      const low = r[`${side}_minimum_cardinality`] ?? 0;
      const high = r[`${side}_maximum_cardinality`] ?? 'N';
      if (!Number.isInteger(low) || low < 0 || (high !== 'N' && (!Number.isInteger(high) || high < low))) {
        report(r, `Invalid ${side} cardinality (${low}..${high}). Use nonnegative bounds with minimum ≤ maximum, or N for an unlimited maximum.`,
          { field: 'cardinality', forModel: true, fixes: [repairCardinality(r, side, low, high)] });
      }
    }
    checkProperties(r);
    checkOntologies(r);
    if (ontologies.length && isNameOutsideOntologies(r.type, ontologyIds(r), ontologies)) {
      report(r, ONTOLOGY_NAME_MESSAGE + '.',
        { field: 'ontologies', severity: 'Warning', forModel: true, fixes: [removeOntologies(r, ontologyIds(r))] });
    }
  }

  const title = target.kind === 'class' && classes.length ? 'Class · ' + label(classes[0].id) :
    target.kind === 'relationship' && links.length ? 'Relationship · ' + name(links[0]) : 'Entire schema';
  return { title, findings, classes, links, label };
}

/** What to ask a model to correct: the problems that it can solve. */
export function correctionPrompt({ findings }: Pick<ReturnType<typeof inspectSchema>, 'findings'>) {
  const problems = findings.filter(({ forModel }) => forModel).map(({ subject, message }) => `- ${subject}: ${message}`);
  return problems.length ? 'Correct these problems of the schema:\n' + problems.join('\n') : '';
}
