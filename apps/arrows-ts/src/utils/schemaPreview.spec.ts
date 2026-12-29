import { describe, expect, it } from 'vitest';
import { Graph, emptyGraph } from '@neo4j-arrows/model';
import { allKeys, changeKey, diffGraphs, previewChanges, toggleChange } from './schemaPreview';

const attribute = (range = 'string') => ({ description: '', requiredType: 'optional', range });
const node = (id: string, caption: string, extra = {}) => ({
  id, caption, entityType: 'node', description: '', style: {}, properties: {}, position: { x: 0, y: 0 }, ...extra,
});
const rel = (id: string, fromId: string, toId: string, type: string, extra = {}) => ({
  id, fromId, toId, type, entityType: 'relationship', relationshipType: 'ASSOCIATION',
  description: '', style: {}, properties: {}, ...extra,
});
const graph = (nodes: unknown[], relationships: unknown[] = []) =>
  ({ ...emptyGraph(), nodes, relationships } as Graph);
const summary = (before: Graph, after: Graph) =>
  diffGraphs(before, after).changes.map(({ status, title }) => `${status} ${title}`);

describe('schema preview', () => {
  it('ignores ids, order and defaults', () => {
    const before = graph([node('a', 'Book'), node('b', 'Author')], [rel('r', 'b', 'a', 'writes')]);
    const after = graph(
      [node('0', 'Author', { abstract: false, examples: [] }), node('1', 'Book')],
      [rel('9', '0', '1', 'writes', { source_minimum_cardinality: 0, target_maximum_cardinality: 'N' })]
    );
    expect(diffGraphs(before, after).changes).toEqual([]);
  });

  it('reports additions and removals', () => {
    const before = graph([node('a', 'Book', { properties: { isbn: attribute() } })]);
    const after = graph([
      node('0', 'Book', { properties: { isbn: attribute() } }),
      node('1', 'Author', { properties: { name: attribute() } }),
    ], [rel('2', '1', '0', 'writes')]);
    expect(summary(before, after)).toEqual(['added Author', 'added Author → writes → Book']);
    expect(summary(after, before)).toEqual(['removed Author', 'removed Author → writes → Book']);
  });

  it('recognises renames and keeps the relationships of a renamed class', () => {
    const before = graph(
      [node('a', 'Bok', { properties: { title: attribute() } }), node('b', 'Author')],
      [rel('r', 'b', 'a', 'rites')]
    );
    const after = graph(
      [node('0', 'Book', { properties: { title: attribute() } }), node('1', 'Author')],
      [rel('2', '1', '0', 'writes')]
    );
    expect(diffGraphs(before, after).changes).toMatchObject([
      { status: 'modified', title: 'Book', fields: [{ label: 'Name', before: 'Bok', after: 'Book' }] },
      { status: 'modified', title: 'Author → writes → Book', fields: [{ label: 'Name', before: 'rites', after: 'writes' }] },
    ]);
  });

  it('does not guess ambiguous renames', () => {
    expect(summary(graph([node('a', 'A'), node('b', 'B')]), graph([node('0', 'C'), node('1', 'D')])))
      .toEqual(['added C', 'added D', 'removed A', 'removed B']);
  });

  it('separates conversion losses from proposed changes and skips removed entities', () => {
    const canvas = {
      ...graph([
        node('a', 'book', { properties: { year: attribute('integer') } }),
        node('b', 'Author', { properties: { born: attribute('date') } }),
      ]),
      license: 'MIT',
    } as unknown as Graph;
    const baseline = graph([
      node('0', 'Book', { properties: { year: attribute() } }),
      node('1', 'Author', { properties: { born: attribute() } }),
    ]);
    const after = graph([node('5', 'Book', { description: 'Text', properties: { year: attribute() } })]);
    after.description = 'New';
    const result = previewChanges(canvas, baseline, after);
    expect(result.changes).toMatchObject([
      { status: 'removed', title: 'Author', beforeId: 'b' },
      { status: 'modified', title: 'Book', beforeId: 'a', fields: [{ label: 'Description' }] },
    ]);
    expect(result.sideEffects).toMatchObject([{
      title: 'Book',
      fields: [
        { label: 'Name', before: 'book', after: 'Book' },
        { label: 'Attribute', before: 'year: integer', after: 'year: string' },
      ],
    }]);
    expect(result.schemaChanges).toEqual([{ label: 'Schema description', before: undefined, after: 'New' }]);
    expect(result.schemaSideEffects).toEqual([{ label: 'License', before: 'MIT', after: undefined }]);
  });
});

describe('partial application', () => {
  const before = graph([
    node('0', 'Bok', { properties: { title: attribute() } }),
    node('1', 'Author', { properties: { debut: attribute('Bok') } }),
    node('2', 'Shop'),
  ], [rel('0', '1', '0', 'writes'), rel('1', '2', '0', 'sells')]);
  before.description = 'Old';
  // Renames Bok, adds Review with a link, drops Shop with its link.
  const after = graph([
    node('0', 'Author', { description: 'A writer', properties: { debut: attribute('Book') } }),
    node('1', 'Book', { properties: { title: attribute() } }),
    node('2', 'Review', { description: 'An opinion' }),
  ], [rel('0', '0', '1', 'writes'), rel('1', '2', '1', 'about')]);
  after.description = 'New';
  const preview = previewChanges(before, before, after);
  const index = (title: string) => preview.changes.findIndex((change) => change.title === title);
  const keys = (...titles: string[]) => new Set(titles.map((title) => changeKey(index(title))));
  const same = (a: Graph, b: Graph) => diffGraphs(a, b).changes;

  it('gives the proposal for all changes and the original for none', () => {
    const all = preview.merge(allKeys(preview));
    expect(same(all, after)).toEqual([]);
    expect(all.description).toBe('New');
    const none = preview.merge(new Set());
    expect(same(before, none)).toEqual([]);
    expect(none.description).toBe('Old');
  });

  it('applies one change and keeps every link valid', () => {
    const added = preview.merge(keys('Review'));
    expect(same(before, added)).toMatchObject([{ status: 'added', title: 'Review' }]);
    const renamed = preview.merge(keys('Book'));
    expect(renamed.nodes.find(({ caption }) => caption === 'Author')?.properties['debut'].range).toBe('Book');
    expect(renamed.relationships).toHaveLength(2);
    const notRenamed = preview.merge(keys('Author'));
    expect(notRenamed.nodes.find(({ caption }) => caption === 'Author')).toMatchObject({
      description: 'A writer', properties: { debut: { range: 'Bok' } },
    });
  });

  it('selects and clears dependent changes together', () => {
    const { requires } = preview;
    const toggle = (selected: ReadonlySet<string>, title: string) => toggleChange(selected, index(title), requires);
    const link = 'Review → about → Book';
    const sale = 'Shop → sells → Bok';
    expect(toggle(new Set(), link)).toEqual(keys(link, 'Review'));
    expect(toggle(keys(link, 'Review'), 'Review')).toEqual(new Set());
    expect(toggle(new Set(), 'Shop')).toEqual(keys('Shop', sale));
    expect(toggle(keys('Shop', sale), sale)).toEqual(new Set());
    expect(toggle(new Set(), 'Review')).toEqual(keys('Review'));
  });

  it('never leaves dangling links, whatever is selected', () => {
    for (let mask = 0; mask < 2 ** preview.changes.length; mask++) {
      const selected = new Set(preview.changes.map((_, i) => changeKey(i)).filter((_, i) => mask & (1 << i)));
      const merged = preview.merge(selected);
      const ids = merged.nodes.map(({ id }) => id);
      expect(new Set(ids).size).toBe(ids.length);
      merged.relationships.forEach(({ fromId, toId }) => expect(ids).toEqual(expect.arrayContaining([fromId, toId])));
    }
  });
});

describe('partial extraction of a superclass', () => {
  const name = { properties: { name: attribute() } };
  const isA = (id: string, fromId: string, toId: string) => rel(id, fromId, toId, '', { relationshipType: 'INHERITANCE' });
  const before = graph(
    [node('0', 'Doctor', name), node('1', 'Nurse', name), node('2', 'Agent', { properties: { code: attribute() } })],
    [isA('0', '0', '2'), isA('1', '1', '2')]
  );
  const after = graph(
    [node('0', 'Doctor'), node('1', 'Nurse'), node('2', 'Agent', { properties: { code: attribute() } }), node('3', 'Person', name)],
    [isA('0', '0', '3'), isA('1', '1', '3'), isA('2', '3', '2')]
  );
  const { changes, requires, merge } = previewChanges(before, before, after);
  const key = (title: string, status: string) =>
    changes.findIndex((change) => change.title === title && change.status === status);
  const all: ReadonlySet<string> = new Set(changes.map((_, i) => changeKey(i)));
  const inherited = (result: Graph, id: string): string[] => [
    ...Object.keys(result.nodes.find((n) => n.id === id)?.properties ?? {}),
    ...result.relationships.filter(({ fromId }) => fromId === id).flatMap(({ toId }) => inherited(result, toId)),
  ];

  it('rejects the whole extraction with the superclass', () => {
    const selected = toggleChange(all, key('Person', 'added'), requires);
    expect(selected.size).toBe(0);
    expect(diffGraphs(before, merge(selected)).changes).toEqual([]);
  });

  it('selects the superclass and its links with the class that loses attributes', () => {
    const selected = toggleChange(new Set(), key('Doctor', 'modified'), requires);
    expect(selected).toEqual(new Set([
      key('Person', 'added'), key('Doctor', 'modified'), key('Doctor is a Person', 'added'),
    ].map(changeKey)));
  });

  it('never loses an attribute, starting from any choice', () => {
    [all, new Set<string>()].forEach((start) => changes.forEach((_, i) => changes.forEach((__, j) => {
      const result = merge(toggleChange(toggleChange(start, i, requires), j, requires));
      ['Doctor', 'Nurse'].forEach((caption) => {
        const id = result.nodes.find((n) => n.caption === caption)?.id as string;
        expect(inherited(result, id)).toEqual(expect.arrayContaining(['name', 'code']));
      });
    })));
  });
});
