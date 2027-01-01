import {
  layoutInitialTree,
  spaceInitialNodeFootprints,
} from "./initialTreeLayout.js";

test("a lone root retains the radial layout's signed origin", () => {
  expect(layoutInitialTree({ index: 7, children: [] }, 0)).toEqual([
    { index: 7, x: -0, y: 0 },
  ]);
});

test("mixed footprints recheck occupied positions and preserve perimeter ties", () => {
  const points = Array.from({ length: 11 }, (_, index) => ({
    x: index === 5 ? 1 : 0,
    y: index === 5 ? -1 : 0,
    radius: 2,
    datatype: index % 2 === 0,
  }));
  spaceInitialNodeFootprints(points, {
    classDistancePx: 6,
    datatypeDistancePx: 2,
  });
  // The off-center seed prefers the upper right. Its neighbors must skip
  // positions taken by the other footprint, then advance to the next ring.
  expect(points.map(({ x, y }) => [x, y])).toEqual([
    [0, 0],
    [0, -10],
    [0, 10],
    [-10, 0],
    [10, 0],
    [10, -10],
    [-10, -10],
    [-10, 10],
    [10, 10],
    [0, -20],
    [0, 20],
  ]);
});

test("zero-clearance points can share the closest free position", () => {
  const points = [5, 0, 0].map((radius) => ({ x: 0, y: 0, radius }));
  spaceInitialNodeFootprints(points, {
    classDistancePx: 0,
    datatypeDistancePx: 0,
  });
  expect(points[1]).toEqual({ x: 0, y: -10, radius: 0 });
  expect(points[2]).toEqual(points[1]);
});

test("a two-leaf tree places the root centrally and leaves at opposite radii", () => {
  const root = {
    index: 0,
    children: [{ index: 1 }, { index: 2 }],
  };
  const before = structuredClone(root);
  const points = layoutInitialTree(root, 200);
  expect(root).toEqual(before);
  expect(points.map(({ index }) => index)).toEqual([0, 1, 2]);
  expect(points[0].x).toBeCloseTo(0);
  expect(points[0].y).toBeCloseTo(0);
  expect(points[1].x).toBeCloseTo(0);
  expect(points[1].y).toBeCloseTo(200);
  expect(points[2].x).toBeCloseTo(0);
  expect(points[2].y).toBeCloseTo(-200);
});

test.each([
  [{ classDistancePx: 200, datatypeDistancePx: 120 }],
  [{ classDistancePx: 120, datatypeDistancePx: 300 }],
])(
  "native footprints retain the selected class/datatype clearance (%j)",
  (distances) => {
    const points = Array.from({ length: 18 }, (_, index) => ({
      index,
      x: 0,
      y: 0,
      radius: index % 3 ? 50 : 80,
      datatype: index % 2 === 1,
    }));
    spaceInitialNodeFootprints(points, distances);
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const a = points[i],
          b = points[j];
        const expected =
          a.datatype || b.datatype
            ? distances.datatypeDistancePx
            : distances.classDistancePx;
        expect(
          Math.hypot(a.x - b.x, a.y - b.y) - a.radius - b.radius,
        ).toBeGreaterThanOrEqual(expected - 1e-6);
      }
    }
    const prepared = structuredClone(points);
    spaceInitialNodeFootprints(points, distances);
    expect(points).toEqual(prepared);
  },
);
