import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommandKind, Graph, Point } from '@neo4j-arrows/model';
import { generate } from '@neo4j-arrows/api';
import { defaultCallbackFactory } from './GptModal';
import yaml from 'js-yaml';

vi.mock('@neo4j-arrows/api', () => ({ generate: vi.fn() }));

const operations = [
  ...Object.values(CommandKind).filter((value): value is CommandKind =>
    typeof value === 'number' && !CommandKind[value].startsWith('Explain')
  ),
  'Generate' as const,
];

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('preserves types, metadata and canvas details that the operation did not touch', async () => {
  const attribute = (range: string, extra = {}) => ({ description: '', requiredType: 'optional', range, ...extra });
  const node = (id: string, caption: string, properties = {}) => ({
    id, caption, properties, description: '', style: {}, position: new Point(0, 0), entityType: 'node',
  });
  const rel = (id: string, fromId: string, toId: string, relationshipType: string, extra = {}) => ({
    id, fromId, toId, relationshipType, type: '', properties: {}, description: '', style: {}, entityType: 'relationship', ...extra,
  });
  const graph = {
    style: { radius: 70 }, description: 'Library', license: 'MIT', nerGuidelines: 'ner', reGuidelines: 're', graphTypeMode: 'Loose',
    nodes: [
      node('n0', 'Book', { year: attribute('integer'), tags: attribute('string', { collectionType: 'set', unique: true }) }),
      node('n1', 'Author'), node('n2', 'Item'),
    ],
    relationships: [
      rel('n0', 'n1', 'n0', 'ASSOCIATION', { type: 'writes', navigation: 'Directional', style: { 'arrow-color': 'red' }, properties: { since: attribute('date') } }),
      rel('n1', 'n0', 'n2', 'EXCLUSIVE INHERITANCE'),
    ],
  } as unknown as Graph;
  vi.mocked(generate).mockImplementation(async (...args: Parameters<typeof generate>) => {
    const schema = yaml.load(args[5]) as any;
    schema.classes.Author.description = 'A writer.';
    schema.description = 'A library';
    // Models may drop metadata that they were not asked to change.
    delete schema.license;
    delete schema.title;
    return yaml.dump(schema);
  });
  const apply = vi.fn();
  const rename = vi.fn();
  const preview = await defaultCallbackFactory(
    'Generate', [], graph, 100, vi.fn(), apply, rename, graph.nodes, graph.relationships, 'Demo'
  )('Edit');
  expect(preview).toMatchObject({
    changes: [{ title: 'Author', fields: [{ label: 'Description', after: 'A writer.' }] }],
    schemaChanges: [{ label: 'Schema description', before: 'Library', after: 'A library' }],
    sideEffects: [], schemaSideEffects: [],
  });
  preview?.apply();
  expect(rename).toHaveBeenCalledWith('Demo');
  expect(preview?.after.relationships.map(({ relationshipType }) => relationshipType))
    .toEqual(['ASSOCIATION', 'EXCLUSIVE INHERITANCE']);
  expect(apply.mock.calls[0][1]).toEqual({
    description: 'A library', license: 'MIT', nerGuidelines: 'ner', reGuidelines: 're', graphTypeMode: 'Loose', style: { radius: 70 },
  });
});

it('keeps canvas details of the attributes moved to a superclass', async () => {
  const text = (extra = {}) => ({ description: '', requiredType: 'optional', range: 'string', ...extra });
  const node = (id: string, caption: string, x: number, properties = {}, extra = {}) => ({
    id, caption, properties, description: '', style: {}, position: new Point(x, 0), entityType: 'node', ...extra,
  });
  const graph = {
    style: {}, relationships: [], description: '',
    nodes: [
      node('n0', 'Doctor', 0, { taxCode: text({ unique: true }), tags: text({ collectionType: 'set' }), name: text({ unique: true }), email: text() }),
      node('n1', 'Nurse', 200, { taxCode: text({ unique: true }), tags: text({ collectionType: 'set' }), name: text(), email: text() },
        { constraints: [{ on: 'email', operator: 'CONTAINS', value: '@' }] }),
      node('n2', 'Room', 100, {}, { position: new Point(100, -100) }),
    ],
  } as unknown as Graph;
  vi.mocked(generate).mockImplementation(async (...args: Parameters<typeof generate>) => {
    const { classes, ...schema } = yaml.load(args[5]) as any;
    classes.Person = { is_a: 'NamedEntity', abstract: true, attributes: classes.Doctor.attributes };
    ['Doctor', 'Nurse'].forEach((key) => Object.assign(classes[key], { is_a: 'Person', attributes: {} }));
    return yaml.dump({ ...schema, classes });
  });
  const preview = await defaultCallbackFactory(
    CommandKind.ExtractSuperclass, [], graph, 100, vi.fn(), vi.fn(), vi.fn(), graph.nodes, [], 'Demo'
  )('Extract');
  const [doctor, nurse, , person] = ['Doctor', 'Nurse', 'Room', 'Person'].map((caption) =>
    preview?.after.nodes.find((n) => n.caption === caption));
  expect(person).toMatchObject({
    abstract: true, position: { x: 100, y: -200 },
    properties: { tax_code: { unique: true }, tags: { collectionType: 'set' } },
  });
  expect(person?.properties['name'].unique).toBeUndefined();
  // Rules that hold for one class only stay in that class.
  expect(doctor?.properties).toMatchObject({ name: { unique: true } });
  expect(Object.keys(doctor?.properties ?? {})).toEqual(['name']);
  expect(Object.keys(nurse?.properties ?? {})).toEqual(['email']);
});

describe.each(operations)('Schema edit %s', operation => {
  const run = (transform: (source: string) => string) => {
    const graph: Graph = {
      style: {},
      nodes: ['Book', 'Author'].map((caption, i) => ({
        caption, description: '', id: 'existing-' + i, style: {}, properties: {},
        position: new Point(i * 100, 25), entityType: 'node',
      })),
      relationships: [],
    };
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const clear = vi.fn();
    const apply = vi.fn();
    const rename = vi.fn();
    vi.mocked(generate).mockImplementation(async (...args: Parameters<typeof generate>) => transform(args[5]));
    const callback = defaultCallbackFactory(
      operation, [], graph, 100, clear, apply, rename, graph.nodes, [], 'Demo'
    );
    return { result: callback('Edit'), alert, clear, apply, rename };
  };

  it('warns once and preserves the diagram for reordered YAML', async () => {
    const t = run(source => yaml.dump(yaml.load(source), { sortKeys: true }));
    await t.result;
    expect(t.alert).toHaveBeenCalledTimes(1);
    expect(t.alert).toHaveBeenCalledWith(expect.stringContaining('did not change'));
    expect(t.clear).not.toHaveBeenCalled();
    expect(t.apply).not.toHaveBeenCalled();
    expect(t.rename).not.toHaveBeenCalled();
  });

  it('previews a real change and applies it only on confirmation', async () => {
    const t = run(source => {
      const schema = yaml.load(source) as { classes: { Book: { description: string } } };
      schema.classes.Book.description = 'A published work.';
      return yaml.dump(schema);
    });
    const preview = await t.result;
    expect(t.clear).not.toHaveBeenCalled();
    expect(t.apply).not.toHaveBeenCalled();
    expect(preview?.changes).toMatchObject([{
      entity: 'class', status: 'modified', title: 'Book', beforeId: 'existing-0',
      fields: [{ label: 'Description', before: undefined, after: 'A published work.' }],
    }]);
    preview?.apply();
    expect(t.clear).toHaveBeenCalledTimes(1);
    expect(t.apply).toHaveBeenCalledTimes(1);
    expect(t.alert).not.toHaveBeenCalled();
  });

  it('keeps the original diagram on malformed output', async () => {
    const t = run(() => 'classes: [');
    await expect(t.result).rejects.toThrow();
    expect(t.alert).toHaveBeenCalledWith(expect.stringContaining('could not be applied'));
    expect(t.clear).not.toHaveBeenCalled();
    expect(t.apply).not.toHaveBeenCalled();
  });
});
