import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const store = JSON.parse(await readFile(new URL("../public/data/public-store.json", import.meta.url), "utf8"));
for (const sku of ["NXP-2026-PUB-001", "NXP-2026-PUB-002"]) {
  const products = store.products.filter((product) => product.sku === sku);
  assert.equal(products.length, 1, `${sku} must appear once`);
  assert.equal(products[0].label, "Nix Powell");
  assert.equal(products[0].details.some((detail) => detail.startsWith("Created from finance inventory")), false);
}

const main = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
assert.match(main, /\["NXP-2026-PUB-001", "NXP-2026-PUB-002"\]\.includes\(String\(product\.sku/);
const css = await readFile(new URL("../src/styles/base.css", import.meta.url), "utf8");
assert.match(css, /budun-obvious-enemies-flatlay\.png/);
assert.match(css, /budun-red-flatlay\.png/);
assert.match(css, /clip-path:\s*inset\(6\.7083% 19\.3333% 6\.625% 19\.3333%\)/);
console.log("Poster presentation and snapshot uniqueness verified.");
