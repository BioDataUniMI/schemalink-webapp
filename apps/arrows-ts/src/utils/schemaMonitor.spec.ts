import { describe, expect, it } from 'vitest';
import { CommandKind, Graph, License, Node, Point, Relationship, RelationshipType, RequiredType } from '@neo4j-arrows/model';
import { Verdicts, entityKey, monitorFindings, schemaStatus, summarizeSchema } from './schemaMonitor';
import { solvingRequest } from './intelligentOperations';
import { fingerprint } from './fingerprint';
import { contentKey, joinConcerns, toConcerns } from './schemaMeaning';

const ontologies = [{ id: 'go', name: 'GO', description: '', namespace: '', annotator: '' }];
const properties = { name: { description: '', range: 'string', requiredType: RequiredType.OPTIONAL } };
const node = (id: string, caption: string, more: Partial<Node> = {}): Node => ({
  id, caption, entityType: 'node', position: new Point(0, 0), style: {}, description: 'Something.', properties, ontologies, ...more,
});
const link = (id: string, fromId: string, toId: string, more: Partial<Relationship> = {}): Relationship => ({
  id, fromId, toId, entityType: 'relationship', type: 'writes', properties: {}, style: {}, description: 'Something.',
  relationshipType: RelationshipType.ASSOCIATION, ...more,
});
const inheritance = { relationshipType: RelationshipType.INHERITANCE, type: undefined as any };
const graph = (): Graph => ({
  nodes: [node('a', 'Author'), node('b', 'Book'), node('n', 'Novel', { properties: {} }), node('x', ' ')],
  relationships: [link('r', 'a', 'b'), link('i', 'n', 'b', inheritance), link('u', 'a', 'b', { type: '' })],
  style: {}, description: 'Books.', nerGuidelines: 'Ignore pronouns.', reGuidelines: 'Ignore negations.', license: License.CREATIVE_COMMONS_1_0,
});
const SCHEMA_KEYS = ['schema|description', 'schema|entity_guidelines', 'schema|relation_guidelines'];
const verdictsFor = (g: Graph, problems: Record<string, object> = {}): Verdicts => {
  const { classes, relationships, schema_texts } = summarizeSchema(g);
  const names = classes.map(({ name }) => name).sort();
  return new Map([
    ...[...classes, ...relationships].map((entry): [string, any] => [contentKey(entry), problems[entry.id] ?? null]),
    ...Object.entries(schema_texts).map(([id, text]): [string, any] => [fingerprint(JSON.stringify([id, text, names])), problems[id] ?? null]),
  ]);
};

describe('Schema monitor', () => {
  it('sends names and content, without unnamed entries', () => {
    const { classes, relationships } = summarizeSchema(graph());
    expect(classes.map(({ name, parents }) => [name, parents])).toEqual([['Author', []], ['Book', []], ['Novel', ['Book']]]);
    expect(relationships).toEqual([expect.objectContaining({ id: 'r', subject: 'Author', predicate: 'writes', object: 'Book' })]);
  });

  it('is green only when nothing is missing, counting inherited attributes', () => {
    const g = graph();
    g.nodes.pop();
    g.relationships.pop();
    const { findings, pending } = monitorFindings(g, verdictsFor(g));
    expect(findings).toEqual([]);
    expect([...schemaStatus(g, findings, pending)]).toEqual([...SCHEMA_KEYS, 'class|a', 'class|b', 'class|n', 'relationship|r'].map(key => [key, 'good']));
  });

  it('proposes operations for what is missing and for the problems of the model', () => {
    const g = graph();
    g.nodes[0] = node('a', 'Author', { description: '', ontologies: [], properties: {} });
    const { findings, pending } = monitorFindings(g, verdictsFor(g, {
      b: { status: 'yellow', issue: 'unclear_name', reason: 'Too vague.', operation: 'FixClassName' },
      r: { status: 'red', issue: 'wrong_direction', reason: '', operation: 'FixInconsistencies' },
    }));
    const kinds = (id: string) => findings.filter(({ entity }) => entity.kind !== 'schema' && entity.id === id).flatMap(({ operations }) => operations?.map(({ kind }) => kind));
    expect(kinds('a')).toEqual([CommandKind.AnnotateClassDescription, CommandKind.AddAttributesToClass, CommandKind.AnnotateClassOntology]);
    expect(kinds('b')).toEqual([CommandKind.FixClassName]);
    // To turn it around, no model is needed
    expect(kinds('r')).toEqual([]);
    expect(findings.find(({ entity }) => entity.kind !== 'schema' && entity.id === 'b')?.message).toBe('The name is not clear. Too vague.');
    const status = schemaStatus(g, findings, pending);
    expect([status.get('class|a'), status.get('class|b'), status.get('relationship|r')]).toEqual(['improve', 'improve', 'wrong']);
  });

  it('checks again only what changed, not what moved', () => {
    const g = graph();
    const verdicts = verdictsFor(g);
    g.nodes[0] = { ...g.nodes[0], position: new Point(50, 50) };
    expect(monitorFindings(g, verdicts).pending.size).toBe(0);
    g.nodes[0] = { ...g.nodes[0], description: 'A person.' };
    expect([...monitorFindings(g, verdicts).pending]).toEqual(['class|a']);
  });

  it('reports the texts about the schema that are missing or wrong', () => {
    const g: Graph = { ...graph(), nerGuidelines: ' ', license: undefined };
    const { findings, pending } = monitorFindings(g, verdictsFor(g, {
      description: { status: 'red', issue: 'wrong_description', reason: 'Not about books.', operation: 'AnnotateSchemaDescription' },
    }));
    const schema = findings.filter(({ entity }) => entity.kind === 'schema');
    expect(schema.map(({ severity, message, operations }) => [severity, message, operations?.[0].kind])).toEqual([
      ['Error', 'The description does not match. Not about books.', CommandKind.AnnotateSchemaDescription],
      ['Warning', 'No guidelines for entities.', CommandKind.GenerateSchemaGuidelines],
      ['Note', expect.stringContaining('No license'), undefined],
    ]);
    expect(schemaStatus(g, findings, pending).get('schema|description')).toBe('wrong');
  });

  it('checks the texts again when the classes change, unless the user accepted them', () => {
    const g = graph();
    const verdicts = verdictsFor(g);
    g.nodes[0] = node('a', 'Writer');
    expect([...monitorFindings(g, verdicts).pending]).toContain('schema|description');
    const accepted = new Set(Object.entries(summarizeSchema(g).schema_texts).map((text) => fingerprint(JSON.stringify(text))));
    expect([...monitorFindings(g, verdicts, [], accepted).pending]).not.toContain('schema|description');
  });

  it('watches the name of the schema', () => {
    const g = graph();
    const about = (name?: string, verdicts: Verdicts = new Map()) => {
      const { findings, pending } = monitorFindings(g, verdicts, [], new Set(), name);
      return { found: findings.filter(({ entity }) => entityKey(entity) === 'schema|name'), pending: pending.has('schema|name') };
    };
    expect(about()).toEqual({ found: [], pending: false });
    expect(about('Untitled schema')).toMatchObject({ found: [{ severity: 'Warning', operations: [{ kind: CommandKind.SuggestSchemaName }] }], pending: false });
    expect(summarizeSchema(g, 'Books').schema_texts.name).toBe('Books');
    expect(about('Books')).toEqual({ found: [], pending: true });
    expect(schemaStatus(g, [], new Set(), 'Books').get('schema|name')).toBe('good');
  });

  describe('comparison of meanings', () => {
    const problem = (id: string, issue: string, related: string[] = [], more: object = {}) => ({
      kind: 'class' as const, id, status: 'yellow' as const, issue, reason: 'Because.', related,
      operation: 'FixInconsistencies', operations: ['FixInconsistencies', 'MergeEquivalentClasses'], ...more,
    });
    const found = (g: Graph, problems: any[], before = g) =>
      monitorFindings(g, verdictsFor(g), toConcerns(problems, summarizeSchema(before))).findings.filter(({ monitorKey }) => monitorKey);

    it('proposes the operations made for a problem, on all the entries that it involves', () => {
      const [finding] = found(graph(), [problem('a', 'missing_parent', ['b'])]);
      expect(finding).toMatchObject({ severity: 'Warning', subject: 'Author', related: ['b'], message: 'An inheritance is missing. Because.' });
      // The general correction is not needed: there is one that needs no model
      expect(finding.operations?.map(({ kind }) => kind)).toEqual([CommandKind.MergeEquivalentClasses]);
      expect(finding.fixes.map(({ label }) => label)).toEqual(['Make it a kind of Book']);
      const { relationships } = finding.fixes[0].apply(graph());
      expect(relationships[relationships.length - 1]).toMatchObject({ fromId: 'a', toId: 'b', relationshipType: 'INHERITANCE' });
      expect(finding.fixes[0].apply(finding.fixes[0].apply(graph())).relationships).toHaveLength(relationships.length);
      const labels = (issue: string, operations: string[]) => found(graph(), [problem('a', issue, [], { operations })])[0].operations?.map(({ label }) => label);
      expect(labels('hidden_relationship', ['FixInconsistencies', 'SuggestRelationships'])).toEqual(['Turn it into a relationship']);
      expect(labels('single_instance', ['FixInconsistencies', 'AddParentClass'])).toEqual(['Add a parent class']);
      expect(found(graph(), [problem('a', 'hidden_relationship', ['b'], { status: 'note' })])[0])
        .toMatchObject({ severity: 'Note', forModel: false });
    });

    it('offers to remove what is wrong without a model', () => {
      const g = graph();
      g.nodes[0] = { ...g.nodes[0], examples: ['Calvino', 'banana'] };
      const [ontology, example] = found(g, [problem('a', 'unrelated_ontology', [], { values: ['go'] }), problem('a', 'wrong_example', [], { values: ['banana'] })]);
      expect(ontology.fixes[0].apply(g).nodes[0].ontologies).toEqual([]);
      expect(example.fixes[0]).toMatchObject({ label: 'Remove banana' });
      expect(example.fixes[0].apply(g).nodes[0].examples).toEqual(['Calvino']);
      const [repeated] = found(g, [problem('r', 'repeated_relationship', [], { kind: 'relationship' })]);
      expect(repeated.fixes[0].apply(g).relationships.map(({ id }) => id)).toEqual(['i', 'u']);
    });

    it('turns a relationship around without a model', () => {
      const g = graph();
      g.relationships[0] = { ...g.relationships[0], source_minimum_cardinality: 1, source_maximum_cardinality: 1, target_maximum_cardinality: 'N' };
      const wrong = problem('r', 'wrong_direction', [], { kind: 'relationship', status: 'red' });
      const [finding] = found(g, [wrong]);
      expect(finding).toMatchObject({ severity: 'Error', forModel: false, operations: [], fixes: [{ label: 'Reverse relationship' }] });
      const once = finding.fixes[0].apply(g);
      expect(once.relationships[0]).toMatchObject({
        id: 'r', type: 'writes', fromId: 'b', toId: 'a', target_minimum_cardinality: 1, target_maximum_cardinality: 1, source_maximum_cardinality: 'N',
      });
      expect(finding.fixes[0].apply(once)).toEqual(once);
      // The right one is already there
      g.relationships.push(link('w', 'b', 'a', { type: 'Writes' }));
      const [double] = found(g, [wrong]);
      expect(double.fixes.map(({ label }) => label)).toEqual(['Delete relationship']);
    });

    it('merges two equal classes without a model, keeping what only one of them has', () => {
      const [id, optional] = [RequiredType.IDENTIFIER, RequiredType.OPTIONAL].map((requiredType) => ({ description: '', range: 'string', requiredType }));
      const g: Graph = {
        style: {}, nodes: [
          node('a', 'Drug', { description: '', properties: { code: id }, examples: ['aspirin'] }),
          node('b', 'Medicine', { description: 'A substance.', properties: { Code: optional, atc: id }, examples: ['aspirin', 'ibuprofen'], ontologies: [{ ...ontologies[0], id: 'chebi' }],
            constraints: [{ type: 'disjoint', node: 'Drug' }] }),
          node('p', 'Patient', { properties: { main: { ...optional, range: 'Medicine' } }, constraints: [{ type: 'disjoint', node: 'Medicine' }] }),
          node('s', 'Syrup'),
        ],
        relationships: [link('1', 'p', 'a', { type: 'takes' }), link('2', 'p', 'b', { type: 'takes' }), link('3', 'p', 'b', { type: 'avoids' }), link('4', 's', 'b', inheritance)],
      };
      const [finding] = found(g, [problem('a', 'same_meaning', ['b'])]);
      expect(finding).toMatchObject({ forModel: false, operations: [], fixes: [{ label: 'Merge into Drug' }, { label: 'Merge into Medicine' }] });
      const merged = finding.fixes[0].apply(g);
      expect(merged.nodes.map(({ caption }) => caption)).toEqual(['Drug', 'Patient', 'Syrup']);
      expect(merged.nodes[0]).toMatchObject({ description: 'A substance.', properties: { code: id, atc: optional }, examples: ['aspirin', 'ibuprofen'], constraints: [] });
      expect(merged.nodes[0].ontologies).toHaveLength(2);
      expect(merged.nodes[1]).toMatchObject({ properties: { main: { range: 'Drug' } }, constraints: [{ type: 'disjoint', node: 'Drug' }] });
      expect(merged.relationships.map(({ id: key, fromId, toId }) => [key, fromId, toId])).toEqual([['1', 'p', 'a'], ['3', 'p', 'a'], ['4', 's', 'a']]);
      expect(finding.fixes[0].apply(merged)).toEqual(merged);
      // A class is not the same as its ancestor: only a model can tell what to do
      g.relationships.push(link('5', 'a', 'b', inheritance));
      expect(found(g, [problem('a', 'same_meaning', ['b'])])[0]).toMatchObject({ fixes: [], forModel: true });
    });

    it('moves a relationship to the class that it is about, once for all its subclasses', () => {
      const g: Graph = {
        style: {}, nodes: [node('p', 'Person'), node('s', 'Student'), node('t', 'Teacher'), node('c', 'City')],
        relationships: [link('1', 's', 'p', inheritance), link('2', 't', 'p', inheritance), link('3', 's', 'c', { type: 'lives in' }), link('4', 't', 'c', { type: 'lives in' }),
          link('5', 't', 'c', { type: 'works in' })],
      };
      const [finding] = found(g, [problem('3', 'misplaced_relationship', [], { kind: 'relationship', values: ['subject', 'Person'] })]);
      expect(finding).toMatchObject({ forModel: false, operations: [], fixes: [{ label: 'Move to Person' }] });
      const moved = finding.fixes[0].apply(g);
      expect(moved.relationships.map(({ id, fromId }) => [id, fromId])).toEqual([['1', 's'], ['2', 't'], ['3', 'p'], ['5', 't']]);
      expect(finding.fixes[0].apply(moved)).toEqual(moved);
      // To a class that is not above, only this one moves
      const [other] = found(g, [problem('3', 'misplaced_relationship', [], { kind: 'relationship', values: ['object', 'Teacher'] })]);
      expect(other.fixes[0].apply(g).relationships.map(({ id, toId }) => [id, toId])).toEqual([['1', 'p'], ['2', 'p'], ['3', 't'], ['4', 'c'], ['5', 'c']]);
    });

    it('does not correct the direction of a relationship to move', () => {
      const about = (id: string, issue: string) => problem(id, issue, [], { kind: 'relationship' });
      const [moved, others] = [[about('r', 'misplaced_relationship')], [about('r', 'wrong_direction'), about('r', 'unclear_name'), about('u', 'wrong_direction')]]
        .map((problems) => problems.map((item) => ({ problem: item, content: '', name: '', related: [] })));
      expect(joinConcerns(moved, others).map(({ problem: { id, issue } }) => `${id} ${issue}`)).toEqual(['r misplaced_relationship', 'r unclear_name', 'u wrong_direction']);
    });

    it('asks for a common parent of all the classes that need it', () => {
      const [finding] = found(graph(), [problem('a', 'common_parent', ['b', 'n'], { operations: ['ExtractSuperclass'], reason: 'A class Work could be their parent.' })]);
      expect(finding.operations).toEqual([{ kind: CommandKind.ExtractSuperclass, label: 'Create the parent class' }]);
      const { nodes, prompt, related } = solvingRequest(graph(), finding, CommandKind.ExtractSuperclass);
      expect(nodes.map(({ id }) => id)).toEqual(['a', 'b', 'n']);
      expect(related).toEqual(['b', 'n']);
      expect(prompt).toContain('A class Work could be their parent.');
    });

    it('offers to connect a separate part, until something connects it', () => {
      const g: Graph = { style: {}, nodes: [node('g', 'Gene'), node('p', 'Protein'), node('d', 'Disease'), node('e', 'Illness')], relationships: [link('1', 'g', 'p'), link('2', 'e', 'd', inheritance)] };
      const separate = problem('g', 'separate_part', ['d'], { operations: ['SuggestRelationships'], reason: 'Such as: Gene causes Disease.' });
      const [finding] = found(g, [separate]);
      expect(finding).toMatchObject({ severity: 'Warning', related: ['d'], operations: [{ kind: CommandKind.SuggestRelationships }] });
      const { nodes, prompt } = solvingRequest(g, finding, CommandKind.SuggestRelationships);
      expect(nodes.map(({ id }) => id)).toEqual(['g', 'd']);
      expect(prompt).toContain('Gene causes Disease');
      expect(found(g, [{ ...separate, status: 'note', operation: '', operations: [] }])[0]).toMatchObject({ severity: 'Note', operations: [], fixes: [] });
      // Also through other classes
      expect(found({ ...g, relationships: [...g.relationships, link('3', 'p', 'e')] }, [separate])).toEqual([]);
    });

    it('can also only remove what a model would correct', () => {
      const g = graph();
      const [implausible, parent] = found(g, [problem('r', 'implausible', [], { kind: 'relationship' }), problem('n', 'wrong_parent')]);
      expect(implausible.fixes.map(({ label }) => label)).toEqual(['Delete relationship']);
      expect(implausible.operations).not.toEqual([]);
      expect(parent.fixes.map(({ label }) => label)).toEqual(['Not a kind of Book']);
      expect(parent.operations).not.toEqual([]);
      expect(parent.fixes[0].apply(g).relationships.map(({ id }) => id)).toEqual(['r', 'u']);
    });

    it('follows the entries when their ids change, and forgets those that changed or disappeared', () => {
      const problems = [problem('a', 'missing_parent', ['b'])];
      const renumbered = graph();
      renumbered.nodes = renumbered.nodes.map((item) => ({ ...item, id: `${item.id}1` }));
      renumbered.relationships = renumbered.relationships.map((r) => ({ ...r, id: `${r.id}1`, fromId: `${r.fromId}1`, toId: `${r.toId}1` }));
      expect(found(renumbered, problems, graph())[0]).toMatchObject({ entity: { id: 'a1' }, related: ['b1'] });
      const [author, book] = [graph(), graph()];
      author.nodes[0] = { ...author.nodes[0], examples: ['Calvino'] };
      book.nodes[1] = { ...book.nodes[1], caption: 'Volume' };
      expect(found(author, problems, graph())).toEqual([]);
      expect(found(book, problems, graph())).toEqual([]);
    });

    it('reports a pair of equal classes once, and nothing that was ignored or already solved', () => {
      const problems = [problem('a', 'same_meaning', ['b']), problem('b', 'same_meaning', ['a'])];
      const [finding, ...others] = found(graph(), problems);
      expect(others).toEqual([]);
      const g = graph();
      const ignored = new Set([finding.monitorKey as string]);
      expect(monitorFindings(g, verdictsFor(g), toConcerns(problems, summarizeSchema(g)), ignored).findings.filter(({ monitorKey }) => monitorKey)).toEqual([]);
      // Author and Book are already linked, Author and Novel are not
      expect(found(g, [problem('a', 'missing_relationship', ['b']), problem('a', 'missing_relationship', ['n'])]))
        .toMatchObject([{ related: ['n'] }]);
    });
  });

  it('asks for nothing about an empty schema', () => {
    const { findings } = monitorFindings({ nodes: [], relationships: [], style: {} }, new Map());
    expect(findings).toEqual([]);
  });
});
