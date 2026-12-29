import { LayoutEdge, LayoutNode, arrange, assess } from './autoLayout';

const node = (id: string, x: number, y: number): LayoutNode =>
  ({ id, x, y, radius: 50, halfWidth: 60, halfHeight: 60 });
const edge = (from: string, to: string, more: Partial<LayoutEdge> = {}): LayoutEdge =>
  ({ from, to, labelLength: 80, ...more });
const move = (nodes: LayoutNode[], edges: LayoutEdge[]) => {
  const positions = arrange(nodes, edges);
  if (!positions) throw new Error('No better arrangement');
  return nodes.map((n) => ({ ...n, ...positions.get(n.id) }));
};
const none = { crossings: 0, overlaps: 0, covered: 0, cramped: 0 };

describe('arrange', () => {
  it('separates overlapping, crossing and covered elements', () => {
    // Two crossing arrows, one class on top of another and one under an arrow
    const nodes = [node('a', 0, 0), node('b', 400, 400), node('c', 400, 0), node('d', 0, 400), node('e', 200, 200), node('f', 210, 200)];
    const edges = [edge('a', 'b'), edge('c', 'd'), edge('a', 'c'), edge('e', 'f')];
    const before = assess(nodes, edges);
    expect(before).toMatchObject({ crossings: 1, overlaps: 1, cramped: 1 });
    expect(before.covered).toBeGreaterThan(0);
    expect(assess(move(nodes, edges), edges)).toMatchObject(none);
  });

  it('puts parents above their subclasses', () => {
    const nodes = [node('parent', 0, 400), node('one', 0, 0), node('two', 200, 0)];
    const edges = [edge('one', 'parent', { inheritance: true }), edge('two', 'parent', { inheritance: true })];
    const [parent, one, two] = move(nodes, edges);
    expect(parent.y).toBeLessThan(Math.min(one.y, two.y) - 100);
  });

  it('leaves room for the relationships of a class with itself', () => {
    // The loop of "a" points left, over "c"
    const nodes = [{ ...node('a', 0, 0), loops: [120] }, node('b', 250, 0), node('c', -200, 0)];
    const edges = [edge('a', 'b')];
    expect(assess(nodes, edges).covered).toBe(1);
    expect(assess(move(nodes, edges), edges)).toMatchObject(none);
  });

  it('gives the same result every time and stops when nothing improves', () => {
    const nodes = ['a', 'b', 'c', 'd', 'e'].map((id, i) => node(id, i * 40, 0));
    const edges = [edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('d', 'a'), edge('a', 'e')];
    const once = move(nodes, edges);
    expect(move(nodes, edges)).toEqual(once);
    expect(assess(once, edges)).toMatchObject(none);
    let current = once;
    for (let i = 0; i < 4 && arrange(current, edges); i++) current = move(current, edges);
    expect(arrange(current, edges)).toBeNull();
  });

  it('proposes arrangements that differ from the earlier ones', () => {
    const nodes = ['a', 'b', 'c', 'd', 'e'].map((id, i) => node(id, i * 40, 0));
    const edges = [edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('d', 'a'), edge('a', 'e')];
    const earlier = [new Map(nodes.map(({ id, x, y }) => [id, { x, y }]))];
    for (let i = 0; i < 6; i++) {
      const positions = arrange(nodes, edges, earlier);
      if (!positions) throw new Error('No alternative');
      earlier.forEach((other) => {
        const moves = nodes.map(({ id }) => {
          const [p, q] = [positions.get(id), other.get(id)] as { x: number; y: number }[];
          return Math.hypot(p.x - q.x, p.y - q.y);
        });
        expect(moves.reduce((sum, move) => sum + move) / nodes.length).toBeGreaterThan(80);
      });
      expect(assess(nodes.map((n) => ({ ...n, ...positions.get(n.id) })), edges)).toMatchObject(none);
      earlier.push(positions);
    }
  });

  it('keeps separate groups close together', () => {
    const nodes = [...'abcdpqr'].map((id, i) => ({ ...node(id, (i % 5) * 200, i > 4 ? 200 : 0), halfWidth: 220, halfHeight: 90 }));
    const edges = [edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('d', 'a'), edge('p', 'q'), edge('q', 'r')];
    const earlier = [new Map(nodes.map(({ id, x, y }) => [id, { x, y }]))];
    for (let i = 0; i < 5; i++) {
      const positions = arrange(nodes, edges, earlier);
      if (!positions) throw new Error('No alternative');
      const placed = nodes.map((n) => ({ ...n, ...positions.get(n.id) }));
      const gaps = placed.slice(0, 4).flatMap((a) => placed.slice(4).map((b) =>
        Math.max(Math.abs(a.x - b.x) - 440, Math.abs(a.y - b.y) - 180)));
      expect(Math.min(...gaps)).toBeLessThan(200);
      expect(assess(placed, edges)).toMatchObject(none);
      earlier.push(positions);
    }
  });

  it('has an alternative for the smallest diagram', () => {
    const nodes = [node('a', 0, 0), node('b', 300, 0)];
    const edges = [edge('a', 'b')];
    const positions = arrange(nodes, edges, [new Map(nodes.map(({ id, x, y }) => [id, { x, y }]))]);
    expect(positions).not.toBeNull();
  });

  it('handles classes without relationships, classes in one place and tiny diagrams', () => {
    expect(arrange([], [])).toBeNull();
    expect(arrange([node('a', 0, 0)], [])).toBeNull();
    const nodes = ['a', 'b', 'c', 'd'].map((id) => node(id, 0, 0));
    expect(assess(move(nodes, []), [])).toMatchObject(none);
  });

  it('untangles a large schema', () => {
    const nodes = Array.from({ length: 80 }, (_, i) => node(`${i}`, 300 * Math.cos(360 * i), 300 * Math.sin(360 * i)));
    const edges = nodes.slice(1).map((_, i) => edge(`${Math.floor(i / 3)}`, `${i + 1}`))
      .concat(Array.from({ length: 30 }, (_, i) => edge(`${i}`, `${79 - i}`)));
    const before = assess(nodes, edges);
    const after = assess(move(nodes, edges), edges);
    expect(after.cost).toBeLessThan(before.cost / 3);
  });
});
