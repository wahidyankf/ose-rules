// Checks the mechanical rules of the JavaScript Toolchain Convention over the tracked tree. The rules are in
// scripts/lib/js-toolchain.mjs; this entry runs them over the repository it belongs to. The js-toolchain gate runs this
// at the pull-request surface.
import path from "node:path";
import { runToolchainCheck } from "./lib/js-toolchain.mjs";

const root = path.resolve(import.meta.dirname, "..");
const result = runToolchainCheck(root);
process.stderr.write(result.stderr);
process.stdout.write(result.stdout);
process.exitCode = result.exitCode;
