import { expect, it } from 'vitest';
import { Graph } from '@neo4j-arrows/model';
import { SpiresType, fromGraph, toGraph, toGraphPG } from '../index';

const node = (id: string, caption: string, extra = {}) => ({
  id, caption, entityType: 'node', description: '', style: {}, properties: {}, position: { x: 0, y: 0 }, ...extra,
});
const graph = {
  style: {}, description: '', nerGuidelines: 'NER', reGuidelines: 'RE',
  nodes: [node('0', 'Author', { ieGuidelines: 'Author rules' }), node('1', 'Book')],
  relationships: [{
    id: '0', fromId: '0', toId: '1', type: 'writes', entityType: 'relationship', relationshipType: 'ASSOCIATION',
    description: '', style: {}, properties: {}, ieGuidelines: 'Link rules',
  }],
} as unknown as Graph;

it.each([[SpiresType.LINKML, toGraph], [SpiresType.LINKML_PG, toGraphPG]])('exports edited guidelines after an import (%s)', (type, parse) => {
  const imported = parse(fromGraph('Demo', graph, type), []);
  expect(imported).toMatchObject({
    nerGuidelines: 'NER', reGuidelines: 'RE',
    nodes: expect.arrayContaining([expect.objectContaining({ caption: 'Author', ieGuidelines: 'Author rules' })]),
    relationships: [{ ieGuidelines: 'Link rules' }],
  });
  const relationships = imported.relationships.map((r) => ({ ...r, ieGuidelines: 'Edited rules' }));
  const exported = JSON.stringify(fromGraph('Demo', { ...imported, relationships } as unknown as Graph, type));
  expect(exported).toContain('Edited rules');
  expect(exported).not.toContain('Link rules');
});
