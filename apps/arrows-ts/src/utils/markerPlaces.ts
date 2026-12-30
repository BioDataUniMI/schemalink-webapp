import { Point, Vector } from '@neo4j-arrows/model';
import { BoundingBox, ComponentStack, VisualGraph, VisualRelationship } from '@neo4j-arrows/graphics';

/** A text of the diagram: its box, and how to turn a point of the diagram into the axes of the box. */
interface Text { box: BoundingBox; toLocal: (point: Point) => Point }

const boxesOf = (stack: ComponentStack) => stack.offsetComponents.map(({ component, top }) => component.boundingBox().translate(new Vector(0, top)));

const axesOf = ({ arrow, componentOffset, componentRotation }: VisualRelationship) => {
  const middle = arrow.midPoint().vectorFromOrigin();
  return {
    toLocal: (point: Point) => point.translate(middle.invert()).rotate(-componentRotation).translate(componentOffset.invert()),
    toDiagram: (point: Point) => point.translate(componentOffset).rotate(componentRotation).translate(middle),
  };
};

const distance = (point: Point, { left, right, top, bottom }: BoundingBox) =>
  Math.hypot(Math.max(left - point.x, 0, point.x - right), Math.max(top - point.y, 0, point.y - bottom));

/** Where to put the marker of each relationship, by id: next to its texts, without covering them or, if possible, anything else. */
export const relationshipMarkers = ({ nodes, relationshipBundles }: VisualGraph, radius: number): Map<string, Point> => {
  const relationships = relationshipBundles.flatMap(({ routedRelationships }) => routedRelationships);
  const circles = Object.values(nodes);
  const texts: Text[] = [
    ...relationships.flatMap((relationship) => {
      const { toLocal } = axesOf(relationship);
      return boxesOf(relationship.components).map((box) => ({ box, toLocal }));
    }),
    ...circles.flatMap(({ position, outsideOffset, outsideComponents }) => {
      const origin = position.vectorFromOrigin().plus(outsideOffset).invert();
      return boxesOf(outsideComponents).map((box) => ({ box, toLocal: (point: Point) => point.translate(origin) }));
    }),
  ];
  const places = new Map<string, Point>();
  const covered = (point: Point) =>
    texts.filter(({ box, toLocal }) => distance(toLocal(point), box) < radius).length +
    // The marker of a class is on its border
    circles.filter(({ position, radius: size }) => position.vectorFrom(point).distance() < size + 2 * radius).length +
    [...places.values()].filter((other) => other.vectorFrom(point).distance() < 2 * radius).length;

  relationships.forEach((relationship) => {
    const { toDiagram } = axesOf(relationship);
    const boxes = boxesOf(relationship.components);
    const gap = 1.3 * radius;
    // Without texts, beside the middle of the line
    const all = boxes.length ? boxes.reduce((a, b) => a.combine(b)) : new BoundingBox(0, 0, 0, 0);
    const name = boxes[0] ?? all;
    const [x, y] = [(name.left + name.right) / 2, (name.top + name.bottom) / 2];
    const options = [
      new Point(x, all.top - gap), new Point(x, all.bottom + gap), new Point(name.right + gap, y), new Point(name.left - gap, y),
      new Point(all.right, all.top - gap), new Point(all.left, all.top - gap), new Point(all.right, all.bottom + gap), new Point(all.left, all.bottom + gap),
      new Point(all.right + gap, (all.top + all.bottom) / 2), new Point(all.left - gap, (all.top + all.bottom) / 2),
    ].map(toDiagram);
    const scores = options.map(covered);
    places.set(relationship.id, options[scores.indexOf(Math.min(...scores))]);
  });
  return places;
};
