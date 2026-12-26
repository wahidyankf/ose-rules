// The pinned TruffleHog scanner: the approved digests, the platform it runs on, and the cache entry it lives in. A
// cache entry is verified against the digest of what was extracted, and a new entry is published in one rename.
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { hasCommand, run, scanError } from "./scan.mjs";
import { stripNewlines } from "./text.mjs";

export const TRUFFLEHOG_VERSION = "3.97.1";
const DOWNLOAD_SECONDS = "180";
const EXECUTABLE_NAME = "trufflehog";
const STAMP_NAME = "trufflehog.sha256";
const SYSTEMS = new Set(["darwin", "linux"]);
const MACHINES = new Map([
  ["x64", "amd64"],
  ["arm64", "arm64"],
]);

// Digests are the GitHub release-asset API `digest` values for v3.97.1. No other source is approved, and a
// mismatch is a scan error rather than a warning.
/** @type {Readonly<Record<string, string>>} */
const APPROVED_DIGESTS = Object.freeze({
  darwin_amd64: "1515710bb16be5653ca9986c27ecd1a0e7536fc6e53ad46f7100992692f6a05f",
  darwin_arm64: "1af86cf30c1cc5c1735ec6af9292b399ec9bed3ff1b30be13fcbfd4a30ab449a",
  linux_amd64: "f863ea3a8d786f7d097870496c977944cce7372a2fe1e56707d965016e543ece",
  linux_arm64: "57bfcc0988aae3f2ef97e74abe1138cf37a8fbd84dd26299062c77a6a6b125dd",
});

/**
 * The staging directory a publish may leave behind. The caller removes it when the scan ends.
 * @typedef {{ dir: string | undefined }} Stage
 */

/**
 * Names the platform the way the pinned release does, or undefined when it has no pinned build.
 * @param {string} osPlatform
 * @param {string} osArch
 * @returns {string | undefined}
 */
export function platformName(osPlatform, osArch) {
  const machine = MACHINES.get(osArch);
  return SYSTEMS.has(osPlatform) && machine !== undefined ? `${osPlatform}_${machine}` : undefined;
}

/**
 * The approved digest of a platform's pinned release, or undefined when it has none.
 * @param {string} plat
 * @returns {string | undefined}
 */
export function approvedDigest(plat) {
  return Object.hasOwn(APPROVED_DIGESTS, plat) ? APPROVED_DIGESTS[plat] : undefined;
}

/**
 * Tells whether a path exists and may be executed.
 * @param {string} file
 * @returns {boolean}
 */
function isExecutable(file) {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Tells whether a path can be read.
 * @param {string} file
 * @returns {boolean}
 */
function isReadable(file) {
  try {
    accessSync(file, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The SHA-256 digest of a file, as shasum or sha256sum reports it, or undefined when no digest tool reads it.
 * @param {import("./scan.mjs").Scope} scope
 * @param {string} file
 * @returns {Promise<string | undefined>}
 */
export async function digestOf(scope, file) {
  let reply;
  if (hasCommand("shasum", scope.env)) {
    reply = await run(scope, "shasum", ["-a", "256", file]);
  } else if (hasCommand("sha256sum", scope.env)) {
    reply = await run(scope, "sha256sum", [file]);
  } else {
    return;
  }
  if (reply.status !== 0) {
    return;
  }
  return reply.stdout.toString("latin1").split(" ")[0];
}

/**
 * The digest a stamp records, with its trailing newlines dropped; a stamp that cannot be read records nothing.
 * @param {string} stamp
 * @returns {string}
 */
function readStamp(stamp) {
  try {
    return stripNewlines(readFileSync(stamp, "latin1"));
  } catch {
    return "";
  }
}

/**
 * Verifies a cache entry against its stamp. The stamp carries the digest approved at extraction, so a binary that
 * drifted from it drifted after approval. A missing stamp is refused, never re-downloaded.
 * @param {import("./scan.mjs").Scope} scope
 * @param {string} bin
 * @param {string} stamp
 */
export async function verifyCachedScanner(scope, bin, stamp) {
  if (!isExecutable(bin)) {
    scanError("the scanner cache entry holds no executable scanner: remove the scanner cache directory and run again");
  }
  if (!isReadable(stamp)) {
    scanError(
      "the cached scanner carries no record of what was extracted: remove the scanner cache directory and run again"
    );
  }
  const actual = await digestOf(scope, bin);
  if (actual === undefined) {
    scanError("cannot digest the cached scanner");
  }
  if (actual !== readStamp(stamp)) {
    scanError("the cached scanner does not match what was extracted: refusing to run it");
  }
}

/**
 * The cache root: the override, then the XDG cache, then the home cache.
 * @param {NodeJS.ProcessEnv} env
 * @returns {string}
 */
function cacheRoot(env) {
  if (env.PUBLIC_SAFETY_CACHE) {
    return env.PUBLIC_SAFETY_CACHE;
  }
  if (env.XDG_CACHE_HOME) {
    return `${env.XDG_CACHE_HOME}/ose-public-safety`;
  }
  if (!env.HOME) {
    scanError("cannot locate the scanner cache: HOME is not set");
  }
  return `${env.HOME}/.cache/ose-public-safety`;
}

/**
 * Publishes the staged entry with one rename, as the shell does. When the directory is absent, a rename lands the whole
 * entry at once. A rename that lost a race lands inside the winner's entry, and that copy is removed. When the
 * directory is present, this run's staging directory is discarded and the entry as it stands is used.
 * @param {import("./scan.mjs").Scope} scope
 * @param {Stage} stage
 * @param {string} staging
 * @param {string} dir
 */
async function publish(scope, stage, staging, dir) {
  try {
    rmdirSync(dir);
  } catch {
    // Not an empty directory: a published entry, or nothing at all. The check below decides.
  }
  if (existsSync(dir)) {
    rmSync(staging, { force: true, recursive: true });
    stage.dir = undefined;
    return;
  }
  const moved = await run(scope, "mv", ["--", staging, dir]);
  stage.dir = undefined;
  if (moved.status !== 0) {
    scanError("cannot publish the scanner cache entry");
  }
  const landed = path.join(dir, path.basename(staging));
  if (existsSync(landed)) {
    rmSync(landed, { force: true, recursive: true });
  }
}

/**
 * Extracts and stamps the pinned scanner in a fresh staging directory, verifies it, and publishes it.
 * @param {import("./scan.mjs").Scope} scope
 * @param {string} tarball
 * @param {string} parent
 * @param {Stage} stage
 * @returns {Promise<string>} the staging directory
 */
async function extract(scope, tarball, parent, stage) {
  let staging;
  try {
    staging = mkdtempSync(path.join(parent, ".stage."));
  } catch {
    scanError("cannot create a staging directory for the scanner");
  }
  stage.dir = staging;
  const extracted = await run(scope, "tar", ["-xzf", tarball, "-C", staging, EXECUTABLE_NAME]);
  if (extracted.status !== 0) {
    scanError("cannot extract the pinned scanner");
  }
  const staged = path.join(staging, EXECUTABLE_NAME);
  const marked = await run(scope, "chmod", ["+x", staged]);
  if (marked.status !== 0) {
    scanError("cannot make the scanner executable");
  }
  if (!isExecutable(staged)) {
    scanError("the scanner is not executable after extraction");
  }
  const digest = await digestOf(scope, staged);
  if (digest === undefined) {
    scanError("cannot record what was extracted");
  }
  const stagedStamp = path.join(staging, STAMP_NAME);
  writeFileSync(stagedStamp, `${digest}\n`);
  await verifyCachedScanner(scope, staged, stagedStamp);
  return staging;
}

/**
 * Finds the pinned scanner in the cache, or downloads, verifies, extracts, and publishes it once, and returns its path.
 * The download is the only network access, and it happens only when the pinned version is absent from the cache.
 * @param {import("./scan.mjs").Scope} scope
 * @param {string} work - the scan's private working directory
 * @param {Stage} stage
 * @returns {Promise<string>}
 */
export async function bootstrapScanner(scope, work, stage) {
  const plat = platformName(os.platform(), os.arch());
  if (plat === undefined) {
    scanError("unsupported platform: refusing to scan");
  }
  const want = approvedDigest(plat);
  if (want === undefined) {
    scanError("no approved digest for this platform");
  }
  const parent = `${cacheRoot(scope.env)}/trufflehog/${TRUFFLEHOG_VERSION}`;
  const dir = `${parent}/${plat}`;
  const bin = path.join(dir, EXECUTABLE_NAME);
  const stamp = path.join(dir, STAMP_NAME);
  if (isExecutable(bin)) {
    await verifyCachedScanner(scope, bin, stamp);
    return bin;
  }
  try {
    mkdirSync(parent, { recursive: true });
  } catch {
    scanError("cannot create the scanner cache");
  }
  const tarball = path.join(work, "trufflehog.tar.gz");
  const url = `https://github.com/trufflesecurity/trufflehog/releases/download/v${TRUFFLEHOG_VERSION}/trufflehog_${TRUFFLEHOG_VERSION}_${plat}.tar.gz`;
  const download = await run(scope, "curl", ["-sSfL", "--max-time", DOWNLOAD_SECONDS, "-o", tarball, url]);
  if (download.status !== 0) {
    scanError("cannot download the pinned scanner");
  }
  const actual = await digestOf(scope, tarball);
  if (actual === undefined) {
    scanError("cannot digest the downloaded scanner");
  }
  if (actual !== want) {
    scanError("scanner digest mismatch: refusing to extract");
  }
  const staging = await extract(scope, tarball, parent, stage);
  await publish(scope, stage, staging, dir);
  await verifyCachedScanner(scope, bin, stamp);
  return bin;
}
