import { hierarchy, tree } from "d3";

// Keep the first point in perimeter order on exact distance ties.
function closestIndex(candidates, point) {
  let best = 0;
  let distance = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const { x, y } = candidates[i];
    const squared = (x - point.x) ** 2 + (y - point.y) ** 2;
    if (squared < distance) {
      best = i;
      distance = squared;
    }
  }
  return best;
}

/** Keep nearby tree seeds when there is room; spread only crowded points. */
function spreadCrowdedPoints(points, cellSize, gap = () => 0) {
  const cells = new Map();
  const searchedRings = new Map();
  const footprints = new Map();
  function available(x, y, point) {
    const column = Math.floor(x / cellSize);
    const row = Math.floor(y / cellSize);
    for (let dx = -1; dx <= 1; dx++) {
      const columnCells = cells.get(column + dx);
      if (!columnCells) {
        continue;
      }
      for (let dy = -1; dy <= 1; dy++) {
        for (const other of columnCells.get(row + dy) ?? []) {
          const clearance = point.radius + other.radius + gap(point, other);
          if ((x - other.x) ** 2 + (y - other.y) ** 2 < clearance ** 2) {
            return false;
          }
        }
      }
    }
    return true;
  }
  for (const point of points) {
    if (!available(point.x, point.y, point)) {
      const column = Math.round(point.x / cellSize);
      const row = Math.round(point.y / cellSize);
      const searchKey = `${column},${row},${point.radius},${point.datatype ?? false}`;
      const footprintKey = `${point.radius},${point.datatype ?? false}`;
      let footprint = footprints.get(footprintKey);
      if (!footprint) {
        footprint = { blockedColumns: new Map(), lastRing: undefined };
        footprints.set(footprintKey, footprint);
      }
      const { blockedColumns } = footprint;
      let { lastRing } = footprint;
      let best = -1;
      let nearestDistance;
      function addCandidate(dx, dy) {
        const candidateColumn = column + dx;
        const candidateRow = row + dy;
        if (blockedColumns.get(candidateColumn)?.has(candidateRow)) {
          return;
        }
        const x = candidateColumn * cellSize;
        const y = candidateRow * cellSize;
        const distance = (x - point.x) ** 2 + (y - point.y) ** 2;
        // Defer clearance checks for positions that cannot win this search.
        if (best === -1 || distance < nearestDistance) {
          if (!available(x, y, point)) {
            // Occupancy only grows, including searches from nearby cells.
            if (!blockedColumns.has(candidateColumn)) {
              blockedColumns.set(candidateColumn, new Set());
            }
            blockedColumns.get(candidateColumn).add(candidateRow);
            return;
          }
          best = lastRing.candidates.length;
          nearestDistance = distance;
        }
        lastRing.candidates.push({ x, y });
      }
      // Nearby leaves often start in the same cell. Retain the last perimeter
      // per footprint in tie-breaking order and discard impossible positions.
      // Distances and clearance still depend on the current point and grid.
      let nearest;
      let ring = searchedRings.get(searchKey) ?? 0;
      for (; !nearest; ring++) {
        if (lastRing?.key !== searchKey || lastRing.ring !== ring) {
          lastRing = { key: searchKey, ring, candidates: [] };
          footprint.lastRing = lastRing;
          for (let offset = -ring; offset <= ring; offset++) {
            addCandidate(offset, -ring);
            if (ring) {
              addCandidate(offset, ring);
            }
          }
          for (let offset = 1 - ring; offset < ring; offset++) {
            addCandidate(-ring, offset);
            addCandidate(ring, offset);
          }
        } else {
          // Other footprints can occupy a previously clear spot. Check only
          // the closest one, retiring each blocked candidate at most once.
          const { candidates } = lastRing;
          while (candidates.length) {
            best = closestIndex(candidates, point);
            const candidate = candidates[best];
            if (available(candidate.x, candidate.y, point)) {
              break;
            }
            candidates.splice(best, 1);
            best = -1;
          }
        }
        if (best !== -1) {
          nearest = lastRing.candidates[best];
          // A zero-clearance footprint can legitimately reuse the same point.
          if ((2 * point.radius + gap(point, point)) ** 2 > 0) {
            lastRing.candidates.splice(best, 1);
          }
        }
      }
      searchedRings.set(searchKey, ring - 1);
      point.x = nearest.x;
      point.y = nearest.y;
    }
    const column = Math.floor(point.x / cellSize);
    const row = Math.floor(point.y / cellSize);
    let columnCells = cells.get(column);
    if (!columnCells) {
      columnCells = new Map();
      cells.set(column, columnCells);
    }
    let cell = columnCells.get(row);
    if (!cell) {
      cell = [];
      columnCells.set(row, cell);
    }
    cell.push(point);
  }
}

/** Finish fresh placement with actual glyph bounds and the requested clear gap. */
export function spaceInitialNodeFootprints(points, distances) {
  const largestRadius = points.reduce(
    (largest, point) => Math.max(largest, point.radius),
    0,
  );
  const cellSize =
    2 * largestRadius +
    Math.max(distances.classDistancePx, distances.datatypeDistancePx);
  if (cellSize > 0) {
    spreadCrowdedPoints(points, cellSize, (a, b) =>
      a.datatype || b.datatype
        ? distances.datatypeDistancePx
        : distances.classDistancePx,
    );
  }
  return points;
}

/** Pure coordinates for an application-owned, temporary spanning tree. */
export function layoutInitialTree(root, radius) {
  if (root.children?.length === 0) {
    // D3 centers a lone root at angle π and radius zero. Preserve the signed
    // coordinates without building a hierarchy and collision grid for it.
    return [{ index: root.index, x: -0, y: 0 }];
  }
  const forest = hierarchy(root);
  tree().size([2 * Math.PI, radius])(forest);
  const defaultSpacing = radius / Math.max(1, forest.height);
  const descendants = forest.descendants();
  // Breadth-first traversal lets each edge use its requested distance while
  // retaining the tree's angular grouping. No simulation or DOM work is needed.
  const points = descendants.map((node) => {
    node.y = node.parent
      ? node.parent.y + (node.data.distance ?? defaultSpacing)
      : 0;
    return {
      index: node.data.index,
      x: node.y * Math.cos(node.x),
      y: node.y * Math.sin(node.x),
      // This coarse forest precedes native glyph sizing. It cannot establish
      // visible clearance; the fresh native drawing applies the full requested
      // gap around actual glyph footprints before fitting and painting.
      radius: (node.data.spacing ?? defaultSpacing) / 4,
    };
  });
  const cellSize = points.reduce(
    (size, point) => Math.max(size, point.radius * 2),
    0,
  );
  if (cellSize > 0) {
    spreadCrowdedPoints(points, cellSize);
  }
  return points.map(({ index, x, y }) => ({ index, x, y }));
}
