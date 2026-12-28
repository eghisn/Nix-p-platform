import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { productMarkup } from "../api/_lib/catalogPage.js";
import { productCard } from "../src/components/layout.js";

const store = JSON.parse(await readFile(new URL("../public/data/public-store.json", import.meta.url), "utf8"));
for (const sku of ["NXP-2026-PUB-001", "NXP-2026-PUB-002"]) {
  const products = store.products.filter((product) => product.sku === sku);
  assert.equal(products.length, 1, `${sku} must appear once`);
  assert.equal(products[0].label, "Nix Powell");
  assert.equal(products[0].details.some((detail) => detail.startsWith("Created from finance inventory")), false);
  const html = productMarkup(products[0]);
  assert.match(html, /<dt>Label<\/dt><dd>Nix Powell<\/dd>/);
  assert.doesNotMatch(html, /<dt>Notes<\/dt>|Created from finance inventory/);
  assert.doesNotMatch(productCard(products[0]), /New-Sealed/);
  assert.match(productCard(products[0]), /<span>Poster<\/span>/);
}

assert.match(productCard({ id: "record", sku: "record", title: "Record", category: "Records", format: "Vinyl", condition: "New-Sealed", qty: 1, price: 1 }), /Vinyl\/New-Sealed/);

const main = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
assert.match(main, /\["NXP-2026-PUB-001", "NXP-2026-PUB-002"\]\.includes\(String\(product\.sku/);
const css = await readFile(new URL("../src/styles/base.css", import.meta.url), "utf8");
assert.match(css, /budun-obvious-enemies-flatlay\.png/);
assert.match(css, /budun-red-flatlay\.png/);
assert.match(css, /clip-path:\s*inset\(6\.7083% 19\.3333% 6\.625% 19\.3333%\)/);
console.log("Poster presentation and snapshot uniqueness verified.");
