import { describe, expect, it, vi } from 'vitest';
import { groupByName } from './recentSchemas';

vi.mock('../selectors', () => ({ getPresentGraph: (state: any) => state.graph.present }));

describe('Recent schemas', () => {
  it('groups the copies of a schema, latest first', () => {
    const file = (fileId: string, diagramName: string, timestamp: number) => ({ mode: 'LOCAL_STORAGE', fileId, diagramName, timestamp });
    expect(groupByName([file('a', 'Library', 1), file('b', 'Cars', 2), file('c', 'library ', 3)])
      .map((group) => group.map(({ fileId }) => fileId))).toEqual([['c', 'a'], ['b']]);
    expect(groupByName([file('a', 'Cars', 1), { ...file('b', 'Cars', 2), mode: 'ACCOUNT' }, { ...file('c', 'Cars', 3), mode: 'ACCOUNT' }])).toHaveLength(3);
  });

  it('starts another schema in a new file, unless the current one is empty', async () => {
    const { newLocalStorageDiagram, clearGraph } = await import('../actions/storage');
    const fileId = (nodes: object[], mode = 'LOCAL_STORAGE') => {
      const dispatch = vi.fn();
      newLocalStorageDiagram()(dispatch, () => ({ graph: { present: { nodes, relationships: [] } }, storage: { fileId: 'x', mode } }));
      return dispatch.mock.calls[0][0].fileId;
    };
    expect(fileId([])).toBe('x');
    expect(fileId([{}])).toBeUndefined();
    expect(fileId([], 'ACCOUNT')).toBeUndefined();
    // Without a category, the empty diagram is neither saved nor added to the history
    expect(clearGraph()).toEqual({ type: 'CLEAR_GRAPH' });
  });
});
