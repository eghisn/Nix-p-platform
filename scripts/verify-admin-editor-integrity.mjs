import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { comparePublicCatalogRevision } from "../api/_lib/publicCatalogDeployment.js";
import { publicProductFingerprint } from "../api/_lib/publicCatalogRevision.js";
import { fromProductRow } from "../api/_lib/supabase.js";

const baseProduct = {
  id: "record-1",
  sku: "NXP-TEST-001",
  title: "Test Release",
  artist: "Test Artist",
  category: "Records",
  format: "Vinyl",
  edition: "Black vinyl",
  barcode: "1234567890123",
  catalogNumber: "TEST-01",
  vinylSize: "12",
  condition: "New-Unsealed",
  mediaCondition: "Near Mint - Light surface noise between tracks",
  sleeveCondition: "Very Good - Sleeve has a small tear",
  mediaConditionGrade: "Near Mint",
  mediaConditionNote: "Light surface noise between tracks",
  sleeveConditionGrade: "Very Good",
  sleeveConditionNote: "Sleeve has a small tear",
  year: 2026,
  label: "Test Label",
  image: "/public/test.jpg",
  images: ["/public/test.jpg"],
  description: "A precise editorial description.",
  reviewQuote: "A precise review quote.",
  reviewSource: "Test Source",
  relatedArtists: ["Related Artist"],
  publishStatus: "Published",
  visibility: "Public"
};

const researchedProduct = fromProductRow({
  ...baseProduct,
  publish_status: "Draft",
  raw: {
    researchSources: [{ source: "Official artist", url: "https://artist.example/release" }],
    metadataSourceUrl: "https://musicbrainz.org/release/example"
  }
}, { privateScope: true, compactAdmin: true });
assert.equal(researchedProduct.researchSources[0].source, "Official artist");
assert.equal(researchedProduct.metadataSourceUrl, "https://musicbrainz.org/release/example");

assert.equal(
  comparePublicCatalogRevision([baseProduct], [baseProduct]).confirmed,
  true,
  "An identical public product must verify."
);
for (const [field, value] of [
  ["barcode", "9999999999999"],
  ["vinylSize", "7"],
  ["edition", "Gold vinyl"],
  ["sleeveCondition", "Corner crease"],
  ["mediaConditionGrade", "Very Good"],
  ["sleeveConditionNote", "Spine wear"],
  ["description", "Different editorial copy."],
  ["relatedArtists", ["Different Artist"]],
  ["images", ["/public/different.jpg"]],
  ["financeMetadata", { objectAvailability: "Made to order", objectLeadTime: "3-4 weeks" }]
]) {
  const changed = { ...baseProduct, [field]: value };
  assert.notEqual(publicProductFingerprint(changed), publicProductFingerprint(baseProduct));
  assert.equal(
    comparePublicCatalogRevision([baseProduct], [changed], [baseProduct.sku]).confirmed,
    false,
    `${field} must be part of live deployment verification.`
  );
}
assert.equal(
  comparePublicCatalogRevision([{ ...baseProduct, publishStatus: "Draft", visibility: "Private" }], [], [baseProduct.sku]).confirmed,
  true,
  "An unpublished product is confirmed only when absent from public catalog."
);
assert.equal(
  comparePublicCatalogRevision([{ ...baseProduct, publishStatus: "Draft", visibility: "Private" }], [baseProduct], [baseProduct.sku]).confirmed,
  false,
  "A stale public product must block unpublish confirmation."
);

const adminStoreSource = await readFile(new URL("../src/services/adminStore.js", import.meta.url), "utf8");
const adminUiSource = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
assert.match(adminUiSource, /formOnly \? adminStore\.listProducts\(\{ includeDrafts: true \}\)/, "Editing a product must use the current editor snapshot.");
assert.match(adminUiSource, /await refreshAdminProductForm\(\)/, "Edit must refresh the product form without rerendering the workspace.");
assert.match(adminUiSource, /name="expectedEditRevision"/, "The edit form must retain the revision it displayed.");
assert.match(adminStoreSource, /data\.expectedEditRevision === undefined \? existing\?\.editRevision \|\| 0 : Number\(data\.expectedEditRevision\)/, "Saving must use the revision displayed in the edit form.");
assert.match(adminUiSource, /Array\.isArray\(product\.researchSources\)/, "Admin source links must read flattened research data.");
assert.match(adminUiSource, /product\.metadataSourceUrl \|\| raw\.metadataSourceUrl/);
const saveProductSource = adminStoreSource.slice(
  adminStoreSource.indexOf("async saveProduct(data)"),
  adminStoreSource.indexOf("updateProductStatus", adminStoreSource.indexOf("async saveProduct(data)"))
);
assert.match(saveProductSource, /persistProduct\(product/);
assert.doesNotMatch(saveProductSource, /writeStore\(/, "Save Product must not write the complete Admin store.");
assert.match(adminStoreSource, /function isLegacyExampleImage\(value\)/);
assert.match(adminStoreSource, /\.map\(usableProductImage\)/, "Legacy example images must be excluded from galleries.");
assert.doesNotMatch(
  saveProductSource,
  /\|\|\s*"\/public\/nixp-product-example-paper\.png"/,
  "Save Product must never persist the sample placeholder as a product cover."
);

const serverStoreSource = await readFile(new URL("../api/admin/store.js", import.meta.url), "utf8");
assert.match(serverStoreSource, /tables:\s*\["artists", "collections", "requests", "offers"\]/);
assert.match(serverStoreSource, /commerceAction=home-slider|action === "home-slider"/);
assert.match(serverStoreSource, /action === "vinyl-size-backfill"/);
assert.match(serverStoreSource, /isExplicitLegacyVinylSize/);

const researchSource = await readFile(new URL("../api/_lib/catalogResearchJobs.js", import.meta.url), "utf8");
assert.match(researchSource, /lease_expires_at/);
assert.match(researchSource, /recoverExpiredCatalogResearchJobs/);
assert.match(researchSource, /worker-lease-expired/);
assert.match(researchSource, /publicationJobsForProducts/);
assert.match(researchSource, /request_fingerprint=eq/);

const supabaseSource = await readFile(new URL("../api/_lib/supabase.js", import.meta.url), "utf8");
assert.match(supabaseSource, /saveProductPublicationStatus\(store, productId, \{ expectedRevision/);
assert.match(supabaseSource, /edit_revision=eq\.\$\{currentRevision\}/);

const financeSource = await readFile(new URL("../api/_lib/financeState.js", import.meta.url), "utf8");
assert.match(financeSource, /editorial_updated_by: "related-artists-research"/);
assert.match(financeSource, /A newer product edit arrived while related artists were refreshing/);

const financeQueueSource = await readFile(new URL("../api/_lib/adminFinanceSyncJobs.js", import.meta.url), "utf8");
assert.match(financeQueueSource, /product_revision/);
assert.match(financeQueueSource, /A newer product revision replaced this sync request/);

const productSaveSource = await readFile(new URL("../api/admin/store.js", import.meta.url), "utf8");
assert.match(productSaveSource, /enqueueAdminFinanceSyncJob/);
assert.match(productSaveSource, /financeSync/);

const completionSource = adminStoreSource.slice(
  adminStoreSource.indexOf("async completeDraftProducts"),
  adminStoreSource.indexOf("async saveHomeSlider", adminStoreSource.indexOf("async completeDraftProducts"))
);
assert.match(completionSource, /publishAfterResearch:\s*false/, "Research must save evidence without silently publishing a record.");

const mainSource = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
const publishControlSource = mainSource.slice(
  mainSource.indexOf('root.querySelectorAll("[data-admin-product-status]")'),
  mainSource.indexOf('root.querySelectorAll("[data-admin-complete-product]")')
);
assert.doesNotMatch(publishControlSource, /completeProduct\(id\)/, "Publish must not re-run internet research over a manual product edit.");
assert.match(publishControlSource, /publishProduct\(id, requestedStatus\)/, "Publish must remain the explicit deployment action.");
assert.match(mainSource, /data-admin-vinyl-backfill/);

const researchControlSource = mainSource.slice(mainSource.indexOf('root.querySelectorAll("[data-admin-complete-product]")'));
assert.match(researchControlSource, /wasPublished/, "Published records must be able to refresh research without invoking Publish.");
assert.match(researchControlSource, /then Deploy when you are ready to update the public listing/, "A research refresh must explain that public deployment remains explicit.");

const migration = await readFile(new URL("../supabase/migrations/20260830045706_admin_product_revisions_and_research_leases.sql", import.meta.url), "utf8");
assert.match(migration, /edit_revision bigint/);
assert.match(migration, /save_admin_home_slider/);
assert.match(migration, /sync_finance_catalog_operational/);

const financeQueueMigration = await readFile(new URL("../supabase/migrations/20260830105625_admin_finance_sync_jobs.sql", import.meta.url), "utf8");
assert.match(financeQueueMigration, /admin_finance_sync_jobs/);
assert.match(financeQueueMigration, /unique \(product_id, product_revision\)/);

console.log("Admin editor concurrency, deployment, and lease contracts verified.");
