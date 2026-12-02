import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isScalar, parseDocument, visit } from "yaml";

const catalogPath = ".github/action-versions.json";
const workflowDirectory = new URL("../.github/workflows/", import.meta.url);
const repositoryName = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/u;
const actionReference = /^([^/@\s]+\/[^/@\s]+)(\/[^@\s]+)?@[^@\s]+$/u;
const releaseTag = /^v\d+(?:\.\d+)*$/u;
const revision = /^[0-9a-f]{40}$/u;

function readCatalog() {
  const { schemaVersion, actions } = JSON.parse(
    readFileSync(new URL("../" + catalogPath, import.meta.url), "utf8"),
  );
  if (
    schemaVersion !== 1 ||
    !actions ||
    typeof actions !== "object" ||
    Array.isArray(actions)
  ) {
    throw new Error(`${catalogPath} must declare a version 1 action catalog.`);
  }
  for (const [name, pin] of Object.entries(actions)) {
    if (
      !repositoryName.test(name) ||
      !releaseTag.test(pin?.tag) ||
      !revision.test(pin?.revision)
    ) {
      throw new Error(
        `${catalogPath} requires a release tag and SHA for ${name}.`,
      );
    }
  }
  return actions;
}

function projectWorkflow(name, source, actions, unused) {
  const workflow = parseDocument(source, { uniqueKeys: true });
  if (workflow.errors.length > 0) {
    throw new Error(`${name} must contain valid YAML.`);
  }
  const edits = [];
  visit(workflow, {
    Pair(_key, pair) {
      if (pair.key?.value !== "uses") return;
      const node = pair.value;
      if (!isScalar(node) || typeof node.value !== "string") {
        throw new Error(`${name} requires a literal uses value.`);
      }
      if (node.value.startsWith("./") || node.value.startsWith("docker://")) {
        return;
      }
      const match = actionReference.exec(node.value);
      if (!match || !Object.hasOwn(actions, match[1])) {
        throw new Error(`${name} uses ${node.value} outside ${catalogPath}.`);
      }
      const [, repository, subpath = ""] = match;
      unused.delete(repository);
      const pin = actions[repository];
      const value = `${repository}${subpath}@${pin.revision}`;
      if (node.value === value && node.comment?.trim() === pin.tag) return;

      const [start, valueEnd] = node.range;
      const lineBreak = source.indexOf("\n", valueEnd);
      const lineEnd = lineBreak < 0 ? source.length : lineBreak;
      const end = source[lineEnd - 1] === "\r" ? lineEnd - 1 : lineEnd;
      if (
        !/^[\t ]*(?:#\s*v\d+(?:\.\d+)*\s*)?$/u.test(source.slice(valueEnd, end))
      ) {
        throw new Error(
          `${name} cannot project the uses line for ${repository}.`,
        );
      }
      edits.push([start, end, `${value} # ${pin.tag}`]);
    },
  });
  for (const [start, end, replacement] of edits.sort((a, b) => b[0] - a[0])) {
    source = source.slice(0, start) + replacement + source.slice(end);
  }
  return source;
}

/** GitHub requires literal uses values, so workflows project the maintained pins. */
export function syncActionVersions({ write = false } = {}) {
  const actions = readCatalog();
  const unused = new Set(Object.keys(actions));
  const updates = [];
  for (const name of readdirSync(workflowDirectory).filter((file) =>
    /\.ya?ml$/u.test(file),
  )) {
    const file = new URL(name, workflowDirectory);
    const source = readFileSync(file, "utf8");
    const updated = projectWorkflow(name, source, actions, unused);
    if (source !== updated) updates.push({ file, name, updated });
  }
  if (unused.size > 0) {
    throw new Error(
      `Unused entries in ${catalogPath}: ${[...unused].join(", ")}.`,
    );
  }
  if (!write && updates.length > 0) {
    const names = updates.map(({ name }) => name).join(", ");
    throw new Error(
      `${names} drift from ${catalogPath}. Run node util/syncActionVersions.mjs --write.`,
    );
  }
  for (const { file, updated } of updates) writeFileSync(file, updated);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const args = process.argv.slice(2);
    const write = args.length === 1 && args[0] === "--write";
    if (args.length > 0 && !write) {
      throw new Error("Usage: node util/syncActionVersions.mjs [--write]");
    }
    syncActionVersions({ write });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
