import {
  Attribute,
  Graph,
  Navigation,
  Node,
  Relationship,
  RelationshipType,
} from '@neo4j-arrows/model';
import { toAttributeName, toClassName } from '@neo4j-arrows/linkml';

export interface FieldChange {
  label: string;
  before?: string;
  after?: string;
}

export interface EntityChange {
  entity: 'class' | 'relationship';
  status: 'added' | 'removed' | 'modified';
  title: string;
  fields: FieldChange[];
  beforeId?: string;
  afterId?: string;
}

export interface SchemaDiff {
  changes: EntityChange[];
  // Entity ids in the second graph, mapped to their counterparts in the first.
  nodeIds: Map<string, string>;
  relationshipIds: Map<string, string>;
}

export interface SchemaPreview {
  before: Graph;
  after: Graph;
  // What the intelligent operation proposes.
  changes: EntityChange[];
  schemaChanges: FieldChange[];
  // What applying does to the rest of the diagram, whatever the model proposed.
  sideEffects: EntityChange[];
  schemaSideEffects: FieldChange[];
  diagramName?: { before: string; after: string };
  // For each change, the indexes of the changes it cannot be applied without.
  requires: number[][];
  // The diagram that results from applying only some of the changes.
  merge: (selected: Selection) => Graph;
  // Applies everything when no selection is given.
  apply: (selected?: Selection) => void;
}

// Keys of the selected changes: see changeKey, or the label of a schema field.
export type Selection = ReadonlySet<string>;

export const SCHEMA_NAME = 'Schema name';

export const changeKey = (index: number) => `change-${index}`;

export const allKeys = ({ changes, schemaChanges, diagramName }: Pick<SchemaPreview, 'changes' | 'schemaChanges' | 'diagramName'>): Selection =>
  new Set([
    ...changes.map((_, index) => changeKey(index)),
    ...schemaChanges.map(({ label }) => label),
    ...(diagramName ? [SCHEMA_NAME] : []),
  ]);

/** Select or clear a change together with the changes that depend on the choice. */
export const toggleChange = (selected: Selection, index: number, requires: number[][]): Selection => {
  const result = new Set(selected);
  const select = !selected.has(changeKey(index));
  const visited = new Set<number>();
  const visit = (current: number) => {
    if (visited.has(current)) return;
    visited.add(current);
    if (select) {
      result.add(changeKey(current));
      requires[current].forEach(visit);
    } else {
      result.delete(changeKey(current));
      requires.forEach((needed, other) => needed.includes(current) && visit(other));
    }
  };
  visit(index);
  return result;
};

export type SchemaEditCallback = (text: string) => Promise<SchemaPreview | void>;

type Fields = [label: string, value: string][];

// Each pass pairs the items still unmatched that share a key. After the first
// pass the match is a guess, so it is accepted only when it is unambiguous.
const matchItems = <T>(
  before: T[],
  after: T[],
  passes: ((item: T, side: 'before' | 'after') => string | undefined)[]
) => {
  const pairs: [T, T][] = [];
  let removed = before;
  let added = after;
  const group = (items: T[], side: 'before' | 'after', keyOf: (typeof passes)[number]) => {
    const groups = new Map<string, T[]>();
    items.forEach((item) => {
      const key = keyOf(item, side);
      if (key !== undefined) groups.set(key, [...(groups.get(key) ?? []), item]);
    });
    return groups;
  };
  passes.forEach((keyOf, pass) => {
    const candidates = group(added, 'after', keyOf);
    const matched = new Set<T>();
    group(removed, 'before', keyOf).forEach((items, key) => {
      const others = candidates.get(key) ?? [];
      if (pass > 0 && (items.length !== 1 || others.length !== 1)) return;
      items.slice(0, others.length).forEach((item, index) => {
        pairs.push([item, others[index]]);
        matched.add(item).add(others[index]);
      });
    });
    removed = removed.filter((item) => !matched.has(item));
    added = added.filter((item) => !matched.has(item));
  });
  return { pairs, removed, added };
};

const list = (values: string[] | undefined) =>
  (values ?? []).map((value) => value.trim()).filter(Boolean).sort().join(', ');

const json = (value: unknown) =>
  !value || (typeof value === 'object' && !Object.keys(value).length)
    ? ''
    : JSON.stringify(value);

const commonFields = (entity: Node | Relationship): Fields => [
  ['Description', (entity.description ?? '').trim()],
  ['Examples', list(entity.examples)],
  ['Ontologies', list(entity.ontologies?.map(({ id }) => id))],
  ['IE Guidelines', entity.ieGuidelines ?? ''],
  ['Pattern', (entity.pattern?.rules ?? []).map(({ operator, value }) => `${operator} "${value}"`).join(', ')],
  ['Constraints', json(entity.constraints)],
  ['Open', json(entity.open)],
];

const nodeFields = (node: Node): Fields => [
  ['Abstract', node.abstract ? 'yes' : ''],
  ...commonFields(node),
];

const isAssociation = ({ relationshipType }: Relationship) =>
  relationshipType === RelationshipType.ASSOCIATION;

const relationshipFields = (relationship: Relationship): Fields => {
  const cardinality = (min?: number, max?: number | string) => `${min ?? 0}..${max ?? 'N'}`;
  return [
    ['Kind', relationship.relationshipType.toLowerCase()],
    ...(isAssociation(relationship)
      ? ([
          ['Source cardinality', cardinality(relationship.source_minimum_cardinality, relationship.source_maximum_cardinality)],
          ['Target cardinality', cardinality(relationship.target_minimum_cardinality, relationship.target_maximum_cardinality)],
        ] as Fields)
      : []),
    ['Optional', relationship.relationshipType === RelationshipType.INHERITANCE && relationship.required === false ? 'yes' : ''],
    ['Navigation', (relationship.navigation ?? Navigation.None) === Navigation.None ? '' : String(relationship.navigation)],
    ...commonFields(relationship),
    ['Style', Object.keys(relationship.style ?? {}).length ? 'custom' : ''],
  ];
};

const attributeDefinition = (attribute: Attribute) => {
  const collection = attribute.collectionType
    ? `${attribute.collectionType}${attribute.dimensions ? ` (${attribute.dimensions}D)` : ''}`
    : '';
  const details = [
    attribute.range || 'string',
    collection,
    attribute.requiredType && attribute.requiredType !== 'optional' ? attribute.requiredType : '',
    attribute.unique ? 'unique' : '',
  ].filter(Boolean).join(', ');
  const description = (attribute.description ?? '').trim();
  return description ? `${details} · ${description}` : details;
};

type AttributeEntry = [name: string, attribute: Attribute];

const compareFields = (before: Fields, after: Fields): FieldChange[] => {
  const beforeValues = new Map(before);
  const afterValues = new Map(after);
  return [...new Set([...beforeValues.keys(), ...afterValues.keys()])]
    .map((label) => ({
      label,
      before: beforeValues.get(label) || undefined,
      after: afterValues.get(label) || undefined,
    }))
    .filter((field) => field.before !== field.after);
};

const compareAttributes = (
  before: Record<string, Attribute> = {},
  after: Record<string, Attribute> = {}
): FieldChange[] => {
  const { pairs, removed, added } = matchItems<AttributeEntry>(
    Object.entries(before),
    Object.entries(after),
    [([name]) => toAttributeName(name) || name, ([, attribute]) => attributeDefinition(attribute)]
  );
  const format = ([name, attribute]: AttributeEntry) => `${name}: ${attributeDefinition(attribute)}`;
  return [
    ...pairs.map(([a, b]) => ({ label: 'Attribute', before: format(a), after: format(b) })),
    ...removed.map((entry) => ({ label: 'Attribute', before: format(entry) })),
    ...added.map((entry) => ({ label: 'Attribute', after: format(entry) })),
  ].filter((field: FieldChange) => field.before !== field.after);
};

const relationshipTitle = (relationship: Relationship, nodes: Node[]) => {
  const caption = (id: string) => nodes.find((node) => node.id === id)?.caption || 'Unknown';
  const from = caption(relationship.fromId);
  const to = caption(relationship.toId);
  return isAssociation(relationship)
    ? `${from} → ${relationship.type || '(unnamed)'} → ${to}`
    : `${from} is a ${to}`;
};

export const diffGraphs = (before: Graph, after: Graph): SchemaDiff => {
  const nodes = matchItems(before.nodes, after.nodes, [
    (node) => toClassName(node.caption) || node.caption,
    // A new name on an otherwise identical class is a rename.
    (node) =>
      JSON.stringify([
        nodeFields(node),
        Object.entries(node.properties ?? {}).map(([name, value]) => [name, attributeDefinition(value)]).sort(),
      ]),
    (node) => Object.keys(node.properties ?? {}).sort().join('|') || undefined,
  ]);

  // Matched classes share a token, so renaming one keeps its relationships matched.
  const tokens = { before: new Map<string, string>(), after: new Map<string, string>() };
  nodes.pairs.forEach(([a, b]) => {
    tokens.before.set(a.id, b.id);
    tokens.after.set(b.id, b.id);
  });
  const endpoints = ({ fromId, toId }: Relationship, side: 'before' | 'after') => {
    const token = (id: string) => tokens[side].get(id) ?? `${side}:${id}`;
    return `${token(fromId)}|${token(toId)}`;
  };
  const relationships = matchItems(before.relationships, after.relationships, [
    (rel, side) => `${endpoints(rel, side)}|${rel.relationshipType}|${rel.type ?? ''}`,
    (rel, side) => `${endpoints(rel, side)}|${isAssociation(rel)}`,
  ]);

  const nodeChange = (status: EntityChange['status'], a?: Node, b?: Node): EntityChange => ({
    entity: 'class',
    status,
    title: (b ?? a)?.caption || '(unnamed)',
    beforeId: a?.id,
    afterId: b?.id,
    fields: [
      ...(a && b && a.caption !== b.caption ? [{ label: 'Name', before: a.caption, after: b.caption }] : []),
      ...compareFields(a ? nodeFields(a) : [], b ? nodeFields(b) : []),
      ...compareAttributes(a?.properties, b?.properties),
    ],
  });
  const relationshipChange = (status: EntityChange['status'], a?: Relationship, b?: Relationship): EntityChange => ({
    entity: 'relationship',
    status,
    title: b ? relationshipTitle(b, after.nodes) : relationshipTitle(a as Relationship, before.nodes),
    beforeId: a?.id,
    afterId: b?.id,
    fields: [
      ...(a && b && (a.type ?? '') !== (b.type ?? '')
        ? [{ label: 'Name', before: a.type || undefined, after: b.type || undefined }]
        : []),
      ...compareFields(a ? relationshipFields(a) : [], b ? relationshipFields(b) : []),
      ...compareAttributes(a?.properties, b?.properties),
    ],
  });
  const modified = (change: EntityChange) => change.fields.length > 0;

  return {
    changes: [
      ...nodes.added.map((node) => nodeChange('added', undefined, node)),
      ...nodes.removed.map((node) => nodeChange('removed', node)),
      ...nodes.pairs.map(([a, b]) => nodeChange('modified', a, b)).filter(modified),
      ...relationships.added.map((rel) => relationshipChange('added', undefined, rel)),
      ...relationships.removed.map((rel) => relationshipChange('removed', rel)),
      ...relationships.pairs.map(([a, b]) => relationshipChange('modified', a, b)).filter(modified),
    ],
    nodeIds: new Map(nodes.pairs.map(([a, b]) => [b.id, a.id])),
    relationshipIds: new Map(relationships.pairs.map(([a, b]) => [b.id, a.id])),
  };
};

const ranges = (entity?: Node | Relationship) =>
  Object.values(entity?.properties ?? {}).map(({ range }) => range);

// The inheritance links that lead from a class to an ancestor.
const inheritancePath = (graph: Graph, fromId: string, accepts: (node: Node) => boolean): Relationship[] => {
  const queue: [string, Relationship[]][] = [[fromId, []]];
  const visited = new Set([fromId]);
  for (const [id, path] of queue) {
    for (const link of graph.relationships) {
      if (isAssociation(link) || link.fromId !== id || visited.has(link.toId)) continue;
      visited.add(link.toId);
      const parent = graph.nodes.find((node) => node.id === link.toId);
      if (parent && accepts(parent)) return [...path, link];
      queue.push([link.toId, [...path, link]]);
    }
  }
  return [];
};

const findRequirements = (before: Graph, after: Graph, { changes, nodeIds }: SchemaDiff): number[][] => {
  const newIds = new Map([...nodeIds].map(([afterId, beforeId]) => [beforeId, afterId]));
  // The new links through which a class still gets what this change takes away.
  const replacements = (change: EntityChange, oldEntity?: Node | Relationship, newEntity?: Node | Relationship) => {
    if (change.entity === 'class' && change.status === 'modified' && newEntity) {
      return Object.keys(oldEntity?.properties ?? {})
        .filter((name) => !(name in newEntity.properties))
        .flatMap((name) => inheritancePath(after, newEntity.id, (node) => name in (node.properties ?? {})));
    }
    if (change.status === 'removed' && oldEntity && 'fromId' in oldEntity && !isAssociation(oldEntity)) {
      const parentId = newIds.get(oldEntity.toId);
      return inheritancePath(after, newIds.get(oldEntity.fromId) ?? '', ({ id }) => id === parentId);
    }
    return [];
  };
  const entity = (graph: Graph, change: EntityChange, id?: string) => {
    const items: (Node | Relationship)[] = change.entity === 'class' ? graph.nodes : graph.relationships;
    return items.find((item) => item.id === id);
  };
  return changes.map((change) => {
    const oldEntity = entity(before, change, change.beforeId);
    const newEntity = entity(after, change, change.afterId);
    const links = new Set(replacements(change, oldEntity, newEntity).map(({ id }) => id));
    return changes.flatMap((other, index) => {
      if (other === change) return [];
      if (other.status === 'added' && other.entity === 'relationship' && links.has(other.afterId as string)) return [index];
      // A new class must exist before something can link or refer to it.
      if (other.status === 'added' && other.entity === 'class' && newEntity) {
        const linked = 'fromId' in newEntity && [newEntity.fromId, newEntity.toId].includes(other.afterId as string);
        if (linked || ranges(newEntity).includes(other.title)) return [index];
      }
      // A class can go only once nothing links or refers to it.
      if (change.status === 'removed' && change.entity === 'class' && other.beforeId) {
        const user = entity(before, other, other.beforeId);
        const linked = user && 'fromId' in user && [user.fromId, user.toId].includes(change.beforeId as string);
        const released = ranges(user).includes((oldEntity as Node).caption) &&
          !ranges(entity(after, other, other.afterId)).includes((oldEntity as Node).caption);
        if (linked || released) return [index];
      }
      return [];
    });
  });
};

const SCHEMA_KEYS = {
  'Schema description': 'description',
  License: 'license',
  'NER Guidelines': 'nerGuidelines',
  'RE Guidelines': 'reGuidelines',
  'Graph type mode': 'graphTypeMode',
} as const;

const mergeGraphs = (before: Graph, after: Graph, { changes, nodeIds, relationshipIds }: SchemaDiff, selected: Selection): Graph => {
  const rejected = changes.filter((_, index) => !selected.has(changeKey(index)));
  const find = (entity: EntityChange['entity'], status: EntityChange['status']) =>
    rejected.filter((change) => change.entity === entity && change.status === status);
  const ids = (list: EntityChange[], side: 'beforeId' | 'afterId') => new Set(list.map((change) => change[side]));

  // Everything keeps its id in the proposed graph; restored classes get a new one.
  const newIds = new Map([...nodeIds].map(([afterId, beforeId]) => [beforeId, afterId]));
  const toNewId = (id: string) => newIds.get(id) ?? `kept-${id}`;

  // Attributes refer to classes by name, so follow the names that are finally used.
  const revertedNodes = ids(find('class', 'modified'), 'afterId');
  const finalNames = { before: new Map<string, string>(), after: new Map<string, string>() };
  nodeIds.forEach((beforeId, afterId) => {
    const oldName = before.nodes.find(({ id }) => id === beforeId)?.caption as string;
    const newName = after.nodes.find(({ id }) => id === afterId)?.caption as string;
    if (oldName === newName) return;
    if (revertedNodes.has(afterId)) finalNames.after.set(newName, oldName);
    else finalNames.before.set(oldName, newName);
  });
  const rename = <T extends Node | Relationship>(entity: T, side: 'before' | 'after'): T => ({
    ...entity,
    properties: Object.fromEntries(
      Object.entries(entity.properties ?? {}).map(([name, attribute]) => [
        name,
        { ...attribute, range: finalNames[side].get(attribute.range ?? '') ?? attribute.range },
      ])
    ),
  });

  const pick = <T extends Node | Relationship>(
    entity: EntityChange['entity'],
    oldItems: T[],
    newItems: T[],
    pairs: Map<string, string>,
    restore: (item: T) => T
  ): T[] => {
    const skipped = ids(find(entity, 'added'), 'afterId');
    const reverted = ids(find(entity, 'modified'), 'afterId');
    const kept = ids(find(entity, 'removed'), 'beforeId');
    return [
      ...newItems.filter(({ id }) => !skipped.has(id)).map((item) => {
        const original = reverted.has(item.id) && oldItems.find(({ id }) => id === pairs.get(item.id));
        return original ? { ...restore(original), id: item.id } : rename(item, 'after');
      }),
      ...oldItems.filter(({ id }) => kept.has(id)).map((item) => ({ ...restore(item), id: `kept-${item.id}` })),
    ];
  };

  const nodes = pick('class', before.nodes, after.nodes, nodeIds, (node) => rename(node, 'before'));
  const existing = new Set(nodes.map(({ id }) => id));
  const result: Graph = {
    ...after,
    nodes,
    relationships: pick('relationship', before.relationships, after.relationships, relationshipIds, (relationship) => ({
      ...rename(relationship, 'before'),
      fromId: toNewId(relationship.fromId),
      toId: toNewId(relationship.toId),
    })).filter(({ fromId, toId }) => existing.has(fromId) && existing.has(toId)),
  };
  const restored = Object.entries(SCHEMA_KEYS)
    .filter(([label]) => !selected.has(label))
    .map(([, key]) => [key, before[key]]);
  return { ...result, ...Object.fromEntries(restored) };
};

/**
 * @param graph the diagram on the canvas
 * @param baseline the same diagram after a LinkML export and import
 * @param after the diagram that would replace it
 */
export const previewChanges = (graph: Graph, baseline: Graph, after: Graph) => {
  const conversion = diffGraphs(graph, baseline);
  const proposal = diffGraphs(baseline, after);
  const removed = new Set(
    proposal.changes.filter(({ status }) => status === 'removed').map(({ entity, beforeId }) => `${entity}|${beforeId}`)
  );
  const schemaFields = (value: Graph): Fields =>
    Object.entries(SCHEMA_KEYS).map(([label, key]) => [label, value[key] ?? '']);
  return {
    changes: proposal.changes.map((change) => ({
      ...change,
      // Point at the entity on the canvas instead of its converted copy.
      beforeId:
        change.beforeId &&
        (change.entity === 'class' ? conversion.nodeIds : conversion.relationshipIds).get(change.beforeId),
    })),
    requires: findRequirements(baseline, after, proposal),
    merge: (selected: Selection) => mergeGraphs(baseline, after, proposal, selected),
    sideEffects: conversion.changes.filter(({ entity, afterId }) => !removed.has(`${entity}|${afterId}`)),
    schemaChanges: compareFields(schemaFields(baseline), schemaFields(after)),
    schemaSideEffects: compareFields(schemaFields(graph), schemaFields(baseline)),
  };
};

const COLORS = { added: '#16a34a', removed: '#dc2626', modified: '#d97706' };

export const highlightChanges = (graph: Graph, changes: EntityChange[], side: 'before' | 'after'): Graph => {
  const colors = new Map(
    changes.map((change) => [
      `${change.entity}|${side === 'before' ? change.beforeId : change.afterId}`,
      COLORS[change.status],
    ])
  );
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const color = colors.get(`class|${node.id}`);
      return color ? { ...node, style: { ...node.style, 'border-color': color, 'border-width': 6 as any } } : node;
    }),
    relationships: graph.relationships.map((rel) => {
      const color = colors.get(`relationship|${rel.id}`);
      return color ? { ...rel, style: { ...rel.style, 'arrow-color': color, 'type-color': color } } : rel;
    }),
  };
};
