import { describe, expect, it } from 'vitest';
import { Graph, Node, Point, Relationship, RelationshipType, RequiredType } from '@neo4j-arrows/model';
import { inspectSchema, reviewPrompt } from './schemaChecks';

const node = (id: string, caption: string): Node => ({
  id, caption, entityType: 'node', position: new Point(0, 0), style: {},
  description: caption + ' details', properties: {},
});
const link = (id: string, fromId: string, toId: string): Relationship => ({
  id, fromId, toId, entityType: 'relationship', type: 'writes', properties: {},
  style: {}, description: '', relationshipType: RelationshipType.ASSOCIATION,
});
const graph = (): Graph => ({
  nodes: [node('a', 'Author'), node('b', 'Book'), node('c', 'Unrelated')],
  relationships: [{ ...link('r', 'a', 'b'), source_minimum_cardinality: 3, source_maximum_cardinality: 1 }],
  style: {},
});
const schema = { kind: 'schema' } as const;
const selected = { kind: 'class', id: 'a' } as const;
const edge = { kind: 'relationship', id: 'r' } as const;

describe('Detect inconsistencies', () => {
  it('distinguishes errors from design warnings without writing the graph', () => {
    const g = graph();
    const before = JSON.stringify(g);
    const { findings } = inspectSchema(g, schema);
    expect(findings.filter(f => f.severity === 'Error')).toHaveLength(1);
    expect(findings.some(f => f.subject === 'Unrelated' && f.message.includes('Isolated'))).toBe(true);
    expect(JSON.stringify(g)).toBe(before);
  });

  it('limits class checks and the AI prompt to the clicked class', () => {
    const result = inspectSchema(graph(), selected);
    expect(result.findings.map(f => f.subject)).toEqual(['Author']);
    expect(reviewPrompt(result)).not.toMatch(/Book|Unrelated|writes/);
  });

  it('reports the clicked link only and sends endpoint names without class details', () => {
    const result = inspectSchema(graph(), edge);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].message).toContain('3..1');
    expect(reviewPrompt(result)).toContain('Book');
    expect(reviewPrompt(result)).not.toMatch(/Unrelated|Book details|Author details/);
  });

  it.each([1, 'N'] as const)('allows 1..%s', maximum => {
    const g = graph();
    Object.assign(g.relationships[0], { source_minimum_cardinality: 1, source_maximum_cardinality: maximum });
    expect(inspectSchema(g, edge).findings).toEqual([]);
  });

  it('finds inheritance cycles without blaming a descendant', () => {
    const g = graph();
    g.relationships = [link('r','a','b'), link('s','b','a'), link('t','c','b')]
      .map(r => ({ ...r, relationshipType: RelationshipType.INHERITANCE }));
    expect(inspectSchema(g, selected).findings[0].message).toContain('Circular');
    expect(inspectSchema(g, edge).findings[0].message).toContain('cycle');
    expect(inspectSchema(g, {kind:'class', id:'c'}).findings).toEqual([]);
  });

  it('finds export collisions and invalid identifiers on the clicked class', () => {
    const g = graph();
    g.nodes[2].caption = 'author';
    const id = { description: '', requiredType: RequiredType.IDENTIFIER };
    g.nodes[0].properties = { 'My ID': id, my_id: id };
    const messages = inspectSchema(g, selected).findings.map(f => f.message);
    for (const text of ['Multiple classes', 'Several attributes', 'Multiple identifiers']) {
      expect(messages).toContainEqual(expect.stringContaining(text));
    }
  });

  it('flags missing endpoints and duplicates', () => {
    const g = graph();
    g.nodes.pop();
    g.nodes.pop();
    g.relationships.push(link('s','a','b'));
    expect(inspectSchema(g, edge).findings.map(f => f.message).join(' ')).toMatch(/Missing endpoint.*Duplicate/);
  });

  it('handles an empty schema', () => {
    expect(inspectSchema({ nodes: [], relationships: [], style: {} }, schema).findings).toEqual([]);
  });
});
