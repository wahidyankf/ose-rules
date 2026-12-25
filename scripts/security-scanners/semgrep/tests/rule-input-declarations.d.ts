// Free names that the rule inputs in this directory use without a binding. Each declaration gives its name a type only,
// so no snippet gains or loses a match. This file is a script, not a module, so the names are visible to every input.
declare const command: string;
declare const ref: string;
declare const pattern: RegExp;
declare const text: string;
declare const userInput: string;
declare const source: string;
declare const code: string;
declare const sandbox: Record<string, unknown>;
declare const path: string;
declare const dir: string;
declare const file: string;
declare const body: string;

// The package is neither installed nor typed. Its API is declared here only as far as the rule input uses it.
declare module "node-serialize" {
  const serialize: { unserialize(text: string): unknown };
  export default serialize;
}
