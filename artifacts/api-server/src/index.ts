// This file must only import `dotenv` statically. ESM hoists `import`
// declarations and evaluates their target modules before this module's own
// top-level code runs, so any statically-imported module (e.g. `./server`,
// which pulls in the DB client) would see `process.env` before `config()`
// below has a chance to populate it. Loading `./server` via a dynamic
// `import()` defers its evaluation until after `config()` has run.
import { config } from "dotenv";
import path from "node:path";

config({ path: path.resolve(import.meta.dirname, "../../../.env") });

await import("./server.js");
