import { Attribute, CardinalityMax, Graph, Node, NodeConstraintEntry, Relationship, RelationshipType, RequiredType } from '@neo4j-arrows/model';
import { toAttributeName, toClassName } from '@neo4j-arrows/linkml';

/** A correction that needs no model. It returns the new graph and can be applied again without harm. */
export interface Fix {
  label: string;
  apply: (graph: Graph) => Graph;
}

type Entity = Node | Relationship;

export const ontologyId = (ontology: { id: string } | string) => typeof ontology === 'string' ? ontology : ontology.id;

const update = (entity: Entity, change: (entity: any) => Partial<Entity>) => (graph: Graph): Graph => {
  const replace = <T extends Entity>(items: T[]) =>
    items.map((item) => item.id === entity.id ? { ...item, ...change(item) } as T : item);
  return 'fromId' in entity
    ? { ...graph, relationships: replace(graph.relationships) }
    : { ...graph, nodes: replace(graph.nodes) };
};

const updateAttributes = (entity: Entity, change: (name: string, attribute: Attribute) => [string, Attribute] | undefined) =>
  update(entity, ({ properties }) => ({
    properties: Object.fromEntries(Object.entries(properties as Record<string, Attribute>).flatMap(([name, attribute]) => {
      const entry = change(name, attribute);
      return entry ? [entry] : [];
    })),
  }));

export const renameClass = (node: Node, caption: string): Fix => ({
  label: `Rename to ${caption}`,
  apply: update(node, () => ({ caption })),
});

export const removeClass = (node: Node): Fix => ({
  label: 'Delete class',
  apply: (graph) => ({
    ...graph,
    nodes: graph.nodes.filter(({ id }) => id !== node.id),
    relationships: graph.relationships.filter(({ fromId, toId }) => fromId !== node.id && toId !== node.id),
  }),
});

export const removeRelationship = ({ id }: Relationship, label: string): Fix => ({
  label,
  apply: (graph) => ({ ...graph, relationships: graph.relationships.filter((r) => r.id !== id) }),
});

const isInheritance = ({ relationshipType }: Relationship) =>
  relationshipType === RelationshipType.INHERITANCE || relationshipType === RelationshipType.EXCLUSIVE_INHERITANCE;

const parentsOf = (graph: Graph, id: string) => graph.relationships.filter((r) => isInheritance(r) && r.fromId === id).map(({ toId }) => toId);

const isBelow = (graph: Graph, id: string, ancestor: string): boolean => {
  const seen = new Set([id]);
  // The set grows while it is read
  for (const current of seen) parentsOf(graph, current).forEach((parent) => seen.add(parent));
  return id !== ancestor && seen.has(ancestor);
};

const nameKey = (text = '') => text.toLowerCase().replace(/[\W_]+/gu, ' ').trim();

/** Turn a relationship around, with its cardinalities. If the opposite one is already there, this one is only too many. */
export const reverseRelationship = (graph: Graph, relationship: Relationship): Fix => {
  const { id, fromId, toId, type } = relationship;
  if (fromId === toId || graph.relationships.some((r) => r.id !== id && !isInheritance(r) && r.fromId === toId && r.toId === fromId && nameKey(r.type) === nameKey(type))) {
    return removeRelationship(relationship, 'Delete relationship');
  }
  return {
    label: 'Reverse relationship',
    // The ends come from the finding, so that a second time changes nothing
    apply: update(relationship, (current: Relationship) => (current.fromId !== fromId || current.toId !== toId ? {} : {
      fromId: toId, toId: fromId,
      source_minimum_cardinality: current.target_minimum_cardinality, source_maximum_cardinality: current.target_maximum_cardinality,
      target_minimum_cardinality: current.source_minimum_cardinality, target_maximum_cardinality: current.source_maximum_cardinality,
    })),
  };
};

/** Give a relationship to another class. If it was of a subclass, the other subclasses inherit it and need it no longer. */
export const moveRelationship = (graph: Graph, relationship: Relationship, end: 'fromId' | 'toId', target: Node): Fix => {
  const { id, type } = relationship;
  const [old, otherEnd] = [relationship[end], end === 'fromId' ? 'toId' as const : 'fromId' as const];
  const inherited = isBelow(graph, old, target.id) ? new Set(graph.relationships.filter((r) => r.id !== id && !isInheritance(r) &&
    nameKey(r.type) === nameKey(type) && r[otherEnd] === relationship[otherEnd] && isBelow(graph, r[end], target.id)).map((r) => r.id)) : new Set();
  return {
    label: `Move to ${target.caption}`,
    apply: (current) => (current.nodes.some((node) => node.id === target.id) ? {
      ...current,
      relationships: current.relationships.filter((r) => !inherited.has(r.id)).map((r) => (r.id === id ? { ...r, [end]: target.id } : r)),
    } : current),
  };
};

/** Replace a class with another one that means the same, which gets what only the first has. */
const mergeInto = (kept: Node, merged: Node): Fix => ({
  label: `Merge into ${kept.caption}`,
  apply: (graph) => {
    const [target, source] = [kept, merged].map(({ id }) => graph.nodes.find((node) => node.id === id));
    if (!target || !source) return graph;
    const own = new Set(Object.keys(target.properties ?? {}).map(toAttributeName));
    const isIdentifier = ({ requiredType }: Attribute) => requiredType === RequiredType.IDENTIFIER;
    const identified = Object.values(target.properties ?? {}).some(isIdentifier);
    const moved = Object.entries(source.properties ?? {}).filter(([name]) => !own.has(toAttributeName(name)))
      .map(([name, attribute]) => [name, identified && isIdentifier(attribute) ? { ...attribute, requiredType: RequiredType.OPTIONAL } : attribute] as const);
    const movedNames = new Set(moved.map(([name]) => name));
    const ontologies = target.ontologies ?? [];
    const ontologyIds = new Set(ontologies.map(ontologyId));
    const result: Node = {
      ...target,
      description: target.description?.trim() ? target.description : source.description,
      ieGuidelines: target.ieGuidelines?.trim() ? target.ieGuidelines : source.ieGuidelines,
      pattern: target.pattern ?? source.pattern,
      abstract: !!target.abstract && !!source.abstract,
      properties: { ...target.properties, ...Object.fromEntries(moved) },
      ontologies: [...ontologies, ...(source.ontologies ?? []).filter((item) => !ontologyIds.has(ontologyId(item)))],
      examples: [...new Set([...(target.examples ?? []), ...(source.examples ?? [])])],
      constraints: [...(target.constraints ?? []), ...(source.constraints ?? []).filter((c) => !('on' in c) || movedNames.has(c.on))],
    };

    // Other entries refer to a class by name
    const isSource = (name?: string) => !!name && toClassName(name) === toClassName(source.caption);
    const redirect = <T extends Entity>(entity: T): T => ({
      ...entity,
      properties: Object.fromEntries(Object.entries(entity.properties ?? {}).map(([name, attribute]) =>
        [name, isSource(attribute.range) ? { ...attribute, range: toClassName(target.caption) } : attribute])),
      ...(entity.constraints ? { constraints: (entity.constraints as NodeConstraintEntry[]).flatMap((c): NodeConstraintEntry[] => {
        if (c.type === 'disjoint') {
          const node = isSource(c.node) ? target.caption : c.node;
          // A class is not disjoint from itself
          return entity.id === target.id && toClassName(node) === toClassName(target.caption) ? [] : [{ ...c, node }];
        }
        if (!('target' in c)) return [c];
        const [owner, ...rest] = c.target.split('.');
        return [isSource(owner) && rest.length ? { ...c, target: [target.caption, ...rest].join('.') } : c];
      }) } : {}),
    });

    const links = graph.relationships.map((link) => redirect({
      ...link, fromId: link.fromId === source.id ? target.id : link.fromId, toId: link.toId === source.id ? target.id : link.toId,
    }));
    const isMoved = (index: number) => [graph.relationships[index].fromId, graph.relationships[index].toId].includes(source.id);
    const linkKey = (link: Relationship) => [isInheritance(link), link.fromId, link.toId, isInheritance(link) ? '' : nameKey(link.type)].join('|');
    const stated = new Set(links.filter((_, index) => !isMoved(index)).map(linkKey));
    const relationships = links.filter((link, index) => {
      if (!isMoved(index)) return true;
      if (stated.has(linkKey(link)) || (isInheritance(link) && link.fromId === link.toId)) return false;
      stated.add(linkKey(link));
      return true;
    });
    const isExclusive = ({ relationshipType }: Relationship) => relationshipType === RelationshipType.EXCLUSIVE_INHERITANCE;
    // It takes two subclasses to exclude each other
    const isAlone = (link: Relationship) => link.fromId === target.id && isExclusive(link) && relationships.filter((r) => isExclusive(r) && r.toId === link.toId).length === 1;
    return {
      ...graph,
      nodes: graph.nodes.filter(({ id }) => id !== source.id).map((node) => redirect(node.id === target.id ? result : node)),
      relationships: relationships.map((link) => (isAlone(link) ? { ...link, relationshipType: RelationshipType.INHERITANCE } : link)),
    };
  },
});

/** The two ways to merge two classes, the shortest name first. A class and its ancestor do not mean the same. */
export const mergeClasses = (graph: Graph, a: Node, b: Node): Fix[] => {
  if (isBelow(graph, a.id, b.id) || isBelow(graph, b.id, a.id)) return [];
  const [first, second] = b.caption.length < a.caption.length ? [b, a] : [a, b];
  return [mergeInto(first, second), mergeInto(second, first)];
};

export const addParent = (child: Node, parent: Node): Fix => ({
  label: `Make it a kind of ${parent.caption}`,
  apply: (graph) => {
    if (isBelow(graph, child.id, parent.id)) return graph;
    const ids = new Set([...graph.nodes, ...graph.relationships].map(({ id }) => id));
    let number = ids.size;
    while (ids.has(`n${number}`)) number++;
    return {
      ...graph,
      relationships: [
        // What the parent inherits from is inherited through it
        ...graph.relationships.filter((r) => !(r.relationshipType === RelationshipType.INHERITANCE && r.fromId === child.id && isBelow(graph, parent.id, r.toId))),
        {
          id: `n${number}`, entityType: 'relationship', type: '', fromId: child.id, toId: parent.id, style: {}, properties: {}, description: '',
          relationshipType: RelationshipType.INHERITANCE, required: true,
        } as unknown as Relationship,
      ],
    };
  },
});

export const toPlainInheritance = (relationship: Relationship): Fix => ({
  label: 'Change to normal inheritance',
  apply: update(relationship, ({ required }) => ({ relationshipType: RelationshipType.INHERITANCE, required: required ?? true })),
});

export const removeOntologies = (entity: Entity, ids: string[]): Fix => ({
  label: `Remove ${ids.join(', ')}`,
  apply: update(entity, ({ ontologies }) => ({
    ontologies: (ontologies ?? []).filter((ontology: { id: string } | string) => !ids.includes(ontologyId(ontology))),
  })),
});

export const removeExamples = (entity: Entity, values: string[]): Fix => ({
  label: `Remove ${values.join(', ')}`,
  apply: update(entity, ({ examples }) => ({ examples: (examples ?? []).filter((example: string) => !values.includes(example.trim())) })),
});

/** Remove some attributes, with the constraints on them. */
export const removeAttributes = (entity: Entity, names: string[]): Fix => ({
  label: `Remove ${names.join(', ')}`,
  apply: update(entity, ({ properties, constraints }) => ({
    properties: Object.fromEntries(Object.entries<Attribute>(properties ?? {}).filter(([name]) => !names.includes(name))),
    ...(constraints ? { constraints: constraints.filter((c: object) => !('on' in c) || !names.includes(c.on as string)) } : {}),
  })),
});

export const keepIdentifier = (entity: Entity, name: string): Fix => ({
  label: `Keep ${name}`,
  apply: updateAttributes(entity, (key, attribute) => [key,
    key !== name && attribute.requiredType === RequiredType.IDENTIFIER
      ? { ...attribute, requiredType: RequiredType.REQUIRED }
      : attribute,
  ]),
});

const singleValue = ({ collectionType, dimensions, ...attribute }: Attribute): Attribute => attribute;

export const makeSingleValue = (entity: Entity, name: string): Fix => ({
  label: 'Make it a single value',
  apply: updateAttributes(entity, (key, attribute) => [key, key === name ? singleValue(attribute) : attribute]),
});

export const addIdentifier = (node: Node): Fix => {
  const existing = Object.keys(node.properties ?? {}).find((name) => /^(id|identifier)$/i.test(toAttributeName(name)));
  const identifier = { description: '', range: 'string', requiredType: RequiredType.IDENTIFIER };
  return {
    label: existing ? `Use ${existing} as identifier` : 'Add an id attribute',
    apply: update(node, ({ properties = {} }) => ({
      properties: existing
        ? { ...properties, [existing]: { ...singleValue(properties[existing] ?? identifier), requiredType: RequiredType.IDENTIFIER } }
        : { id: identifier, ...properties },
    })),
  };
};

export const removeUnnamedAttributes = (entity: Entity): Fix => ({
  label: 'Remove unnamed attributes',
  apply: updateAttributes(entity, (name, attribute) => toAttributeName(name) ? [name, attribute] : undefined),
});

/** Number the attributes that export with a name already in use. */
export const renameRepeatedAttributes = (entity: Entity): Fix => ({
  label: 'Number the repeated names',
  apply: (graph) => {
    const names = new Map<string, string>();
    const taken = new Set(Object.keys(entity.properties).map(toAttributeName));
    const seen = new Set<string>();
    for (const name of Object.keys(entity.properties)) {
      const key = toAttributeName(name);
      let next = name;
      for (let n = 2; seen.has(key) && taken.has(toAttributeName(next)); n++) next = `${name}_${n}`;
      seen.add(key);
      taken.add(toAttributeName(next));
      names.set(name, next);
    }
    const renamed = updateAttributes(entity, (name, attribute) => [names.get(name) ?? name, attribute])(graph);
    return update(entity, ({ constraints }) => ({
      constraints: constraints?.map((c: object) => 'on' in c ? { ...c, on: names.get(c.on as string) ?? c.on } : c),
    }))(renamed);
  },
});

export const removeConstraints = (entity: Entity, attribute: string): Fix => ({
  label: 'Remove the constraint',
  apply: update(entity, ({ constraints }) => ({
    constraints: constraints?.filter((c: object) => !('on' in c) || c.on !== attribute),
  })),
});

export const repairCardinality = (relationship: Relationship, side: 'source' | 'target', low: number, high: CardinalityMax): Fix => {
  const valid = (value: CardinalityMax): value is number => Number.isInteger(value) && Number(value) >= 0;
  const [min, max] = valid(low) && valid(high) ? [high, low] : [0, 'N' as const];
  return {
    label: `Set to ${min}..${max}`,
    apply: update(relationship, () => ({ [`${side}_minimum_cardinality`]: min, [`${side}_maximum_cardinality`]: max })),
  };
};
