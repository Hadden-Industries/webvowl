export const NODE_RANKING_POLICY_VERSION = "connected-sqrt-display-v1";
export const PREVIEW_NODE_RANKING_POLICY_VERSION = "connected-sqrt-preview-v1";
const compareKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const isCountedOccurrence = ({ kind }) =>
  kind === "class-node" || kind === "datatype-node";

/** Cheap, revision-local ties for the first drawing; never artifact identity. */
export function previewNodeOrderingKeys(inspection) {
  const records = new Map(
    ["subjects", "roles", "expressions"].flatMap((name) =>
      inspection.records[name].map((record) => [record.id, record]),
    ),
  );
  return {
    correspondence: inspection.occurrences
      .filter(isCountedOccurrence)
      .map((node) => {
        const anchors = (node.targets ?? [node.target])
          .map((id) => {
            const record = records.get(id);
            return `${record.kind}:${records.get(record.subject)?.iri ?? id}`;
          })
          .sort();
        return {
          previous: node.id,
          // Node kind, sorted anchors and the local handle order display ties;
          // they do not issue persistent or semantic identity.
          current: JSON.stringify([node.kind, anchors, node.id]),
        };
      }),
  };
}

// Each private row belongs to at most one frontier. Keep its heap position
// on the row so moving it never needs a second lookup or a stale heap entry.
class RankingFrontier {
  constructor(compare) {
    this.compare = compare;
    this.rows = [];
  }
  swap(a, b) {
    [this.rows[a], this.rows[b]] = [this.rows[b], this.rows[a]];
    this.rows[a].heapIndex = a;
    this.rows[b].heapIndex = b;
  }
  // A queued node only gains selected neighbors. Component heads are removed
  // before their priority changes, so both insertions and updates only rise.
  insertOrPromote(row) {
    let index = row.heapIndex;
    if (index === -1) {
      index = this.rows.length;
      row.heapIndex = index;
      this.rows.push(row);
    }
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.compare(this.rows[index], this.rows[parent]) >= 0) {
        break;
      }
      this.swap(index, parent);
      index = parent;
    }
  }
  down(index) {
    for (;;) {
      let best = index;
      for (const child of [index * 2 + 1, index * 2 + 2]) {
        if (
          child < this.rows.length &&
          this.compare(this.rows[child], this.rows[best]) < 0
        ) {
          best = child;
        }
      }
      if (best === index) {
        return;
      }
      this.swap(index, best);
      index = best;
    }
  }
  take() {
    const first = this.rows[0];
    const last = this.rows.pop();
    first.heapIndex = -1;
    if (this.rows.length) {
      this.rows[0] = last;
      last.heapIndex = 0;
      this.down(0);
    }
    return first;
  }
}

/** One complete occurrence permutation; count/camera/placement never enter it. */
export function rankCanonicalNodeOccurrences(
  occurrences,
  upstreamHidden,
  identity,
) {
  const hidden = new Set(upstreamHidden);
  const keys = new Map(
    identity.correspondence.map(({ previous, current }) => [previous, current]),
  );
  const nodes = new Map(
    occurrences
      .filter((row) => isCountedOccurrence(row) && !hidden.has(row.id))
      .map(({ id }) => [
        id,
        {
          id,
          key: keys.get(id),
          neighbors: new Set(),
          incident: 0,
          selectedNeighbors: 0,
          discovered: false,
          selected: false,
          heapIndex: -1,
        },
      ]),
  );
  const eligible = [...nodes.values()];
  if (
    eligible.some(({ key }) => typeof key !== "string") ||
    new Set(eligible.map(({ key }) => key)).size !== nodes.size
  ) {
    throw new TypeError(
      "Complete, unique native node ranking identity is required.",
    );
  }
  for (const edge of occurrences) {
    if (!edge.kind.endsWith("-edge") || hidden.has(edge.id)) {
      continue;
    }
    const endpoints = [...new Set(edge.ends ?? [edge.from, edge.to])]
      .map((id) => nodes.get(id))
      .filter(Boolean);
    // Visibility closure has already removed edges with ineligible endpoints.
    for (const node of endpoints) {
      node.incident += 1;
      for (const other of endpoints) {
        if (other !== node) {
          node.neighbors.add(other);
        }
      }
    }
  }
  // When filters leave only singletons, all component priorities are equal.
  // Self-loops affect multiplicity inside a component, never its merge key.
  if (eligible.every((node) => !node.neighbors.size)) {
    eligible.sort((a, b) => compareKey(a.key, b.key));
    return Object.freeze(eligible.map((node) => node.id));
  }
  const compareNode = (a, b) =>
    b.selectedNeighbors - a.selectedNeighbors ||
    b.neighbors.size - a.neighbors.size ||
    b.incident - a.incident ||
    compareKey(a.key, b.key);
  // Square priorities and cross-multiply exactly. Only the emitted
  // component's denominator changes between successive heap operations.
  const merger = new RankingFrontier((a, b) => {
    const left = a.size * b.denominator;
    const right = b.size * a.denominator;
    return left > right ? -1 : left < right ? 1 : compareKey(a.key, b.key);
  });
  function addComponent(sequence, key) {
    merger.insertOrPromote({
      sequence,
      key,
      emitted: 0,
      size: BigInt(sequence.length),
      denominator: 1n,
      heapIndex: -1,
    });
  }
  for (const start of eligible) {
    if (start.discovered) {
      continue;
    }
    if (!start.neighbors.size) {
      addComponent([start.id], start.key);
      continue;
    }
    let seed = start;
    let key = start.key;
    const pending = [start];
    start.discovered = true;
    while (pending.length) {
      const node = pending.pop();
      for (const neighbor of node.neighbors) {
        if (!neighbor.discovered) {
          neighbor.discovered = true;
          pending.push(neighbor);
        }
      }
      if (compareNode(node, seed) < 0) {
        seed = node;
      }
      if (compareKey(node.key, key) < 0) {
        key = node.key;
      }
    }
    const frontier = new RankingFrontier(compareNode);
    frontier.insertOrPromote(seed);
    const sequence = [];
    while (frontier.rows.length) {
      const node = frontier.take();
      node.selected = true;
      sequence.push(node.id);
      for (const neighbor of node.neighbors) {
        if (neighbor.selected) {
          continue;
        }
        neighbor.selectedNeighbors += 1;
        frontier.insertOrPromote(neighbor);
      }
    }
    addComponent(sequence, key);
  }
  if (merger.rows.length === 1) {
    return Object.freeze(merger.rows[0].sequence);
  }
  const order = [];
  while (merger.rows.length) {
    const component = merger.take();
    order.push(component.sequence[component.emitted++]);
    if (component.emitted < component.sequence.length) {
      component.denominator = BigInt(component.emitted + 1) ** 2n;
      merger.insertOrPromote(component);
    }
  }
  return Object.freeze(order);
}
