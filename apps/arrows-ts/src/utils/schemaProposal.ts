import yaml from 'js-yaml';
import { generate } from '@neo4j-arrows/api';
import { LinkML, LinkMLGraph, SpiresType, fromGraph, toAttributeName, toClassName, toGraph, toRelationshipClassNameFactory, toYaml } from '@neo4j-arrows/linkml';
import { Attribute, CollectionType, CommandKind, Graph, Node, Ontology, Point, Relationship, RelationshipType } from '@neo4j-arrows/model';
import { previewChanges } from './schemaPreview';

// The LinkML export writes this sentence when a relationship has no description. A model can add its own after it.
const GENERATED_DESCRIPTION = /^A triple where the subject is a [^.]+ and where the object is a [^.]+\.+\s*/;

// LinkML cannot express sets or unique attributes, so recover them from the canvas.
const restoreAttributes = (
  imported: Record<string, Attribute>,
  original: Record<string, Attribute> = {}
): Record<string, Attribute> =>
  Object.fromEntries(
    Object.entries(imported).map(([name, attribute]) => {
      const source = Object.entries(original).find(([key]) => toAttributeName(key) === name)?.[1];
      return [name, {
        ...attribute,
        ...(source?.unique ? { unique: true } : {}),
        ...(source?.collectionType === CollectionType.SET && attribute.collectionType === CollectionType.LIST
          ? { collectionType: CollectionType.SET }
          : {}),
      }];
    })
  );

// These operations reason about ancestors. The LinkML export leaves out exclusive inheritance, so send it
// as plain: toCanvasGraph restores the kind of the links that are still there.
const NEEDS_ANCESTORS = [CommandKind.FixInconsistencies, CommandKind.MergeEquivalentClasses, CommandKind.SpecializeClassOntology];

const withPlainInheritance = (graph: Graph): Graph => ({
  ...graph,
  relationships: graph.relationships.map((relationship) =>
    relationship.relationshipType === RelationshipType.EXCLUSIVE_INHERITANCE
      ? { ...relationship, relationshipType: RelationshipType.INHERITANCE }
      : relationship
  ),
});

export interface ProposalRequest {
  kind: CommandKind | 'Generate';
  graph: Graph;
  diagramName: string;
  ontologies: Ontology[];
  // Distance between new classes on the canvas
  separation: number;
  // What the operation is about
  nodes: Node[];
  relationships: Relationship[];
}

export type Proposal = ReturnType<typeof previewChanges> & {
  after: Graph;
  diagramName: string;
  // Set if the name of the schema changes
  renamed?: { before: string; after: string };
  // False if the model returned the same schema
  changed: boolean;
  // Ontologies that the model chose but that do not exist here: they are left out
  unavailable?: string[];
};

/** The response of the model is not a schema that can replace the current one. */
export class InvalidProposal extends Error {}

/** Read LinkML as a new version of this graph, keeping what LinkML cannot express. */
export const converter = ({ graph, diagramName, ontologies, separation }: Pick<ProposalRequest, 'graph' | 'diagramName' | 'ontologies' | 'separation'>) => {
  const original = toYaml(fromGraph(diagramName, graph, SpiresType.LINKML));
  const parseGraph = (text: string) => {
    const schema = yaml.load(text) as LinkML;
    if (!schema?.classes || typeof schema.classes !== 'object' || Array.isArray(schema.classes)) {
      throw new Error('Missing LinkML classes');
    }
    return { schema, graph: toGraph(schema, ontologies) };
  };
  const captions = new Map(graph.nodes.map(({ id, caption }) => [id, toClassName(caption)]));
  const isAssociation = ({ relationshipType }: Pick<Relationship, 'relationshipType'>) =>
    relationshipType === RelationshipType.ASSOCIATION;
  const baseline = parseGraph(original).graph;
  // Attributes moved to a new superclass still carry details that LinkML omits.
  const moveAttributes = (nodes: Node[], relationships: Pick<Relationship, 'fromId' | 'toId' | 'relationshipType'>[]): Node[] => {
    const find = <T extends { caption: string }>(items: T[], caption: string) =>
      items.find((item) => toClassName(item.caption) === caption);
    const result = new Map(nodes.map((node) => [node.id, node]));
    nodes.filter(({ caption }) => !find(graph.nodes, caption)).forEach((parent) => {
      const children = relationships
        .filter((r) => !isAssociation(r) && r.toId === parent.id)
        .flatMap(({ fromId }) => nodes.filter(({ id }) => id === fromId))
        .filter(({ caption }) => find(graph.nodes, caption));
      if (!children.length) return;
      const properties = { ...parent.properties };
      Object.keys(properties).forEach((name) => {
        const owners = children.flatMap((child) => {
          const source = find(graph.nodes, child.caption);
          const attribute = restoreAttributes(find(baseline.nodes, child.caption)?.properties ?? {}, source?.properties)[name];
          return attribute && !child.properties[name] ? [{ child, source, attribute }] : [];
        });
        if (!owners.length) return;
        const unique = owners.every(({ attribute }) => attribute.unique);
        const set = owners.every(({ attribute }) => attribute.collectionType === CollectionType.SET);
        properties[name] = {
          ...properties[name],
          ...(unique ? { unique } : {}),
          ...(set ? { collectionType: CollectionType.SET } : {}),
        };
        owners.forEach(({ child, source, attribute }) => {
          // Keep a redefinition where the class has a rule of its own.
          const constrained = source?.constraints?.some((c) => 'on' in c && toAttributeName(c.on) === name);
          if (!constrained && !!attribute.unique === unique) return;
          const current = result.get(child.id) as Node;
          result.set(child.id, { ...current, properties: { ...current.properties, [name]: attribute } });
        });
      });
      // Place the superclass above its subclasses, where there is room.
      const xs = children.map(({ position }) => position.x);
      const x = (Math.min(...xs) + Math.max(...xs)) / 2;
      let y = Math.min(...children.map(({ position }) => position.y)) - separation;
      while ([...result.values()].some(({ id, position }) =>
        id !== parent.id && Math.hypot(position.x - x, position.y - y) < separation / 2
      )) y -= separation;
      result.set(parent.id, { ...(result.get(parent.id) as Node), properties, position: new Point(x, y) });
    });
    return [...result.values()];
  };
  // Keep canvas details that LinkML does not carry, such as positions.
  const toCanvasGraph = (imported: LinkMLGraph): Graph => {
    const nodes = moveAttributes(imported.nodes.map((node, index) => {
      const source = graph.nodes.find((n) => toClassName(n.caption) === node.caption);
      return {
        position: new Point(
          separation * Math.cos(360 * index),
          separation * Math.sin(360 * index)
        ),
        style: {},
        ...source,
        ...node,
        properties: restoreAttributes(node.properties, source?.properties),
      };
    }), imported.relationships);
    const importedCaptions = new Map(nodes.map(({ id, caption }) => [id, caption]));
    const importedRelationships: Relationship[] = imported.relationships
      .filter(({ fromId, toId }) => importedCaptions.has(fromId) && importedCaptions.has(toId))
      .map((relationship) => {
        const source = graph.relationships.find((r) =>
          isAssociation(r) === isAssociation(relationship) &&
          (r.type || '') === (relationship.type || '') &&
          captions.get(r.fromId) === importedCaptions.get(relationship.fromId) &&
          captions.get(r.toId) === importedCaptions.get(relationship.toId)
        );
        return {
          style: {},
          ...source,
          ...relationship,
          // Adding plain inheritance must not weaken an exclusive one.
          relationshipType: source?.relationshipType ?? relationship.relationshipType,
          description: source?.description ? relationship.description : relationship.description.replace(GENERATED_DESCRIPTION, ''),
          properties: restoreAttributes(relationship.properties, source?.properties),
        };
      });
    // The LinkML export leaves out exclusive inheritance: the model never sees it.
    const nodeIds = new Map(nodes.map(({ id, caption }) => [caption, id]));
    const exclusive = graph.relationships
      .filter(({ relationshipType }) => relationshipType === RelationshipType.EXCLUSIVE_INHERITANCE)
      .flatMap((relationship) => {
        const fromId = nodeIds.get(captions.get(relationship.fromId) ?? '');
        const toId = nodeIds.get(captions.get(relationship.toId) ?? '');
        const exists = importedRelationships.some((r) =>
          !isAssociation(r) && r.fromId === fromId && r.toId === toId
        );
        return fromId && toId && !exists
          ? [{ ...relationship, id: `exclusive-${relationship.id}`, fromId, toId }]
          : [];
      });
    return {
      nodes,
      relationships: [...importedRelationships, ...exclusive],
      description: imported.description || graph.description,
      license: (imported.license as Graph['license']) || graph.license,
      nerGuidelines: imported.nerGuidelines || graph.nerGuidelines,
      reGuidelines: imported.reGuidelines || graph.reGuidelines,
      graphTypeMode: graph.graphTypeMode,
      style: graph.style,
    };
  };
  return {
    original,
    // The same graph after the conversion to LinkML and back
    baseline: toCanvasGraph(baseline),
    read: (text: string): { after: Graph; title?: string } => {
      const { schema, graph: imported } = parseGraph(text);
      if (baseline.nodes.length && !imported.nodes.length) {
        throw new Error('Empty graph returned');
      }
      return { after: toCanvasGraph(imported), title: schema.title };
    },
  };
};

/** Ask a model to change a copy of the schema. Nothing changes on the canvas. */
export const proposeChanges = async (text: string, request: ProposalRequest, options?: Parameters<typeof generate>[6]): Promise<Proposal> => {
  const { kind, graph, diagramName, ontologies, nodes, relationships } = request;
  const { original, baseline, read } = converter(request);
  const sent = kind !== 'Generate' && NEEDS_ANCESTORS.includes(kind)
    ? toYaml(fromGraph(diagramName, withPlainInheritance(graph), SpiresType.LINKML))
    : original;
  const returnedSchema = await generate(
    text,
    import.meta.env.VITE_OPENAI_GENERATE_ENDPOINT,
    kind === 'Generate' ? kind : CommandKind[kind],
    nodes.map((node) => ({ ...node, caption: toClassName(node.caption) })),
    relationships.map(toRelationshipClassNameFactory(graph.nodes)),
    sent,
    options
  );
  try {
    const { after, title } = read(returnedSchema);
    const differences = previewChanges(graph, baseline, after);
    const newName = title ? String(title) : diagramName;
    const available = new Set(ontologies.map(({ id }) => id.toLowerCase()));
    const unavailable = [...new Set([...returnedSchema.matchAll(/sqlite:obo:([\w-]+)/g)].map(([, id]) => id.toLowerCase()))]
      .filter((id) => !available.has(id) && !sent.toLowerCase().includes(`sqlite:obo:${id}`));
    return {
      ...differences,
      after,
      ...(unavailable.length ? { unavailable } : {}),
      diagramName: newName,
      ...(newName === diagramName ? {} : { renamed: { before: diagramName, after: newName } }),
      changed: differences.changes.length + differences.schemaChanges.length > 0 || newName !== diagramName,
    };
  } catch (error) {
    throw new InvalidProposal(error instanceof Error ? error.message : 'Invalid schema');
  }
};
