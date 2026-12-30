import { Attribute, CardinalityMax, Graph, Node, Relationship, RelationshipType, RequiredType } from '@neo4j-arrows/model';
import { toAttributeName } from '@neo4j-arrows/linkml';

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
