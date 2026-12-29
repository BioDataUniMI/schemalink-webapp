import { afterEach, describe, expect, it, vi } from 'vitest';
import { BasicType, EnumType, Graph, RegexType } from '@neo4j-arrows/model';
import { load } from 'js-yaml';
import { SpiresType, fromGraph, toGraph, toGraphPG, toYaml } from '../index';
import { importRange } from './ranges';
import { clearRegistryCache, fetchEnumRegistry, fetchRegexRegistry } from './registryService';

const expressions = {
  [RegexType.EMAIL_ADDRESS]: '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$',
  [RegexType.AMERICAN_PHONE_NUMBER]: '^[\\d\\(\\)\\-]+$',
  Isbn: '^[0-9]{13}$',
};

const loadRegistries = async () => {
  const respond = (body: unknown) => vi.fn(async () => ({ ok: true, json: async () => body }));
  vi.stubGlobal('fetch', respond(Object.fromEntries(
    Object.entries(expressions).map(([name, expression]) => [name, { name, expression }])
  )));
  await fetchRegexRegistry();
  vi.stubGlobal('fetch', respond({ Genre: { permissible_values: ['novel', 'essay'] } }));
  await fetchEnumRegistry();
};

afterEach(() => {
  clearRegistryCache();
  vi.unstubAllGlobals();
});

describe('attribute types', () => {
  const ranges = [
    ...Object.values(BasicType), ...Object.values(EnumType), ...Object.values(RegexType), 'Isbn', 'Genre', 'Author',
  ] as string[];

  it.each([
    [SpiresType.LINKML, toGraph],
    [SpiresType.LINKML_PG, toGraphPG],
  ])('survive a %s export and import', async (format, importer) => {
    await loadRegistries();
    const node = (id: string, caption: string, properties = {}) => ({ id, caption, properties, style: {} });
    const properties = Object.fromEntries(
      ranges.map((range, index) => [`field_${index}`, { description: '', requiredType: 'optional', range }])
    );
    const graph = {
      style: {}, license: 'MIT', relationships: [],
      nodes: [node('n0', 'Book', properties), node('n1', 'Author')],
    } as unknown as Graph;
    const result = importer(load(toYaml(fromGraph('Demo', graph, format))) as any, []);
    const book = result.nodes.find(({ caption }) => caption === 'Book');
    expect(ranges.map((_, index) => book?.properties[`field_${index}`]?.range)).toEqual(ranges);
    expect(result.license).toBe('MIT');
  });

  it('falls back to string for unknown types and patterns', () => {
    expect(importRange({ range: 'Nonsense' }, {}, {})).toBe('string');
    expect(importRange({ range: 'string', pattern: 'x+' }, {}, {})).toBe('string');
    expect(importRange({ range: 'integer', pattern: 'x+' }, {}, {})).toBe('integer');
    expect(importRange({}, {}, {})).toBe('string');
  });
});
