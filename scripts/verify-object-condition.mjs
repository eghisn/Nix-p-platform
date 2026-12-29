import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { OBJECT_CONDITIONS, objectConditionOptions } from "../src/data/objectCondition.js";

assert.ok(OBJECT_CONDITIONS.includes("New"));
assert.ok(OBJECT_CONDITIONS.includes("Display / Sample"));
assert.ok(!objectConditionOptions().includes("New-Sealed"));
assert.ok(objectConditionOptions("New-Sealed").includes("New-Sealed"));

const html = await readFile(new URL("../apps/finance/index.html", import.meta.url), "utf8");
const financeConditions = html.match(/const objectItemConditions = (\[[^\n]+\]);/);
assert.ok(financeConditions, "Finance object condition options must exist");
assert.deepEqual(JSON.parse(financeConditions[1]), ["", ...OBJECT_CONDITIONS]);
const source = name => {
  const match = html.match(new RegExp(`    function ${name}\\([\\s\\S]*?(?=\\n    function )`));
  assert.ok(match, `${name} must exist`);
  return match[0];
};
const context = {
  recordItemConditions: ["New-Sealed", "New-Unsealed", "Used Excellent", "Used Good"],
  apparelItemTypes: ["T-shirt"],
  apparelItemConditions: ["New With Tags", "New Without Tags"],
  objectItemConditions: ["", ...OBJECT_CONDITIONS],
  escapeHTML: value => String(value)
};
runInNewContext(`${source("conditionOptionsForItem")}\n${source("syncConditionField")}`, context);
let selected = "New-Sealed";
let markup = "";
const select = {
  get value() { return selected; },
  set innerHTML(value) { markup = value; selected = value.match(/<option value="([^"]*)" selected>/)?.[1] ?? value.match(/<option value="([^"]*)"/)?.[1] ?? ""; },
  get innerHTML() { return markup; }
};
const label = { childNodes: [{ nodeValue: "" }] };
const field = { dataset: { conditionItem: "Vinyl" }, querySelector: () => label };
const form = { elements: { itemCondition: select }, querySelector: () => field };
context.syncConditionField(form, "Object");
assert.equal(selected, "");
assert.match(markup, /value="New"/);
assert.doesNotMatch(markup, /New-Sealed/);
context.syncConditionField(form, "Object", "New-Sealed");
assert.equal(selected, "New-Sealed");
context.syncConditionField(form, "Vinyl");
assert.equal(selected, "New-Sealed");
assert.doesNotMatch(markup, /Display \/ Sample/);
console.log("Object condition options and legacy preservation verified.");
