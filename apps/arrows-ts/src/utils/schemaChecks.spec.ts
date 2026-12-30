import { describe, expect, it } from 'vitest';
import { Graph, Node, Point, Relationship, RelationshipType, RequiredType } from '@neo4j-arrows/model';
import { correctionPrompt, inspectSchema } from './schemaChecks';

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

  it('limits class checks to the clicked class', () => {
    const result = inspectSchema(graph(), selected);
    expect(result.findings.map(f => f.subject)).toEqual(['Author']);
  });

  it('reports the clicked link only', () => {
    const result = inspectSchema(graph(), edge);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].message).toContain('3..1');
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

  it('reports exclusive inheritance without alternatives, on the link and on its classes', () => {
    const g = graph();
    const exclusive = { relationshipType: RelationshipType.EXCLUSIVE_INHERITANCE, type: undefined as any };
    g.relationships = [{ ...link('r', 'a', 'b'), ...exclusive }];
    const found = (target: Parameters<typeof inspectSchema>[1]) =>
      inspectSchema(g, target).findings.filter(f => f.message.includes('at least two child'));
    for (const target of [schema, edge, selected, { kind: 'class', id: 'b' } as const]) {
      expect(found(target)).toEqual([expect.objectContaining({ severity: 'Error', subject: 'Author → inherits from → Book' })]);
    }
    expect(found({ kind: 'class', id: 'c' })).toEqual([]);
    g.relationships.push({ ...link('s', 'c', 'b'), ...exclusive });
    expect(found(schema)).toEqual([]);
  });

  it('compares names ignoring case, as the inspector does', () => {
    const g = graph();
    g.nodes[0].caption = 'MiRNA';
    g.nodes[2].caption = 'Mirna';
    g.relationships = [{ ...link('r', 'a', 'b'), type: 'hasPart' }, { ...link('s', 'a', 'b'), type: 'haspart' }];
    const messages = inspectSchema(g, schema).findings.map(f => f.message).join(' ');
    expect(messages).toContain('Multiple classes');
    expect(messages).toContain('Duplicate relationship');
  });

  it('checks the ontologies once they are loaded', () => {
    const g = graph();
    const ontology = { id: 'ro', name: 'RO', description: '', namespace: '', annotator: '', properties: ['Part of'] };
    g.relationships = [{ ...link('r', 'a', 'b'), ontologies: [ontology] }];
    g.nodes[0].ontologies = [{ ...ontology, id: 'mine' }];
    const messages = (ontologies: typeof ontology[]) =>
      inspectSchema(g, schema, ontologies).findings.map(f => f.message).join(' ');
    expect(messages([])).not.toMatch(/ontolog/i);
    expect(messages([ontology])).toMatch(/"mine" is not among.*do not contain the current relationship name/);
    g.relationships[0].type = 'part of';
    expect(messages([ontology])).not.toContain('do not contain');
  });

  it('warns when a child class has the same ontology as its parent', () => {
    const g = graph();
    const ontology = (id: string) => ({ id, name: id, description: '', namespace: '', annotator: '' });
    g.nodes[0].ontologies = [ontology('go'), ontology('so')];
    g.nodes[1].ontologies = [ontology('go')];
    g.relationships = [{ ...link('r', 'a', 'b'), relationshipType: RelationshipType.INHERITANCE }];
    const found = (target: Parameters<typeof inspectSchema>[1]) =>
      inspectSchema(g, target).findings.filter(f => f.message.includes('same ontology'));
    for (const target of [schema, edge, selected, { kind: 'class', id: 'b' } as const]) {
      expect(found(target)).toEqual([expect.objectContaining({ severity: 'Warning', subject: 'Author',
        message: 'This class has the same ontology annotation as its ancestor class "Book" (go).' })]);
    }
    g.nodes[1].ontologies = [ontology('chebi')];
    expect(found(schema)).toEqual([]);
    g.nodes[1].ontologies = [ontology('go')];
    g.relationships[0].relationshipType = RelationshipType.ASSOCIATION;
    expect(found(schema)).toEqual([]);
  });

  it('compares ontologies with every ancestor, also through cycles', () => {
    const g = graph();
    const ontology = (id: string) => ({ id, name: id, description: '', namespace: '', annotator: '' });
    const inherit = (id: string, from: string, to: string) =>
      ({ ...link(id, from, to), relationshipType: RelationshipType.INHERITANCE });
    const found = (target: Parameters<typeof inspectSchema>[1]) =>
      inspectSchema(g, target).findings.filter(f => f.message.includes('same ontology')).map(f => [f.subject, f.message]);
    const [a, b, c] = g.nodes;
    b.caption = 'Middle';
    c.caption = 'Top';
    a.ontologies = [ontology('go')];
    c.ontologies = [ontology('go')];
    g.relationships = [inherit('r', 'a', 'b'), inherit('s', 'b', 'c')];
    const grandparent = [['Author', 'This class has the same ontology annotation as its ancestor class "Top" (go).']];
    expect(found(schema)).toEqual(grandparent);
    expect(found({ kind: 'class', id: 'c' })).toEqual(grandparent);
    expect(found({ kind: 'class', id: 'b' })).toEqual([]);
    b.ontologies = [ontology('go')];
    expect(found({ kind: 'class', id: 'a' })).toEqual([
      ['Author', 'This class has the same ontology annotation as its ancestor classes "Middle" (go), "Top" (go).']]);
    g.relationships.push(inherit('t', 'c', 'a'));
    expect(found(schema)).toHaveLength(3);
  });

  it('offers corrections that solve each problem and change nothing else', () => {
    const attribute = (more = {}) => ({ description: '', range: 'string', requiredType: RequiredType.REQUIRED, ...more });
    const identifier = { requiredType: RequiredType.IDENTIFIER };
    const ontologies = ['go', 'ro'].map(id =>
      ({ id, name: id, description: '', namespace: '', annotator: '', properties: ['part of'] }));
    const g = graph();
    const [a, b, c] = g.nodes;
    a.ontologies = [ontologies[0], { ...ontologies[0], id: 'mine' }];
    a.properties = { 'full name': attribute(), full_name: attribute(), code: attribute({ ...identifier, collectionType: 'list' }), key: attribute(identifier) };
    a.constraints = [{ on: 'gone', type: 'property_value', operator: '=', value: 1 }, { on: 'full_name', type: 'property_value', operator: '=', value: 1 }];
    b.ontologies = [ontologies[0]];
    c.caption = 'author';
    g.nodes.push(node('d', 'Alone'));
    g.relationships = [
      { ...link('r', 'a', 'b'), relationshipType: RelationshipType.EXCLUSIVE_INHERITANCE },
      { ...link('s', 'b', 'c'), source_minimum_cardinality: 3, source_maximum_cardinality: 1, ontologies: [ontologies[1]] },
      link('t', 'b', 'c'), link('u', 'b', 'gone'),
    ];
    const before = JSON.stringify(g);
    let current = g;
    for (let step = 0; step < 40; step++) {
      const { findings } = inspectSchema(current, schema, ontologies);
      const finding = findings.find(({ fixes }) => fixes.length);
      if (!finding) break;
      const [fix] = finding.fixes;
      const next = fix.apply(current);
      const same = (item: typeof finding) => item.message === finding.message && item.entity.id === finding.entity.id;
      expect(inspectSchema(next, schema, ontologies).findings.filter(same), finding.message).toEqual([]);
      expect(fix.apply(next)).toEqual(next);
      current = next;
    }
    expect(inspectSchema(current, schema, ontologies).findings).toEqual([]);
    expect(JSON.stringify(g)).toBe(before);
    expect(current.nodes.map(n => n.caption)).toEqual(['Author2', 'Book', 'author']);
    expect(Object.keys(current.nodes[0].properties)).toEqual(['full name', 'full_name_2', 'code', 'key']);
    expect(current.nodes[0].constraints).toEqual([{ on: 'full_name_2', type: 'property_value', operator: '=', value: 1 }]);
  });

  it('asks the model only for what it can correct', () => {
    const g = graph();
    g.relationships.push({ ...link('e', 'c', 'b'), relationshipType: RelationshipType.EXCLUSIVE_INHERITANCE });
    const prompt = correctionPrompt(inspectSchema(g, schema));
    expect(prompt).toContain('Author → writes → Book: Invalid source cardinality');
    expect(prompt).not.toMatch(/Exclusive|identifier/);
    g.relationships = [];
    expect(correctionPrompt({ findings: [] })).toBe('');
  });

  it('handles an empty schema', () => {
    expect(inspectSchema({ nodes: [], relationships: [], style: {} }, schema).findings).toEqual([]);
  });

  it('warns when a class repeats an attribute that it inherits', () => {
    const inheritance = (id: string, from: string, to: string) => ({ ...link(id, from, to), relationshipType: RelationshipType.INHERITANCE });
    const attribute = { description: '', range: 'string', requiredType: RequiredType.REQUIRED };
    const g = graph();
    // Author is a Book, which is an Unrelated
    g.relationships = [inheritance('r', 'a', 'b'), inheritance('s', 'b', 'c')];
    const [a, b, c] = g.nodes;
    const found = (target: Parameters<typeof inspectSchema>[1] = schema) =>
      inspectSchema(g, target).findings.filter(({ issue }) => issue === 'repeated_attribute');
    c.properties = { 'Full name': attribute, code: attribute };
    a.properties = { full_name: { ...attribute, description: 'Another text' }, own: attribute };
    const message = 'This class repeats attributes that it already inherits from its ancestor class "Unrelated" (full_name).';
    for (const target of [schema, selected, edge, { kind: 'class', id: 'c' } as const]) {
      expect(found(target)).toEqual([expect.objectContaining({ subject: 'Author', message, severity: 'Warning', field: 'attributes' })]);
    }
    expect(Object.keys(found()[0].fixes[0].apply(g).nodes[0].properties)).toEqual(['own']);

    // Something is different: type, required, collection or constraints
    for (const change of [{ range: 'integer' }, { requiredType: RequiredType.IDENTIFIER }, { requiredType: RequiredType.OPTIONAL }, { collectionType: 'list' as any }]) {
      a.properties = { full_name: { ...attribute, ...change } };
      expect(found()).toEqual([]);
    }
    a.properties = { full_name: attribute };
    a.constraints = [{ on: 'full_name', type: 'starts_with', value: 'A' } as any];
    expect(found()).toEqual([]);
    a.constraints = undefined;

    // The nearest definition counts
    b.properties = { full_name: { ...attribute, range: 'integer' } };
    expect(found().map(({ subject }) => subject)).toEqual([]);
    b.properties = {};
    // In a cycle, removing it from both would lose it
    g.relationships.push(inheritance('t', 'c', 'a'));
    expect(found()).toEqual([]);
  });
});
