import { load } from 'js-yaml';
import { Graph } from '@neo4j-arrows/model';
import { LinkML, SpiresType, fromGraph, toEngineSchema, toGraph, toGraphPG, toYaml } from '../index';

const node = (id: string, caption: string) => ({ id, caption, entityType: 'node', description: '', properties: {}, style: {}, position: { x: 0, y: 0 }, ontologies: [], examples: [] });
const schema = (type: string, term?: object) => ({
  description: '', style: {}, nodes: [node('a', 'Gene'), node('b', 'Disease')],
  relationships: [{ id: 'r', type, term, fromId: 'a', toId: 'b', relationshipType: 'ASSOCIATION', entityType: 'relationship', description: '', properties: {}, style: {}, ontologies: [], examples: [] }],
}) as unknown as Graph;
const term = { id: 'RO:0003303', label: 'causes condition' };
const written = (graph: Graph, format: SpiresType) => load(toYaml(fromGraph('Test', graph, format))) as LinkML;
const identifier = ({ classes }: LinkML): any => {
  const block = Object.values(classes).find(({ is_a }) => is_a === 'RelationshipType') ?? Object.values(classes).find(({ is_a }) => is_a === 'Edge');
  return (block?.attributes?.['id'] ?? block?.slot_usage?.['predicate']);
};
const FORMATS = [SpiresType.LINKML, SpiresType.RE, SpiresType.LINKML_PG];

describe.each(FORMATS)('the predicates of %s', (format) => {
  it('have the identifier of the term and the name', () => {
    expect(identifier(written(schema('causes condition', term), format))).toEqual({ pattern: 'RO:0003303', equals_string: 'causes condition' });
    expect(toYaml(fromGraph('Test', schema('causes condition', term), format))).toMatch(/pattern: 'RO:0003303'\n +equals_string: 'causes condition'/);
  });

  it('have only the name without a term, or if the relationship was renamed', () => {
    expect(identifier(written(schema('causes condition'), format))).toEqual({ equals_string: 'causes condition' });
    expect(identifier(written(schema('worsens', term), format))).toEqual({ equals_string: 'worsens' });
  });

  it.each(["isn't part of", 'is: a # kind', '"quoted"', 'a'.repeat(60) + ' ' + 'b'.repeat(60), 'yes', '42', 'RO:0003303', '患者 – è'])('keep the name %s after an import', (type) => {
    const read = (format === SpiresType.LINKML_PG ? toGraphPG : toGraph)(written(schema(type, { ...term, label: type }), format), []).relationships[0];
    expect(read).toMatchObject({ type, term: { id: 'RO:0003303', label: type } });
  });
});

it.each(['miRNA', 'GO term', 'NUTS2', "Crohn's disease"])('LinkML PG keeps the relationships of %s', (caption) => {
  const graph = schema('causes condition', term);
  graph.nodes[0].caption = caption;
  const classes = written(graph, SpiresType.LINKML_PG).classes;
  const edge = Object.values(classes).find(({ slot_usage }) => slot_usage?.['subject'])?.is_a as string;
  expect(classes[edge]?.is_a).toBe('Edge');
});

describe('older files', () => {
  const old = (id: object) => {
    const linkML = written(schema('x'), SpiresType.LINKML);
    Object.assign(identifier(linkML), { equals_string: undefined }, id);
    return toGraph(linkML, []).relationships[0];
  };
  it('have the name in the pattern', () => {
    expect(old({ pattern: 'treats' })).toMatchObject({ type: 'treats' });
    expect(old({ pattern: 'treats' }).term).toBeUndefined();
    expect(old({ pattern: '^RO:[0-9]+$', equals_string: 'treats' })).toMatchObject({ type: 'treats' });
    expect(old({}).type).toBe('');
  });
});

describe('the schema for the extraction engine', () => {
  it('has the name in the pattern, which is where the engine reads it', () => {
    const sent = toEngineSchema(toYaml(fromGraph('Test', schema("isn't cured by", { ...term, label: "isn't cured by" }), SpiresType.RE)), toYaml);
    expect(identifier(load(sent) as LinkML)).toEqual({ pattern: "isn't cured by" });
  });
  it('stays as it is if it is older or unreadable', () => {
    const text = "classes:\n  P:\n    is_a: RelationshipType\n    attributes:\n      id:\n        pattern: 'treats'\n";
    [text, 'classes: [', '', 'classes: {P: }', 'text'].forEach((item) => expect(toEngineSchema(item, toYaml)).toBe(item));
  });
});
