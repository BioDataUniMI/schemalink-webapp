import { describe, expect, it } from 'vitest';
import { Point, Vector } from '@neo4j-arrows/model';
import { BoundingBox, ComponentStack } from '@neo4j-arrows/graphics';
import { relationshipMarkers } from './markerPlaces';

const stack = (...sizes: [number, number][]) => {
  const components = new ComponentStack();
  sizes.forEach(([width, height]) => components.push({ width, height, margin: 0, boundingBox: () => new BoundingBox(-width / 2, width / 2, 0, height) } as any));
  return components;
};
const relationship = (id: string, x: number, y: number, components: ComponentStack, rotation = 0) => ({
  id, components, componentRotation: rotation, componentOffset: new Vector(0, -components.totalHeight() / 2), arrow: { midPoint: () => new Point(x, y) },
});
const place = (relationships: any[], nodes: any = {}) => relationshipMarkers({ nodes, relationshipBundles: [{ routedRelationships: relationships }] } as any, 10);

describe('Markers of the relationships', () => {
  it('go above all the texts, also if the line is oblique', () => {
    const texts = stack([40, 20], [120, 20], [160, 20]);
    expect(place([relationship('r', 0, 0, texts)]).get('r')).toMatchObject({ x: 0, y: -43 });
    const oblique = place([relationship('r', 100, 100, texts, -Math.PI / 6)]).get('r')!;
    expect(oblique.vectorFrom(new Point(100, 100)).distance()).toBeCloseTo(43);
  });

  it('do not cover the texts of another relationship, a class or another marker', () => {
    const near = [relationship('a', 0, 0, stack([60, 20])), relationship('b', 0, 25, stack([60, 20]))];
    const places = place(near);
    expect([places.get('a')!.y, places.get('b')!.y]).toEqual([-23, 48]);
    const node = { position: new Point(0, -40), radius: 20, outsideOffset: new Vector(0, 0), outsideComponents: stack() };
    expect(place([near[0]], { n: node }).get('a')!.y).toBe(23);
  });

  it('go beside a line without texts', () => {
    expect(place([relationship('r', 0, 0, stack())]).get('r')).toMatchObject({ x: 0, y: -13 });
  });
});
