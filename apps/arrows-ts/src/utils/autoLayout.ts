/**
 * Places classes so that the diagram is easy to read.
 *
 * Relationships are drawn as straight arrows, so layouts that route lines
 * around obstacles do not help here. What makes a diagram hard to read can be
 * measured: overlapping classes, arrows over other classes, crossing arrows,
 * labels without room, long arrows. Simulated annealing moves the classes to
 * make these as few as possible. The same schema always gives the same result.
 */

export interface LayoutNode {
  id: string;
  x: number;
  y: number;
  // The circle where arrows end
  radius: number;
  // Half the size of everything drawn for the class, attributes included
  halfWidth: number;
  halfHeight: number;
  // Label lengths of the relationships of the class with itself
  loops?: number[];
}

/** All the relationships between the same two classes. */
export interface LayoutEdge {
  from: string;
  to: string;
  labelLength: number;
  // "from" is a subclass of "to"
  inheritance?: boolean;
}

export interface LayoutQuality {
  crossings: number;
  // Pairs of overlapping classes
  overlaps: number;
  // Arrows that pass over a class they do not connect
  covered: number;
  // Relationships whose label does not fit between the two classes
  cramped: number;
  cost: number;
}

const GRID = 10;
const GAP = 40;
// Distance from the class centre to the end of a loop, in radii
const LOOP_LENGTH = 4;
// Positions to try when a separate group approaches the others
const DIRECTIONS = 16;
const APPROACH = 20;
const NARROW_ANGLE = Math.PI / 7;
const WEIGHTS = {
  overlap: 60,
  covered: 14,
  crossing: 8,
  angle: 5,
  short: 40,
  long: 3,
  inheritance: 6,
  spread: 0.6,
};

const seededRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const snap = (value: number) => Math.round(value / GRID) * GRID;

type Line = [x1: number, y1: number, x2: number, y2: number];
type Loop = { n: number; lines: Line[] };

const intersect = ([ax, ay, bx, by]: Line, [cx, cy, dx, dy]: Line) => {
  const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  return side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 &&
    side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0;
};

const loopsCross = (a: Loop, b: Loop) =>
  a.lines.some((line, i) => b.lines.some((other, j) => (a.n !== b.n || i + j > 0) && intersect(line, other)));

class Diagram {
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly from: number[];
  readonly to: number[];
  readonly incident: number[][];
  readonly withLoops: number[];
  // Shortest distance at which the label fits
  readonly room: number[];

  constructor(readonly nodes: LayoutNode[], readonly edges: LayoutEdge[]) {
    const index = new Map(nodes.map(({ id }, i) => [id, i]));
    this.x = Float64Array.from(nodes, ({ x }) => x);
    this.y = Float64Array.from(nodes, ({ y }) => y);
    this.from = edges.map(({ from }) => index.get(from) as number);
    this.to = edges.map(({ to }) => index.get(to) as number);
    this.incident = nodes.map(() => []);
    this.withLoops = nodes.flatMap(({ loops }, i) => (loops?.length ? [i] : []));
    this.room = edges.map(({ labelLength }, e) => {
      this.incident[this.from[e]].push(e);
      this.incident[this.to[e]].push(e);
      return nodes[this.from[e]].radius + nodes[this.to[e]].radius + Math.max(labelLength + GAP, 2 * GAP);
    });
  }

  length(e: number) {
    return Math.hypot(this.x[this.to[e]] - this.x[this.from[e]], this.y[this.to[e]] - this.y[this.from[e]]);
  }

  /** How much two classes intrude on each other: 0 none, 1 same place. */
  overlap(a: number, b: number, gap = GAP) {
    const across = 1 - Math.abs(this.x[a] - this.x[b]) / (this.nodes[a].halfWidth + this.nodes[b].halfWidth + gap);
    const down = 1 - Math.abs(this.y[a] - this.y[b]) / (this.nodes[a].halfHeight + this.nodes[b].halfHeight + gap);
    return Math.max(0, Math.min(across, down));
  }

  /** How close a line passes to the centre of a class: 0 outside, 1 centre. */
  private closeness([x1, y1, x2, y2]: Line, n: number, margin: number) {
    const width = this.nodes[n].halfWidth + margin;
    const height = this.nodes[n].halfHeight + margin;
    const ax = (x1 - this.x[n]) / width;
    const ay = (y1 - this.y[n]) / height;
    const dx = (x2 - this.x[n]) / width - ax;
    const dy = (y2 - this.y[n]) / height - ay;
    const squared = dx * dx + dy * dy;
    const t = squared ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / squared)) : 0;
    return Math.max(0, 1 - Math.hypot(ax + t * dx, ay + t * dy));
  }

  private line(e: number): Line {
    const [a, b] = [this.from[e], this.to[e]];
    return [this.x[a], this.y[a], this.x[b], this.y[b]];
  }

  coverage(e: number, n: number, margin = GAP / 2) {
    return this.from[e] === n || this.to[e] === n ? 0 : this.closeness(this.line(e), n, margin);
  }

  crosses(e: number, f: number) {
    return intersect(this.line(e), this.line(f));
  }

  /**
   * Relationships of a class with itself. The canvas draws them in the widest
   * free angle around the class, as a long balloon with the label at its end.
   */
  loops() {
    return this.withLoops.flatMap((n) => {
      const { radius, loops = [] } = this.nodes[n];
      const angles = this.incident[n].map((e) => {
        const other = this.from[e] === n ? this.to[e] : this.from[e];
        return Math.atan2(this.y[other] - this.y[n], this.x[other] - this.x[n]);
      }).sort((a, b) => a - b);
      let gap = angles.length ? 0 : 2 * Math.PI;
      let start = 0;
      angles.forEach((angle, i) => {
        const previous = i ? angles[i - 1] : angles[angles.length - 1] - 2 * Math.PI;
        if (angle - previous > gap) [gap, start] = [angle - previous, previous];
      });
      return loops.map((label, i) => {
        const angle = start + ((i + 1) * gap) / (loops.length + (angles.length ? 1 : 0));
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        const [x, y] = [this.x[n] + LOOP_LENGTH * radius * cos, this.y[n] + LOOP_LENGTH * radius * sin];
        const half = label / 2;
        return { n, lines: [[this.x[n], this.y[n], x, y], [x - half * sin, y + half * cos, x + half * sin, y - half * cos]] as Line[] };
      });
    });
  }

  loopCoverage({ n, lines }: Loop, m: number, margin = GAP / 2) {
    return m === n ? 0 : Math.max(...lines.map((line) => this.closeness(line, m, margin)));
  }

  /** The stem starts from the class, so only its label can meet its other arrows. */
  loopCrosses({ n, lines }: Loop, e: number) {
    const own = this.from[e] === n || this.to[e] === n;
    return lines.some((line, i) => (i > 0 || !own) && intersect(line, this.line(e)));
  }

  private loopCost() {
    if (!this.withLoops.length) return 0;
    let cost = 0;
    const loops = this.loops();
    loops.forEach((loop, i) => {
      for (let m = 0; m < this.nodes.length; m++) {
        const coverage = this.loopCoverage(loop, m);
        if (coverage) cost += WEIGHTS.covered * (0.5 + coverage);
      }
      for (let e = 0; e < this.edges.length; e++) if (this.loopCrosses(loop, e)) cost += WEIGHTS.crossing;
      for (let j = 0; j < i; j++) if (loopsCross(loop, loops[j])) cost += WEIGHTS.crossing;
    });
    return cost;
  }

  sharedClass(e: number, f: number) {
    const [a, b, c, d] = [this.from[e], this.to[e], this.from[f], this.to[f]];
    return a === c || a === d ? a : b === c || b === d ? b : -1;
  }

  private pair(e: number, f: number) {
    const shared = this.sharedClass(e, f);
    if (shared < 0) return this.crosses(e, f) ? WEIGHTS.crossing : 0;
    const angle = (g: number) => {
      const other = this.from[g] === shared ? this.to[g] : this.from[g];
      return Math.atan2(this.y[other] - this.y[shared], this.x[other] - this.x[shared]);
    };
    let difference = Math.abs(angle(e) - angle(f));
    if (difference > Math.PI) difference = 2 * Math.PI - difference;
    return WEIGHTS.angle * Math.max(0, 1 - difference / NARROW_ANGLE);
  }

  private covering(e: number, n: number) {
    const coverage = this.coverage(e, n);
    return coverage ? WEIGHTS.covered * (0.5 + coverage) : 0;
  }

  private alone(e: number) {
    const ratio = this.length(e) / this.room[e];
    let cost = ratio < 1 ? WEIGHTS.short * (1 - ratio) : WEIGHTS.long * (ratio - 1);
    if (this.edges[e].inheritance) {
      // The parent goes above
      const rise = (this.y[this.from[e]] - this.y[this.to[e]]) / this.room[e];
      cost += WEIGHTS.inheritance * Math.max(0, 0.7 - rise);
    }
    return cost;
  }

  /** The part of the cost that depends on where the given classes are. */
  costOf(moved: number[], centre: { x: number; y: number; unit: number }) {
    const touched = new Set(moved.flatMap((n) => this.incident[n]));
    let cost = this.loopCost();
    moved.forEach((n, i) => {
      for (let m = 0; m < this.nodes.length; m++) {
        if (m === n || moved.indexOf(m) >= 0 && moved.indexOf(m) < i) continue;
        const overlap = this.overlap(n, m);
        if (overlap) cost += WEIGHTS.overlap * (0.2 + overlap);
      }
      for (let e = 0; e < this.edges.length; e++) if (!touched.has(e)) cost += this.covering(e, n);
      // Screens are wider than they are tall
      cost += WEIGHTS.spread * Math.hypot(this.x[n] - centre.x, 1.5 * (this.y[n] - centre.y)) / centre.unit;
    });
    touched.forEach((e) => {
      cost += this.alone(e);
      for (let n = 0; n < this.nodes.length; n++) cost += this.covering(e, n);
      for (let f = 0; f < this.edges.length; f++) {
        if (f !== e && (f > e || !touched.has(f))) cost += this.pair(e, f);
      }
    });
    return cost;
  }
}

const centreOf = (diagram: Diagram) => {
  const count = diagram.nodes.length;
  return {
    x: diagram.x.reduce((sum, x) => sum + x, 0) / count,
    y: diagram.y.reduce((sum, y) => sum + y, 0) / count,
    unit: diagram.nodes.reduce((sum, n) => sum + n.halfWidth + n.halfHeight + GAP, 0) / count * 2,
  };
};

const totalCost = (diagram: Diagram) =>
  diagram.costOf(diagram.nodes.map((_, n) => n), centreOf(diagram));

const improve = (diagram: Diagram, random: () => number, steps: number, heat: number) => {
  const { nodes, x, y } = diagram;
  // A fixed centre keeps every step comparable
  const centre = centreOf(diagram);
  const pick = () => Math.floor(random() * nodes.length);
  for (let step = 0; step < steps; step++) {
    const cooling = 1 - step / steps;
    const temperature = heat * cooling * cooling;
    const n = pick();
    const moved = [n];
    const choice = random();
    let nextX = x[n];
    let nextY = y[n];
    if (choice < 0.15) {
      const other = pick();
      if (other === n) continue;
      moved.push(other);
    } else if (choice < 0.5 && diagram.incident[n].length) {
      // Next to one of the classes it is related to, just far enough
      const e = diagram.incident[n][Math.floor(random() * diagram.incident[n].length)];
      const other = diagram.from[e] === n ? diagram.to[e] : diagram.from[e];
      const angle = random() * 2 * Math.PI;
      const distance = diagram.room[e] * (1 + 0.3 * random());
      nextX = x[other] + distance * Math.cos(angle);
      nextY = y[other] + distance * Math.sin(angle);
    } else {
      const reach = centre.unit * (0.1 + 2 * cooling);
      nextX += (random() - 0.5) * reach;
      nextY += (random() - 0.5) * reach;
    }
    const before = moved.map((m) => [x[m], y[m]]);
    const cost = diagram.costOf(moved, centre);
    if (moved.length === 2) {
      [[x[moved[1]], y[moved[1]]], [x[n], y[n]]] = before;
    } else {
      x[n] = snap(nextX);
      y[n] = snap(nextY);
    }
    const change = diagram.costOf(moved, centre) - cost;
    if (change > 0 && random() >= Math.exp(-change / Math.max(temperature, 1e-6))) {
      moved.forEach((m, i) => ([x[m], y[m]] = before[i]));
    }
  }
};

/** Groups of classes that no relationship connects to the others. */
const componentsOf = ({ nodes, incident, from, to }: Diagram) => {
  const seen = new Set<number>();
  return nodes.flatMap((_, first) => {
    if (seen.has(first)) return [];
    const component = [first];
    seen.add(first);
    // Grows while it is read
    for (const n of component) {
      incident[n].forEach((e) => [from[e], to[e]].forEach((m) => {
        if (seen.has(m)) return;
        seen.add(m);
        component.push(m);
      }));
    }
    return [component];
  });
};

/**
 * Brings separate groups close together. Moving one class at a time cannot do
 * it: the first class to leave would stretch its relationships.
 */
const gather = (diagram: Diagram, random: () => number) => {
  const components = componentsOf(diagram);
  if (components.length < 2) return;
  const { x, y } = diagram;
  // Every group joins the ones placed before it, the largest first.
  const [largest, ...others] = components.sort((a, b) => b.length - a.length);
  const placed = [...largest];
  const middle = (members: number[], values: Float64Array) =>
    members.reduce((sum, n) => sum + values[n], 0) / members.length;
  const move = (members: number[], dx: number, dy: number) => members.forEach((n) => {
    x[n] += dx;
    y[n] += dy;
  });
  const { unit } = centreOf(diagram);
  const reachOf = (members: number[], cx: number, cy: number) =>
    Math.max(...members.map((n) => Math.hypot(x[n] - cx, y[n] - cy)));

  // Out of the way until their turn, where they cannot affect the cost
  others.forEach((members, i) => move(members, (i + 1) * 1e6, 0));
  others.forEach((members) => {
    const centre = { x: middle(placed, x), y: middle(placed, y), unit };
    const reach = reachOf(placed, centre.x, centre.y) + reachOf(members, middle(members, x), middle(members, y)) + unit;
    let best = { cost: Infinity, x: 0, y: 0 };
    const first = random() * 2 * Math.PI;
    for (let direction = 0; direction < DIRECTIONS; direction++) {
      const angle = first + (2 * Math.PI * direction) / DIRECTIONS;
      // Inwards from outside, as far as it improves
      let previous = Infinity;
      for (let step = APPROACH; step >= 0; step--) {
        const target = {
          x: snap(centre.x + (reach * step * Math.cos(angle)) / APPROACH - middle(members, x)),
          y: snap(centre.y + (reach * step * Math.sin(angle)) / APPROACH - middle(members, y)),
        };
        move(members, target.x, target.y);
        const cost = diagram.costOf(members, centre);
        if (cost < best.cost) best = { cost, x: x[members[0]], y: y[members[0]] };
        if (cost > previous + WEIGHTS.overlap) break;
        previous = cost;
      }
    }
    move(members, best.x - x[members[0]], best.y - y[members[0]]);
    placed.push(...members);
  });
};

export const assess = (nodes: LayoutNode[], edges: LayoutEdge[]): LayoutQuality => {
  const diagram = new Diagram(nodes, edges);
  const quality = { crossings: 0, overlaps: 0, covered: 0, cramped: 0, cost: totalCost(diagram) };
  nodes.forEach((_, n) => {
    for (let m = 0; m < n; m++) if (diagram.overlap(n, m, 0) > 0) quality.overlaps++;
  });
  edges.forEach((_, e) => {
    if (diagram.length(e) < diagram.room[e] - GAP) quality.cramped++;
    nodes.forEach((_, n) => {
      if (diagram.coverage(e, n, 0) > 0) quality.covered++;
    });
    for (let f = 0; f < e; f++) if (diagram.sharedClass(e, f) < 0 && diagram.crosses(e, f)) quality.crossings++;
  });
  const loops = diagram.loops();
  loops.forEach((loop, i) => {
    nodes.forEach((_, n) => {
      if (diagram.loopCoverage(loop, n, 0) > 0) quality.covered++;
    });
    edges.forEach((_, e) => {
      if (diagram.loopCrosses(loop, e)) quality.crossings++;
    });
    for (let j = 0; j < i; j++) if (loopsCross(loop, loops[j])) quality.crossings++;
  });
  return quality;
};

export type Positions = Map<string, { x: number; y: number }>;

// Average move, relative to the size of a class, that makes two arrangements look different
const DIFFERENT = 0.3;

/**
 * New positions by class id, or null when the diagram cannot be improved.
 *
 * With `earlier` positions, the best arrangement found that looks different from
 * them: it can be worse than the current diagram.
 */
export const arrange = (nodes: LayoutNode[], edges: LayoutEdge[], earlier: Positions[] = []): Positions | null => {
  if (nodes.length < 2) return null;
  const count = nodes.length;
  const original = new Diagram(nodes, edges);
  const start = centreOf(original);
  // Fewer steps for large schemas: each one costs more
  const steps = Math.round(Math.min(12000, 1.2e8 / ((edges.length + 5) * (count + edges.length + 5))));
  const ring = (order: number[]) => {
    const radius = (start.unit * count) / 6;
    return nodes.map((node, n) => {
      const angle = (2 * Math.PI * order[n]) / count;
      return { ...node, x: start.x + 1.3 * radius * Math.cos(angle), y: start.y + radius * Math.sin(angle) };
    });
  };
  const byAngle = nodes
    .map((node, n) => ({ n, angle: Math.atan2(node.y - start.y, node.x - start.x) }))
    .sort((a, b) => a.angle - b.angle);
  const order: number[] = [];
  byAngle.forEach(({ n }, position) => (order[n] = position));

  const solve = (from: LayoutNode[], heat: number, seed: number) => {
    const diagram = new Diagram(from, edges);
    const random = seededRandom(seed);
    improve(diagram, random, steps, heat);
    gather(diagram, random);
    improve(diagram, random, Math.round(steps / 3), 0.2);
    return { diagram, cost: totalCost(diagram) };
  };
  // Keeps the diagram where it was; side -1 mirrors it
  const place = (diagram: Diagram, side: number): Positions => {
    const centre = centreOf(diagram);
    return new Map(nodes.map(({ id }, n) => [id, {
      x: snap(start.x) + side * snap(diagram.x[n] - centre.x),
      y: snap(start.y) + snap(diagram.y[n] - centre.y),
    }]));
  };

  if (earlier.length) {
    const shuffled = (random: () => number) => {
      const places = nodes.map((_, n) => n);
      for (let i = places.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [places[i], places[j]] = [places[j], places[i]];
      }
      return places;
    };
    const difference = (a: Positions, b: Positions) => nodes.reduce((sum, { id }) => {
      const [p, q] = [a.get(id), b.get(id)];
      return sum + (p && q ? Math.hypot(p.x - q.x, p.y - q.y) : 0);
    }, 0) / count / start.unit;
    const candidates = [0, 1, 2, 3].flatMap((attempt) => {
      const seed = 100 * earlier.length + attempt;
      const { diagram, cost } = solve(ring(shuffled(seededRandom(seed))), 15, seed);
      return [1, -1].map((side) => {
        const positions = place(diagram, side);
        return { positions, cost, difference: Math.min(...earlier.map((other) => difference(positions, other))) };
      });
    });
    const different = candidates.filter((candidate) => candidate.difference >= DIFFERENT);
    return (different.length
      ? different.reduce((a, b) => (b.cost < a.cost ? b : a))
      : candidates.reduce((a, b) => (b.difference > a.difference ? b : a))
    ).positions;
  }

  let best = original;
  let bestCost = totalCost(original);
  const initialCost = bestCost;
  // Annealing can stop at a poor arrangement, so try from different places.
  [
    { from: nodes, heat: 2 },
    { from: nodes, heat: 15 },
    { from: ring(order), heat: 15 },
    { from: ring(nodes.map((_, n) => n)), heat: 15 },
  ].forEach(({ from, heat }, attempt) => {
    const { diagram, cost } = solve(from, heat, attempt + 1);
    if (cost < bestCost) {
      best = diagram;
      bestCost = cost;
    }
  });
  if (bestCost > initialCost * 0.98) return null;

  // Mirroring costs nothing: choose the side closer to what people remember.
  const centre = centreOf(best);
  const similarity = nodes.reduce((sum, node, n) => sum + (node.x - start.x) * (best.x[n] - centre.x), 0);
  return place(best, similarity < 0 ? -1 : 1);
};
