// RFC 8785 uses ECMAScript's primitive spelling, including -0 and exponents.
// Check the cases where native JSON serialization would silently lose data.
function scalarText(value) {
  if (typeof value === "string") {
    if (!value.isWellFormed()) {
      throw new TypeError("Lone surrogate is not allowed");
    }
    return JSON.stringify(value);
  }
  if (value === null || typeof value === "boolean" || Number.isFinite(value)) {
    return String(value);
  }
  throw new TypeError("Expected a string, finite number, boolean or null");
}

function isContainer(value) {
  return value !== null && typeof value === "object";
}

/** Serialize admitted JSON data without consuming the call stack for nested values. */
export function canonicalJsonText(value) {
  if (!isContainer(value)) {
    return scalarText(value);
  }
  const active = new Set();
  const stack = [];
  const output = [];
  function open(container) {
    if (active.has(container)) {
      throw new TypeError("Cycle in canonical JSON");
    }
    active.add(container);
    // Default sorting compares raw UTF-16 code units. Emit keys directly so
    // integer-like names cannot be reordered by JS property enumeration.
    const keys = Array.isArray(container)
      ? null
      : Object.keys(container).sort();
    stack.push({ container, keys, index: 0 });
    output.push(keys ? "{" : "[");
  }

  open(value);
  while (stack.length) {
    const frame = stack.at(-1);
    const { container, keys, index } = frame;
    if (index === (keys ?? container).length) {
      output.push(keys ? "}" : "]");
      active.delete(container);
      stack.pop();
      continue;
    }
    if (index > 0) {
      output.push(",");
    }
    frame.index++;
    const key = keys ? keys[index] : index;
    if (keys) {
      output.push(scalarText(key), ":");
    }
    const child = container[key];
    if (isContainer(child)) {
      open(child);
    } else {
      output.push(scalarText(child));
    }
  }
  return output.join("");
}
