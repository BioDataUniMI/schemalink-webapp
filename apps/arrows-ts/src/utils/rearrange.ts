import { Graph, Point, RelationshipType, getStyleSelector } from '@neo4j-arrows/model';
import { ImageInfo } from '@neo4j-arrows/graphics';
import { getVisualGraph } from '../selectors';
import { LayoutEdge, LayoutNode, LayoutQuality, Positions, arrange, assess } from './autoLayout';

export interface Rearrangement {
  before: Graph;
  after: Graph;
  quality: { before: LayoutQuality; after: LayoutQuality };
}

// Sizes as drawn on the canvas, with the current style and fonts.
const measure = (graph: Graph, cachedImages: Record<string, ImageInfo>) => {
  const visual = getVisualGraph({ graph, cachedImages, selection: { entities: [] } } as any);
  const relationships = visual.relationshipBundles
    .flatMap((bundle) => bundle.routedRelationships)
    .map(({ resolvedRelationship: { relationship }, components }) => {
      const upright = getStyleSelector(relationship, 'detail-orientation')(graph) === 'perpendicular';
      return {
        ...relationship,
        labelLength: components.isEmpty() ? 0 : upright ? components.totalHeight() : components.maxWidth(),
      };
    });
  const nodes: LayoutNode[] = graph.nodes.map(({ id, position }) => {
    const { radius } = visual.nodes[id];
    const box = visual.nodes[id].boundingBox();
    // Attributes change side with the neighbours: leave room on both.
    return {
      id,
      x: position.x,
      y: position.y,
      radius,
      halfWidth: Math.max(position.x - box.left, box.right - position.x),
      halfHeight: Math.max(position.y - box.top, box.bottom - position.y),
      loops: relationships.filter((r) => r.fromId === id && r.toId === id).map((r) => r.labelLength),
    };
  });
  const edges = new Map<string, LayoutEdge>();
  relationships.forEach(({ fromId, toId, relationshipType, labelLength }) => {
    if (fromId === toId) return;
    const key = [fromId, toId].sort().join('\n');
    const inheritance = relationshipType !== RelationshipType.ASSOCIATION;
    const known = edges.get(key);
    edges.set(key, {
      // Inheritance gives the direction of the arrow
      ...(known && !inheritance ? known : { from: fromId, to: toId }),
      inheritance: inheritance || known?.inheritance,
      labelLength: Math.max(labelLength, known?.labelLength ?? 0),
    });
  });
  return { nodes, edges: [...edges.values()] };
};

const positionsOf = (graph: Graph): Positions =>
  new Map(graph.nodes.map(({ id, position: { x, y } }) => [id, { x, y }]));

/**
 * A tidier version of the diagram, or null when it is already well arranged.
 *
 * With `earlier` proposals, even an empty list, an alternative that looks
 * different from them and from the current diagram.
 */
export const rearrange = (
  graph: Graph,
  cachedImages: Record<string, ImageInfo>,
  earlier?: Rearrangement[]
): Rearrangement | null => {
  const { nodes, edges } = measure(graph, cachedImages);
  const positions = arrange(nodes, edges, earlier && [graph, ...earlier.map(({ after }) => after)].map(positionsOf));
  if (!positions) return null;
  return {
    before: graph,
    after: {
      ...graph,
      nodes: graph.nodes.map((node) => {
        const { x, y } = positions.get(node.id) as { x: number; y: number };
        return { ...node, position: new Point(x, y) };
      }),
    },
    quality: {
      before: assess(nodes, edges),
      after: assess(nodes.map((node) => ({ ...node, ...positions.get(node.id) })), edges),
    },
  };
};
