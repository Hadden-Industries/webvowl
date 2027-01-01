import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";

const catalogPath = ".github/action-versions.json";
const githubDirectory = new URL("../.github/", import.meta.url);
const repositoryName = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/u;
const actionReference = /^([^/@\s]+\/[^/@\s]+)(\/[^@\s]+)?@([^@\s]+)$/u;
const releaseTag = /^v\d+(?:\.\d+)*$/u;
const revision = /^[0-9a-f]{40}$/u;

function readCatalog(file) {
  const catalog = JSON.parse(readFileSync(file, "utf8"));
  const { schemaVersion, actions } = catalog;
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
  return catalog;
}

function workflowActionNodes(name, source) {
  const workflow = parseDocument(source, {
    uniqueKeys: true,
    keepSourceTokens: true,
  });
  const jobs = workflow.get("jobs", true);
  if (workflow.errors.length > 0 || !isMap(jobs)) {
    throw new Error(`${name} must contain valid workflow YAML.`);
  }
  const calls = [];
  for (const { value: job } of jobs.items) {
    if (!isMap(job)) continue;
    if (job.has("uses"))
      calls.push({ node: job.get("uses", true), mapping: job });
    const steps = job.get("steps", true);
    if (!isSeq(steps)) continue;
    for (const step of steps.items) {
      if (isMap(step) && step.has("uses")) {
        calls.push({ node: step.get("uses", true), mapping: step });
      }
    }
  }
  return calls;
}

function tagEdit(source, node, anchor, tag) {
  const header =
    anchor.srcToken?.type === "block-scalar"
      ? anchor.srcToken.props.find(
          (token) => token.type === "block-scalar-header",
        )
      : undefined;
  const start = header ? header.offset + header.source.length : anchor.range[1];
  const lineBreak = source.indexOf("\n", start);
  const lineEnd = lineBreak < 0 ? source.length : lineBreak;
  const end = source[lineEnd - 1] === "\r" ? lineEnd - 1 : lineEnd;
  const tail = source.slice(start, end);
  const existing = /^([\t ,]*#[\t ]*)(v\d+(?:\.\d+)*)(?:[\t ]*)$/u.exec(tail);
  if (existing && anchor.comment) {
    const tagStart = start + existing[1].length;
    return [tagStart, tagStart + existing[2].length, tag];
  }
  if (!anchor.comment && /^[\t ]*$/u.test(tail)) {
    return [start, end, ` # ${tag}`];
  }
  if (anchor !== node && !anchor.comment) {
    // A flow sequence can have more delimiters on this line. Keep them after
    // the comment on a continuation line so the tag belongs to this scalar.
    const valueEnd = node.range[1];
    const valueLineStart = source.lastIndexOf("\n", valueEnd - 1) + 1;
    const indent = /^[ \t]*/u.exec(source.slice(valueLineStart, valueEnd))[0];
    const newline = end < lineEnd ? "\r\n" : "\n";
    return [valueEnd, valueEnd, ` # ${tag}${newline}${indent}  `];
  }
  return null;
}

function referenceEdit(source, node, replacement) {
  const [start, end] = node.range;
  const scalar = source.slice(start, end);
  const offset = scalar.lastIndexOf(node.value);
  if (offset >= 0) {
    return [start + offset, start + offset + node.value.length, replacement];
  }
  const quote = scalar[0];
  if (quote === '"' || quote === "'") {
    return [start, end, `${quote}${replacement}${quote}`];
  }
  return null;
}

function projectWorkflow(name, source, actions, unused, adopted) {
  const edits = [];
  for (const { node, mapping } of workflowActionNodes(name, source)) {
    if (!isScalar(node) || typeof node.value !== "string") {
      throw new Error(`${name} requires a literal uses value.`);
    }
    if (node.value.startsWith("./") || node.value.startsWith("docker://")) {
      continue;
    }
    const match = actionReference.exec(node.value);
    if (!match || !Object.hasOwn(actions, match[1])) {
      throw new Error(`${name} uses ${node.value} outside ${catalogPath}.`);
    }
    const [, repository, subpath = "", hash] = match;
    const comment = mapping.flow && !node.comment ? mapping : node;
    const tag = comment.comment?.trim();
    unused.delete(repository);
    if (adopted) {
      if (!revision.test(hash) || !releaseTag.test(tag)) {
        throw new Error(
          `${name} has no full SHA and release tag for ${repository}.`,
        );
      }
      const previous = adopted.get(repository);
      if (previous && (previous.revision !== hash || previous.tag !== tag)) {
        throw new Error(`Workflow pins for ${repository} disagree.`);
      }
      adopted.set(repository, { tag, revision: hash });
      continue;
    }
    const pin = actions[repository];
    if (hash !== pin.revision) {
      const edit = referenceEdit(
        source,
        node,
        `${repository}${subpath}@${pin.revision}`,
      );
      if (!edit) {
        throw new Error(
          `${name} cannot project the uses value for ${repository}.`,
        );
      }
      edits.push(edit);
    }
    if (tag !== pin.tag) {
      const edit = tagEdit(source, node, comment, pin.tag);
      if (!edit) {
        throw new Error(
          `${name} cannot project the release tag for ${repository}.`,
        );
      }
      edits.push(edit);
    }
  }
  for (const [start, end, replacement] of edits.sort((a, b) => b[0] - a[0])) {
    source = source.slice(0, start) + replacement + source.slice(end);
  }
  return source;
}

/** GitHub requires literal uses values, so workflows project the maintained pins. */
export function syncActionVersions({
  mode = "check",
  directory = githubDirectory,
} = {}) {
  const catalogFile = new URL("action-versions.json", directory);
  const workflowDirectory = new URL("workflows/", directory);
  const catalog = readCatalog(catalogFile);
  const { actions } = catalog;
  const unused = new Set(Object.keys(actions));
  const adopted = mode === "adopt" ? new Map() : null;
  const updates = [];
  for (const name of readdirSync(workflowDirectory).filter((file) =>
    /\.ya?ml$/u.test(file),
  )) {
    const file = join(fileURLToPath(workflowDirectory), name);
    const source = readFileSync(file, "utf8");
    const updated = projectWorkflow(name, source, actions, unused, adopted);
    if (source !== updated) {
      if (
        mode === "write" &&
        projectWorkflow(name, updated, actions, new Set()) !== updated
      ) {
        throw new Error(
          `${name} could not be updated to match ${catalogPath}.`,
        );
      }
      updates.push({ file, name, updated });
    }
  }
  if (unused.size > 0) {
    throw new Error(
      `Unused entries in ${catalogPath}: ${[...unused].join(", ")}.`,
    );
  }
  if (adopted) {
    let changed = false;
    for (const [name, pin] of adopted) {
      if (
        actions[name].revision !== pin.revision ||
        actions[name].tag !== pin.tag
      ) {
        Object.assign(actions[name], pin);
        changed = true;
      }
    }
    if (changed)
      writeFileSync(catalogFile, JSON.stringify(catalog, null, 2) + "\n");
    return;
  }
  if (mode !== "write" && updates.length > 0) {
    const names = updates.map(({ name }) => name).join(", ");
    throw new Error(
      `${names} drift from ${catalogPath}. Run node util/syncActionVersions.mjs --write to regenerate, or --adopt to import a reviewed update.`,
    );
  }
  for (const { file, updated } of updates) writeFileSync(file, updated);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const [flag, ...extra] = process.argv.slice(2);
    if (
      extra.length > 0 ||
      (flag && flag !== "--write" && flag !== "--adopt")
    ) {
      throw new Error(
        "Usage: node util/syncActionVersions.mjs [--write | --adopt]",
      );
    }
    syncActionVersions({ mode: flag?.slice(2) });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
