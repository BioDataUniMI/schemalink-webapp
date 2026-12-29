import { Graph } from '@neo4j-arrows/model';
import { SpiresType, fromGraph, toGraph } from '../index';

const node = (id: string, caption: string) => ({
  id, caption, entityType: 'node', position: { x: 0, y: 0 }, style: {}, properties: {}, description: '', ontologies: [], examples: [],
});
const link = (id: string, fromId: string, toId: string, relationshipType: string, type = '') => ({
  id, fromId, toId, relationshipType, type, entityType: 'relationship', style: {}, properties: {}, description: '', ontologies: [], examples: [],
});

describe('imported relationships', () => {
  it('have different ids, also when some of them are inheritance', () => {
    const graph = {
      style: {}, nodes: [node('0', 'Person'), node('1', 'Patient'), node('2', 'Physician'), node('3', 'Hospital')],
      relationships: [
        link('0', '1', '0', 'INHERITANCE'), link('1', '2', '0', 'INHERITANCE'),
        link('2', '2', '3', 'ASSOCIATION', 'works at'), link('3', '2', '1', 'ASSOCIATION', 'treats'), link('4', '3', '1', 'ASSOCIATION', 'admits'),
      ],
    } as unknown as Graph;
    const { relationships } = toGraph(fromGraph('test', graph, SpiresType.LINKML), []);
    expect(relationships).toHaveLength(5);
    expect(new Set(relationships.map(({ id }) => id)).size).toBe(5);
  });
});
