// Repo hygiene that a careless edit could undo without any other test noticing:
// exact dependency pins, pnpm's install policies, the CI workflow's hardening,
// what .gitignore keeps out, and the wallet library's unused WalletConnect path.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string): string => readFileSync(path, "utf8");
const git = (...args: string[]): string =>
  execFileSync("git", args, { encoding: "utf8" });

const MANIFESTS = [
  "package.json",
  "packages/sdk/package.json",
  "packages/mcp/package.json",
  "packages/monitor/package.json",
  "apps/dashboard/package.json",
];

describe("dependencies", () => {
  it.each(MANIFESTS)("%s pins every dependency exactly", (path) => {
    const manifest = JSON.parse(read(path)) as Record<string, unknown>;
    for (const field of ["dependencies", "devDependencies"]) {
      const deps = (manifest[field] ?? {}) as Record<string, string>;
      for (const [name, spec] of Object.entries(deps)) {
        expect(
          spec === "workspace:*" || /^\d+\.\d+\.\d+$/.test(spec),
          `${path} ${name}@${spec}`,
        ).toBe(true);
      }
    }
  });

  it("pins pnpm itself and keeps its install policies", () => {
    const manifest = JSON.parse(read("package.json")) as {
      packageManager: string;
    };
    expect(manifest.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
    const workspace = read("pnpm-workspace.yaml");
    expect(workspace).toMatch(/^savePrefix: ""$/m);
    expect(workspace).toMatch(/^minimumReleaseAge: [1-9]\d*$/m);
    expect(workspace).toMatch(/^blockExoticSubdeps: true$/m);
    expect(workspace).toMatch(/^strictDepBuilds: true$/m);
    // No package is allowed to run an install script.
    expect(workspace).not.toMatch(/^\s+\S+: true$/m);
  });

  it("resolves every package from the registry with an integrity hash", () => {
    const lock = read("pnpm-lock.yaml");
    expect(lock).not.toMatch(/tarball:|git\+|github:|codeload\./);
    const resolutions = lock.match(/resolution: \{[^}]*\}/g) ?? [];
    expect(resolutions.length).toBeGreaterThan(0);
    for (const resolution of resolutions) {
      expect(resolution).toMatch(/integrity: sha512-/);
    }
  });
});

describe("the wallet library", () => {
  // Every advisory `pnpm audit` reports for the dashboard sits under
  // @reown/appkit, which @stacks/connect imports only when given a
  // WalletConnect project id. The dashboard must never pass one.
  it("is never given a WalletConnect option", () => {
    const dir = "apps/dashboard/src";
    for (const file of readdirSync(dir)) {
      const source = read(join(dir, file));
      expect(source, file).not.toMatch(/walletConnect|@reown|@walletconnect/i);
    }
  });
});

describe("CI", () => {
  const workflows = readdirSync(".github/workflows").map((file) =>
    read(join(".github/workflows", file)),
  );

  it("pins every action by commit SHA", () => {
    for (const workflow of workflows) {
      for (const [, ref] of workflow.matchAll(/uses: \S+@(\S+)/g)) {
        expect(ref).toMatch(/^[0-9a-f]{40}$/);
      }
    }
  });

  it("reads only, holds no secret, runs on hosted runners and drops the token after checkout", () => {
    for (const workflow of workflows) {
      expect(workflow).not.toMatch(/pull_request_target|workflow_run/);
      expect(workflow).toMatch(/^permissions:\n {2}contents: read$/m);
      expect(workflow).not.toMatch(/\$\{\{\s*secrets\./);
      // The repo is public, so a fork's pull request can rewrite a workflow.
      // No job may name a self-hosted runner: every job is GitHub-hosted,
      // with a literal label a fork cannot steer by an expression.
      expect(workflow).not.toMatch(/self-hosted/);
      const jobs = workflow.match(/^ {4}runs-on: .*$/gm) ?? [];
      expect(jobs.length).toBeGreaterThan(0);
      for (const runsOn of jobs) {
        expect(runsOn).toBe("    runs-on: ubuntu-latest");
      }
      const checkouts = workflow.match(/uses: actions\/checkout@/g) ?? [];
      const dropped = workflow.match(/persist-credentials: false/g) ?? [];
      expect(dropped.length).toBe(checkouts.length);
    }
  });
});

describe("secrets", () => {
  it.each([
    "apps/dashboard/testnet.config.json",
    ".env",
    ".env.local",
    ".cache/x",
    "settings/Testnet.toml",
    "settings/Mainnet.toml",
    "tests/bitflow-remote/settings/Testnet.toml",
    "tests/bitflow-remote/settings/Mainnet.toml",
    "deployments/default.testnet-plan.yaml",
  ])("git ignores %s", (path) => {
    expect(git("check-ignore", "--no-index", path).trim()).toBe(path);
  });

  // These keys are this repo's own, not Clarinet's defaults, and they are
  // public: the demo bundles Devnet.toml. Anything sent to their addresses on
  // a real network can be taken by anyone. The hashes pin the set, so a key
  // added to a tracked settings file (a real one, by mistake) fails here.
  const THROWAWAY_MNEMONIC_SHA256 = [
    "375114c0d5a4bfb70023a6dcab1b67859665828db57d9a5d7a5cab9aceeaaecb",
    "4af0790b20d27be87ba9d14f1bff3f2c1a1783d444f9632d14c69f3d127d103a",
    "5a67eaa3a235a65c0bf724c6f33cef17acfa3c57658bfc7224196707f47a1f0c",
    "773c1e0efb25931f44f3c49e56357b4095d9caa453937b6c678fa49c12f66e9a",
    "d04ab232758d51fce47e286c96901f0a8cb5772a297641321dd28ca3da5a2e4e",
  ];

  it("tracks only the Simnet and Devnet settings, holding only the pinned throwaway mnemonics", () => {
    const settings = git("ls-files", "*settings/*.toml").trim().split("\n");
    for (const path of settings) {
      expect(path).toMatch(/(^|\/)settings\/(Simnet|Devnet)\.toml$/);
    }
    const hashes = new Set(
      settings.flatMap((path) =>
        [...read(path).matchAll(/^mnemonic = "([^"]+)"/gm)].map((m) =>
          createHash("sha256").update(m[1]!).digest("hex"),
        ),
      ),
    );
    expect([...hashes].sort()).toStrictEqual(THROWAWAY_MNEMONIC_SHA256);
    // Every key line in those files is a mnemonic the check above covers:
    // none is written in a form the pattern above does not read.
    for (const path of settings) {
      const text = read(path);
      expect(text).not.toMatch(/^\s*["']?(secret_key|private_key)["']?\s*=/im);
      expect(text.match(/mnemonic/gi)).toHaveLength(
        text.match(/^mnemonic = "[^"]+"/gm)?.length ?? 0,
      );
    }
  });
});
