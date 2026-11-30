import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import {
  buildArchiveName,
  createProjectArchive,
  readGitMetadata,
} from "./zip.mjs";

const execFileAsync = promisify(execFile);

describe("buildArchiveName", () => {
  it("creates a filesystem-safe name from the branch and commit", () => {
    expect(buildArchiveName("feature/topic\\windows", "a1b2c3d")).toBe(
      "webvowl-feature-topic-windows-a1b2c3d.zip",
    );
  });
});

describe("readGitMetadata", () => {
  it("reads the current branch and abbreviated commit without shell output", async () => {
    const repository = await mkdtemp(join(tmpdir(), "webvowl-git-"));

    try {
      await execFileAsync("git", ["init"], { cwd: repository });
      await writeFile(join(repository, "tracked.txt"), "tracked content");
      await execFileAsync("git", ["add", "tracked.txt"], { cwd: repository });
      await execFileAsync(
        "git",
        [
          "-c",
          "user.name=WebVOWL Test",
          "-c",
          "user.email=webvowl@example.invalid",
          "-c",
          "commit.gpgsign=false",
          "commit",
          "-m",
          "initial commit",
        ],
        { cwd: repository },
      );
      await execFileAsync("git", ["branch", "-M", "feature/test"], {
        cwd: repository,
      });

      const metadata = await readGitMetadata(repository);

      expect(metadata.branch).toBe("feature/test");
      expect(metadata.shortSha).toMatch(/^[a-f\d]{7}$/u);
    } finally {
      await rm(repository, { force: true, recursive: true });
    }
  });
});

describe("createProjectArchive", () => {
  it("refuses an unproven deploy directory and keeps an existing archive", async () => {
    const repository = await mkdtemp(join(tmpdir(), "webvowl-project-"));

    try {
      await execFileAsync("git", ["init"], { cwd: repository });
      await mkdir(join(repository, "deploy"));
      await writeFile(join(repository, "deploy", "index.html"), "WebVOWL");
      await execFileAsync("git", ["add", "deploy/index.html"], {
        cwd: repository,
      });
      await execFileAsync(
        "git",
        [
          "-c",
          "user.name=WebVOWL Test",
          "-c",
          "user.email=webvowl@example.invalid",
          "-c",
          "commit.gpgsign=false",
          "commit",
          "-m",
          "initial commit",
        ],
        { cwd: repository },
      );
      await execFileAsync("git", ["branch", "-M", "release/test"], {
        cwd: repository,
      });

      const { branch, shortSha } = await readGitMetadata(repository);
      const outputPath = join(repository, buildArchiveName(branch, shortSha));
      await writeFile(outputPath, "previous archive");

      await expect(createProjectArchive(repository)).rejects.toThrow(
        /production build/iu,
      );
      expect(await readFile(outputPath, "utf8")).toBe("previous archive");
      expect(
        await readFile(join(repository, "deploy", "index.html"), "utf8"),
      ).toBe("WebVOWL");
    } finally {
      await rm(repository, { force: true, recursive: true });
    }
  });
});
