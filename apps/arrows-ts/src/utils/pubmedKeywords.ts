import type { SchemaSummary } from '@neo4j-arrows/api';
import type { Graph } from '@neo4j-arrows/model';

// Limits match the request model of the API.
const MAX_ITEMS = 100;
const clip = (value: unknown, length: number) =>
  String(value ?? '').trim().slice(0, length);

/** The part of the schema that matters for finding articles. */
export const summarizeSchema = (
  graph: Pick<Graph, 'nodes' | 'relationships'>,
  title = ''
): SchemaSummary => {
  const names = new Map(
    graph.nodes.map((node) => [node.id, clip(node.caption, 200)])
  );
  return {
    title: clip(title, 300),
    entities: graph.nodes
      .filter((node) => names.get(node.id))
      .slice(0, MAX_ITEMS)
      .map((node) => ({
        name: names.get(node.id) as string,
        description: clip(node.description, 300),
      })),
    // Inheritance has no type and says nothing about the literature.
    relations: graph.relationships
      .map((relationship) => ({
        subject: names.get(relationship.fromId) || '',
        predicate: clip(relationship.type, 200),
        object: names.get(relationship.toId) || '',
      }))
      .filter((r) => r.subject && r.predicate && r.object)
      .slice(0, MAX_ITEMS),
  };
};

export const buildPubmedQuery = (
  keywords: string[],
  operator: 'AND' | 'OR'
): string =>
  keywords
    .map((keyword) => keyword.trim())
    .filter(Boolean)
    .map((keyword) => `(${keyword})`)
    .join(` ${operator} `);
