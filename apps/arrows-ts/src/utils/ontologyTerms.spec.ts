import { hospital, link, node, ontology } from '../testing/realisticSchemas';
import { needsTerms, withOntologyTerms } from './ontologyTerms';

const reply = (body: unknown, ok = true) => {
  const fetch = vi.fn(async (..._: unknown[]) => ({ ok, status: 500, json: async () => body }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
const graph = (...relationships: ReturnType<typeof link>[]) => ({ ...hospital(), nodes: [node('a', 'A'), node('b', 'B')], relationships });
const ro = { ontologies: [ontology('ro')] };

it('finds the terms of the relationships that have an ontology', async () => {
  const fetch = reply(['RO:1', null]);
  const before = graph(link('r', 'a', 'treats', 'b', ro), link('s', 'b', 'invented', 'a', ro), link('t', 'b', 'owns', 'a'));
  const { graph: after, missing } = await withOntologyTerms(before);
  expect(JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string)).toEqual({ relations: [{ name: 'treats', ontologies: ['ro'] }, { name: 'invented', ontologies: ['ro'] }] });
  expect(after.relationships.map(({ term }) => term)).toEqual([{ id: 'RO:1', label: 'treats' }, undefined, undefined]);
  expect(missing).toEqual(['invented']);
  expect(before.relationships[0].term).toBeUndefined();
});

it('keeps imported terms when the ontologies do not answer', async () => {
  reply({}, false);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const imported = { ...ro, term: { id: 'RO:9', label: 'treats' } };
  const { graph: after, missing } = await withOntologyTerms(graph(link('r', 'a', 'treats', 'b', imported), link('s', 'a', 'cures', 'b', imported)));
  expect(after.relationships[0].term?.id).toBe('RO:9');
  expect(missing).toEqual(['cures']);
});

it('asks nothing without ontologies', async () => {
  const fetch = reply([]);
  const g = graph(link('r', 'a', 'treats', 'b'));
  expect(needsTerms(g)).toBe(false);
  await withOntologyTerms(g);
  expect(fetch).not.toHaveBeenCalled();
});
