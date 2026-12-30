import { Graph, Relationship, RelationshipType } from '@neo4j-arrows/model';
import { termIds } from '@neo4j-arrows/ontology-search';

const canHaveTerm = ({ relationshipType, type, ontologies }: Relationship) =>
  relationshipType === RelationshipType.ASSOCIATION && !!type?.trim() && !!ontologies?.length;

/** Whether the export has to look for the ontology terms of some relationships. */
export const needsTerms = (graph: Graph) => graph.relationships.some(canHaveTerm);

/**
 * A copy of the schema where each relationship has the term of its ontologies with the same name, and the names of
 * those without one. A term that comes from an imported file stays if no other is found.
 */
export const withOntologyTerms = async (graph: Graph): Promise<{ graph: Graph; missing: string[] }> => {
  const asked = graph.relationships.filter(canHaveTerm);
  let ids: (string | null)[] = [];
  if (asked.length) {
    try {
      ids = await termIds(asked.map(({ type, ontologies }) => ({ name: type, ontologies: (ontologies ?? []).map(({ id }) => id) })));
    } catch (error) {
      console.error('Ontology terms not found:', error);
    }
  }
  const found = new Map(asked.map((relationship, index) => [relationship, ids[index]]));
  const relationships = graph.relationships.map((relationship) => {
    const id = found.get(relationship);
    return id ? { ...relationship, term: { id, label: relationship.type } } : relationship;
  });
  const missing = relationships.filter((item) => canHaveTerm(item) && item.term?.label !== item.type).map(({ type }) => type);
  return { graph: { ...graph, relationships }, missing: [...new Set(missing)] };
};
