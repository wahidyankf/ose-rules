// Formats the staged paths the gate selected. The logic lives in scripts/lib/format-staged.mjs.
import { runFormatStaged } from "./lib/format-staged.mjs";

const FIRST_PATH_ARGUMENT = 2;

process.exitCode = runFormatStaged({ env: process.env, files: process.argv.slice(FIRST_PATH_ARGUMENT) });
