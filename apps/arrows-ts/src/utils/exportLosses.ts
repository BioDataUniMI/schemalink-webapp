import { SpiresType, formatClassCaptionForDisplay } from '@neo4j-arrows/linkml';
import { Attribute, BasicType, CollectionType, Graph, Navigation, Node, Relationship, RelationshipType, RequiredType } from '@neo4j-arrows/model';

export const PG_SCHEMA = 'PG-Schema';
export type SchemaFormat = typeof PG_SCHEMA | SpiresType;

/** Something in the schema that a format leaves out, and the entries that have it. */
export interface ExportLoss {
  feature: string;
  where: string[];
}

const PG_TYPES: string[] = [BasicType.STRING, BasicType.INTEGER, BasicType.BOOLEAN, BasicType.FLOAT, BasicType.DATE, BasicType.URIORCURIE];

/**
 * What the exported text does not say, among what the schema contains. The conditions follow what each export
 * writes, not only what its language could express: exportLosses.spec.ts compares them with the real output.
 */
export const exportLosses = (graph: Graph, format: SchemaFormat): ExportLoss[] => {
  const isPg = format === PG_SCHEMA;
  const isOO = format === SpiresType.LINKML_OO;
  const losses = new Map<string, Set<string>>();
  const lose = (when: unknown, feature: string, where?: string) => {
    if (!when) return;
    const entries = losses.get(feature) ?? new Set();
    if (where) entries.add(where);
    losses.set(feature, entries);
  };

  const caption = (id: string) => formatClassCaptionForDisplay(graph.nodes.find((node) => node.id === id)?.caption ?? '') || '(unnamed)';
  const relationshipName = ({ fromId, type, toId }: Relationship) => `${caption(fromId)} → ${type || '(unnamed)'} → ${caption(toId)}`;

  const checkTexts = (entity: Node | Relationship, where: string) => {
    lose(isPg && entity.description?.trim(), 'Descriptions', where);
    lose((isPg || isOO) && entity.examples?.length, 'Examples', where);
    lose(isPg && entity.ontologies?.length, 'Ontologies', where);
    lose((isPg || isOO) && entity.ieGuidelines?.trim(), 'IE guidelines', where);
    lose((isPg || isOO) && entity.pattern?.rules?.length, 'Patterns', where);
  };

  const checkAttributes = (entity: Node | Relationship, isRelationship: boolean, name: string) => {
    Object.entries<Attribute>(entity.properties ?? {}).forEach(([key, attribute]) => {
      const where = `${name}: ${key}`;
      const { collectionType, requiredType, range } = attribute;
      lose(isPg && attribute.description?.trim(), 'Attribute descriptions', where);
      const isPlainArray = collectionType === CollectionType.ARRAY && !attribute.dimensions;
      lose(collectionType && (isPg || isOO || (isPlainArray && !(isRelationship && format === SpiresType.LINKML_PG))),
        'Lists, sets and arrays', where);
      lose(isOO && requiredType === RequiredType.REQUIRED, 'Required attributes', where);
      lose((isOO || (isPg && isRelationship)) && requiredType === RequiredType.IDENTIFIER, 'Identifiers', where);
      lose(attribute.unique && (!isPg || (isRelationship && requiredType !== RequiredType.IDENTIFIER)), 'Unique attributes', where);
      lose(isPg && range === BasicType.URIORCURIE, 'URIORCURIE type (exported as STRING)', where);
      lose(isPg && isRelationship && range && !PG_TYPES.includes(range), 'Types of relationship attributes other than string, integer, boolean, float, date and uriorcurie', where);
    });
    (entity.constraints ?? []).forEach((constraint) => {
      if (constraint.type === 'disjoint') return;
      const isExported = isPg && (constraint.type === 'property_value' || (constraint.type === 'equal' && !isRelationship));
      lose(!isExported, 'Value constraints', `${name}: ${constraint.on}`);
    });
    // The PG-Schema export writes it only for classes
    lose(entity.open?.properties && (!isPg || isRelationship), 'Open attributes', name);
  };

  lose(isPg && graph.description?.trim(), 'Schema description');
  lose(isPg && graph.license, 'License');
  lose((isPg || isOO) && (graph.nerGuidelines?.trim() || graph.reGuidelines?.trim()), 'Schema guidelines');
  lose(!isPg && graph.graphTypeMode === 'Loose', 'Loose schema type');

  const parents = (id: string, type: RelationshipType) =>
    graph.relationships.filter(({ fromId, relationshipType }) => fromId === id && relationshipType === type);

  graph.nodes.forEach((node) => {
    const name = caption(node.id);
    checkTexts(node, name);
    checkAttributes(node, false, name);
    lose(isOO && node.abstract, 'Abstract classes', name);
    lose(!isPg && node.open?.class, 'Open classes', name);
    lose(!isPg && node.constraints?.some(({ type }) => type === 'disjoint'), 'Disjoint classes', name);
    lose(isOO && parents(node.id, RelationshipType.INHERITANCE).length > 1, 'Superclasses after the first one', name);
  });

  graph.relationships.forEach((relationship) => {
    const { fromId, toId, relationshipType } = relationship;
    if (relationshipType !== RelationshipType.ASSOCIATION) {
      const where = `${caption(fromId)} is a ${caption(toId)}`;
      const isExclusive = relationshipType === RelationshipType.EXCLUSIVE_INHERITANCE;
      // PG-Schema expresses it only as a choice between the superclasses of one class
      lose(isExclusive && (!isPg || parents(fromId, relationshipType).length < 2), 'Exclusive inheritance', where);
      lose(!isPg && !isExclusive && relationship.required === false, 'Optional inheritance', where);
      return;
    }
    const where = relationshipName(relationship);
    if (format === SpiresType.ER) {
      lose(true, 'Relationships', where);
      return;
    }
    checkTexts(relationship, where);
    if (isOO) lose(Object.keys(relationship.properties ?? {}).length, 'Relationship attributes', where);
    else checkAttributes(relationship, true, where);
    const { source_minimum_cardinality: sourceMin, source_maximum_cardinality: sourceMax,
      target_minimum_cardinality: targetMin, target_maximum_cardinality: targetMax } = relationship;
    lose((isPg || isOO) && (sourceMin || (sourceMax ?? 'N') !== 'N'), 'Source cardinalities', where);
    lose(isPg && ((targetMin ?? 0) > 1 || ![1, 'N'].includes(targetMax ?? 'N')), 'Target cardinalities other than 0, 1 and N', where);
    lose(!isOO && relationship.navigation === Navigation.Directional, 'Navigation', where);
  });

  return [...losses].map(([feature, where]) => ({ feature, where: [...where] }));
};
