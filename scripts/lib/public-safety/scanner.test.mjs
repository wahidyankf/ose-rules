// The pinned scanner's cache: the digest tools it may use, the cache root it is found under, and the refusals for a
// platform it does not pin, and for a stamp that is not a file.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { bootstrapScanner, digestOf, verifyCachedScanner } from "./scanner.mjs";
import { newScope, ScanError } from "./scan.mjs";
import {
  hostPlatform,
  isolatedEnv,
  realProgram,
  stubScannerCache,
  tempDir,
  TRUFFLEHOG_VERSION,
  writeScript,
} from "./test-harness.mjs";

const ABC_DIGEST = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const SCANNER_NAME = "trufflehog";

await test("a digest uses sha256sum where shasum is absent, and no digest when neither tool is", async (t) => {
  const dir = tempDir(t);
  const tools = path.join(dir, "tools");
  mkdirSync(tools);
  symlinkSync(realProgram("sha256sum"), path.join(tools, "sha256sum"));
  const file = path.join(dir, "abc.txt");
  writeFileSync(file, "abc");
  assert.equal(await digestOf(newScope({ cwd: dir, env: isolatedEnv({ PATH: tools }) }), file), ABC_DIGEST);
  const none = path.join(dir, "none");
  mkdirSync(none);
  assert.equal(await digestOf(newScope({ cwd: dir, env: isolatedEnv({ PATH: none }) }), file), undefined);
});

await test("a cached scanner whose stamp is not a file refuses, as a stamp that does not match", async (t) => {
  const dir = tempDir(t);
  const bin = path.join(dir, SCANNER_NAME);
  writeScript(bin, ["exit 0"]);
  const stamp = path.join(dir, "stamp-dir");
  mkdirSync(stamp);
  await assert.rejects(
    verifyCachedScanner(newScope({ cwd: dir, env: isolatedEnv() }), bin, stamp),
    (caught) =>
      caught instanceof ScanError &&
      caught.message === "the cached scanner does not match what was extracted: refusing to run it"
  );
});

await test("an XDG cache root holds the pinned scanner when no cache override is set", async (t) => {
  const base = tempDir(t);
  const xdg = path.join(base, "xdg");
  const root = path.join(xdg, "ose-public-safety");
  stubScannerCache(root);
  const scope = newScope({ cwd: base, env: isolatedEnv({ PUBLIC_SAFETY_CACHE: undefined, XDG_CACHE_HOME: xdg }) });
  const bin = await bootstrapScanner(scope, base, { dir: undefined });
  assert.equal(bin, path.join(root, "trufflehog", TRUFFLEHOG_VERSION, hostPlatform(), SCANNER_NAME));
});

await test("a platform with no pinned scanner refuses, whether its system or its machine is unpinned", async (t) => {
  const base = tempDir(t);
  const scope = newScope({ cwd: base, env: isolatedEnv({ PUBLIC_SAFETY_CACHE: path.join(base, "cache") }) });
  t.mock.method(os, "platform", () => "freebsd");
  await assert.rejects(
    bootstrapScanner(scope, base, { dir: undefined }),
    (caught) => caught instanceof ScanError && caught.message === "unsupported platform: refusing to scan"
  );
  t.mock.method(os, "platform", () => "linux");
  t.mock.method(os, "arch", () => "ia32");
  await assert.rejects(
    bootstrapScanner(scope, base, { dir: undefined }),
    (caught) => caught instanceof ScanError && caught.message === "unsupported platform: refusing to scan"
  );
});
