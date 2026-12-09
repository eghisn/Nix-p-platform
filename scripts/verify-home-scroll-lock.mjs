import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
assert.match(source, /classList\.toggle\("page-lock",\s*Boolean\(isLoginView\)\)/);
assert.doesNotMatch(source, /classList\.toggle\("page-lock",\s*path\s*===\s*"\/"\s*\|\|/);
console.log("Homepage scroll lock and login lock regression guard passed.");
