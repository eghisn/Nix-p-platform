import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fromProductRow } from "../api/_lib/supabase.js";
import {
  canCreateFinanceCatalogDraft,
  catalogPriceForFinanceStock,
  draftProductFromFinanceStock,
  financePriceMayUpdateCatalog,
  financeItemForProduct,
  financeSellingPriceForAdminProduct,
  hasFinanceCatalogIdentityDrift,
  mergeFinanceStockIdentity,
  productRowFromFinanceStock
} from "../api/_lib/financeState.js";

const incompleteStock = {
  id: "stock-wampire",
  sku: "NXP-2026-VNL-0069",
  item: "Vinyl",
  itemCondition: "New-Sealed",
  artist: "Wampire",
  title: "",
  edition: "",
  barcode: "",
  catalogNumber: "",
  vinylSize: "",
  qty: 1,
  sellingPrice: 0,
  listingMode: "Standard Sale"
};

const placeholderProduct = draftProductFromFinanceStock(incompleteStock, 1);
assert.equal(placeholderProduct.title, "Untitled inventory item");
assert.equal(canCreateFinanceCatalogDraft(incompleteStock), false);

const completedStock = {
  ...incompleteStock,
  artist: "Wampire",
  title: "Bazaar",
  edition: "Vinyl, LP, Album, 180 gram",
  barcode: "644110028518",
  catalogNumber: "PRC-285",
  vinylSize: "12",
  sellingPrice: 340625
};

assert.equal(canCreateFinanceCatalogDraft(completedStock), true);
const versionedPlaceholder = { ...placeholderProduct, edit_revision: 17 };
const financeProduct = productRowFromFinanceStock(versionedPlaceholder, completedStock, 1);
const repaired = mergeFinanceStockIdentity(versionedPlaceholder, financeProduct);

assert.equal(repaired.title, "Bazaar");
assert.equal(repaired.artist, "Wampire");
assert.equal(repaired.price, 340625);
assert.equal(repaired.raw.edition, "Vinyl, LP, Album, 180 gram");
assert.equal(repaired.raw.barcode, "644110028518");
assert.equal(repaired.raw.catalogNumber, "PRC-285");
assert.equal(repaired.raw.vinylSize, "12");
assert.deepEqual(repaired.details, []);
assert.equal(financeProduct.edit_revision, 17);
assert.equal(financeProduct.publish_status, "Draft", "Finance completion must not publish a catalog draft.");
assert.equal(financeProduct.visibility, "Private", "Finance completion must not expose a catalog draft.");
assert.equal(hasFinanceCatalogIdentityDrift(versionedPlaceholder, repaired), true);
assert.equal(hasFinanceCatalogIdentityDrift(repaired, mergeFinanceStockIdentity(repaired, productRowFromFinanceStock(repaired, completedStock, 1))), false);

assert.equal(
  financeSellingPriceForAdminProduct({ price: 720000 }, { sellingPrice: 717525 }),
  720000,
  "A newly saved Admin price must replace an older Finance price."
);
assert.equal(
  financeSellingPriceForAdminProduct({ price: "" }, { sellingPrice: 717525 }),
  717525,
  "An absent Admin price must not erase a valid Finance price."
);
const adminPricedProduct = {
  ...versionedPlaceholder,
  price: 720000,
  raw: { catalogPriceSync: 720000 }
};
const unchangedFinancePrice = { ...completedStock, sellingPrice: 720000, catalogPriceSync: 720000 };
assert.equal(
  financePriceMayUpdateCatalog(adminPricedProduct, unchangedFinancePrice),
  false,
  "A scheduled Finance sync must not overwrite an already-synchronized Admin price."
);
assert.equal(
  catalogPriceForFinanceStock(adminPricedProduct, unchangedFinancePrice),
  720000
);
const changedFinancePrice = { ...unchangedFinancePrice, sellingPrice: 730000 };
assert.equal(
  financePriceMayUpdateCatalog(adminPricedProduct, changedFinancePrice),
  true,
  "A later Finance price edit must still be allowed to update the catalog."
);
assert.equal(catalogPriceForFinanceStock(adminPricedProduct, changedFinancePrice), 730000);
assert.equal(
  catalogPriceForFinanceStock({ ...versionedPlaceholder, price: 0 }, completedStock),
  340625,
  "A Finance-created draft needs its first valid selling price."
);
assert.equal(
  catalogPriceForFinanceStock({ ...versionedPlaceholder, price: 720000 }, { ...completedStock, sellingPrice: 466250 }),
  720000,
  "An unmarked legacy Finance value must not erase a priced Admin catalog row."
);
const barcodeProtected = productRowFromFinanceStock(
  { ...versionedPlaceholder, raw: { barcode: "5054429148466" } },
  { ...completedStock, barcode: "" },
  1
);
assert.equal(
  barcodeProtected.raw.barcode,
  "5054429148466",
  "A blank Finance barcode must not erase a completed catalog barcode."
);

const legacyPublished = productRowFromFinanceStock(
  {
    ...versionedPlaceholder,
    publish_status: "Published",
    visibility: "Public"
  },
  completedStock,
  1
);
assert.equal(legacyPublished.publish_status, "Published", "A previously live legacy item must remain live during Finance sync.");
assert.equal(legacyPublished.visibility, "Public", "A previously live legacy item must remain public during Finance sync.");

const manuallyPublished = productRowFromFinanceStock(
  {
    ...versionedPlaceholder,
    raw: { adminPublishOverride: "Published" }
  },
  completedStock,
  1
);
assert.equal(manuallyPublished.publish_status, "Published");
assert.equal(manuallyPublished.visibility, "Public");

const manuallyDrafted = productRowFromFinanceStock(
  {
    ...versionedPlaceholder,
    raw: { adminPublishOverride: "Draft" }
  },
  completedStock,
  1
);
assert.equal(manuallyDrafted.publish_status, "Draft");
assert.equal(manuallyDrafted.visibility, "Private");

const posterStock = {
  id: "stock-poster",
  sku: "NXP-2026-OBJ-0001",
  item: "Poster",
  itemCondition: "New-Sealed",
  artist: "NIXP",
  title: "Launch Poster",
  dimensions: "A2 / 42 x 59.4 cm",
  printDetails: "Screen print, signed edition of 50",
  qty: 1,
  sellingPrice: 250000,
  listingMode: "Standard Sale"
};
const posterDraft = draftProductFromFinanceStock(posterStock, 1);
assert.equal(posterDraft.category, "Publishing");
assert.equal(posterDraft.format, "Poster");
assert.equal(posterDraft.display_format, "Poster");
assert.equal(posterDraft.raw.financeItemType, "Poster");
assert.equal(posterDraft.details.some((detail) => detail.startsWith("Created from finance inventory")), false);
assert.equal(draftProductFromFinanceStock({ ...posterStock, artist: "Nix Powell" }, 1).label, "Nix Powell");
assert.equal(posterDraft.raw.financeMetadata.dimensions, "A2 / 42 x 59.4 cm");
assert.match(posterDraft.details.join(" "), /Dimensions: A2/);
assert.equal(posterDraft.raw.shipping.packagingGroup, "POSTER_TUBE");
assert.deepEqual([posterDraft.raw.shipping.weightGrams, posterDraft.raw.shipping.lengthCm, posterDraft.raw.shipping.widthCm, posterDraft.raw.shipping.heightCm], [500, 50, 5, 5]);
assert.equal(productRowFromFinanceStock(posterDraft, posterStock, 1).raw.shipping.packagingGroup, "POSTER_TUBE");

const bookStock = {
  id: "stock-book",
  sku: "NXP-2026-PUB-0001",
  item: "Book",
  itemCondition: "New-Sealed",
  artist: "",
  title: "NIXP Reader",
  publisher: "NIXP Publishing",
  isbn: "978-1-23456-789-0",
  pages: "128",
  binding: "Perfect bound",
  language: "English",
  qty: 1,
  sellingPrice: 180000,
  listingMode: "Standard Sale"
};
assert.equal(canCreateFinanceCatalogDraft(bookStock), true);
const bookDraft = draftProductFromFinanceStock(bookStock, 1);
assert.equal(bookDraft.category, "Publishing");
assert.equal(bookDraft.format, "Book");
assert.equal(bookDraft.raw.financeMetadata.publisher, "NIXP Publishing");
assert.match(bookDraft.details.join(" "), /ISBN \/ ISSN/);

const objectStock = {
  id: "stock-object", sku: "NXP-2026-OBJ-9999", item: "Object", itemCondition: "New-Sealed",
  artist: "NIXP", title: "Sample stool", qty: 1, sellingPrice: 100000,
  objectType: "Furniture", objectMaterial: "Steel", objectFinish: "Red",
  objectDimensions: "50 x 45 x 80 cm", objectWeight: "12 kg", objectAvailability: "Made to order",
  objectLeadTime: "3-4 weeks", objectLoadCapacity: "", objectCare: "Dry cloth"
};
const objectDraft = draftProductFromFinanceStock(objectStock, 1);
assert.equal(objectDraft.category, "Objects");
assert.equal(objectDraft.publish_status, "Draft");
assert.equal(objectDraft.raw.financeMetadata.objectAvailability, "Made to order");
assert.equal(objectDraft.raw.financeMetadata.objectLeadTime, "3-4 weeks");
assert.equal(objectDraft.raw.financeMetadata.objectDimensions, "50 x 45 x 80 cm");
assert.notEqual(objectDraft.raw.shipping?.weightGrams, 12000);
const objectSynced = productRowFromFinanceStock(objectDraft, { ...objectStock, objectLeadTime: "4 weeks" }, 1);
assert.equal(objectSynced.raw.financeMetadata.objectLeadTime, "4 weeks");
assert.equal(objectSynced.raw.financeMetadata.objectMaterial, "Steel");
assert.equal(objectSynced.publish_status, "Draft");
assert.equal(fromProductRow(objectSynced, { privateScope: true }).financeMetadata.objectLeadTime, "4 weeks");
for (const objectType of ["Keychain", "Toy"]) {
  const draft = draftProductFromFinanceStock({ ...objectStock, objectType }, 1);
  assert.equal(draft.raw.financeMetadata.objectType, objectType);
}

const apparelStock = {
  id: "stock-apparel",
  sku: "NXP-2026-APP-0001",
  item: "T-shirt",
  itemCondition: "New With Tags",
  artist: "NIXP",
  title: "Logo T-shirt",
  qty: 3,
  sizes: [
    { label: "S", quantity: 1 },
    { label: "M", quantity: 2 }
  ],
  sellingPrice: 250000,
  listingMode: "Standard Sale"
};
const apparelDraft = draftProductFromFinanceStock(apparelStock, 3);
assert.equal(apparelDraft.category, "Apparel");
assert.equal(apparelDraft.format, "T-shirt");
assert.equal(apparelDraft.apparel_type, "Tops");
assert.deepEqual(apparelDraft.sizes, [
  { label: "S", quantity: 1, soldOut: false },
  { label: "M", quantity: 2, soldOut: false }
]);
const syncedApparel = productRowFromFinanceStock(apparelDraft, apparelStock, 3);
assert.equal(syncedApparel.apparel_type, "Tops");
assert.deepEqual(syncedApparel.sizes, apparelDraft.sizes);
const legacySubtype = productRowFromFinanceStock(
  { ...apparelDraft, apparel_type: "T-shirt", raw: { ...apparelDraft.raw, apparelType: "T-shirt" } },
  apparelStock,
  3
);
assert.equal(legacySubtype.apparel_type, "Tops");
assert.equal(mergeFinanceStockIdentity(apparelDraft, legacySubtype).raw.apparelType, "Tops");
const descriptiveStock = { ...apparelStock, item: "Flesh Knitsweater", title: "Flesh Knitsweater" };
const classifiedTop = {
  ...syncedApparel,
  apparel_type: "Tops",
  raw: { ...syncedApparel.raw, apparelType: "Tops", financeItemType: descriptiveStock.item }
};
const preservedTop = productRowFromFinanceStock(classifiedTop, descriptiveStock, 3);
assert.equal(preservedTop.apparel_type, "Tops", "A descriptive Finance item must not erase an explicit Apparel classification.");
assert.equal(preservedTop.raw.apparelType, "Tops");
assert.equal(financeItemForProduct({ category: "Apparel", apparelType: "Tops", raw: { financeItemType: descriptiveStock.item } }, descriptiveStock), descriptiveStock.item);
assert.equal(financeItemForProduct({ category: "Apparel", apparelType: "Longsleeve", raw: { financeItemType: descriptiveStock.item } }, descriptiveStock), "Longsleeve");
assert.equal(productRowFromFinanceStock(classifiedTop, { ...descriptiveStock, item: "Cap" }, 3).apparel_type, "Accessories");
assert.equal(productRowFromFinanceStock(classifiedTop, { ...descriptiveStock, item: "Vinyl" }, 3).apparel_type, "");
const changedApparel = productRowFromFinanceStock(syncedApparel, {
  ...apparelStock,
  qty: 4,
  sizes: [...apparelStock.sizes, { label: "L", quantity: 1 }]
}, 4);
assert.equal(hasFinanceCatalogIdentityDrift(syncedApparel, changedApparel), true, "A per-size stock edit must synchronize to the catalog.");

const recordToHoodie = productRowFromFinanceStock(
  { ...versionedPlaceholder, category: "Records", format: "Vinyl", apparel_type: "" },
  { ...apparelStock, item: "Hoodie" },
  3
);
assert.equal(recordToHoodie.category, "Apparel");
assert.equal(recordToHoodie.format, "Hoodie");
assert.equal(recordToHoodie.apparel_type, "Tops");
assert.equal(recordToHoodie.raw.apparelType, "Tops");
assert.equal(recordToHoodie.raw.financeItemType, "Hoodie");
const mergedHoodie = mergeFinanceStockIdentity(versionedPlaceholder, recordToHoodie);
assert.equal(mergedHoodie.apparel_type, "Tops");
assert.equal(mergedHoodie.raw.apparelType, "Tops");
assert.equal(hasFinanceCatalogIdentityDrift(versionedPlaceholder, mergedHoodie), true);

const hoodieToCap = productRowFromFinanceStock(mergedHoodie, {
  ...apparelStock,
  item: "Cap",
  qty: 1,
  sizes: [{ label: "One Size", quantity: 1 }]
}, 1);
assert.equal(hoodieToCap.format, "Cap");
assert.equal(hoodieToCap.apparel_type, "Accessories");
assert.equal(hoodieToCap.raw.apparelType, "Accessories");

const capToRecord = productRowFromFinanceStock(hoodieToCap, completedStock, 1);
assert.equal(capToRecord.category, "Records");
assert.equal(capToRecord.apparel_type, "");
assert.equal(capToRecord.raw.apparelType, "");
assert.deepEqual(capToRecord.sizes, []);

const financeUi = await readFile(new URL("../apps/finance/index.html", import.meta.url), "utf8");
assert.match(financeUi, /field\("Title", "title", "text", "", true, "Artwork \/ item title"\)/);
assert.match(financeUi, /one SKU keeps one catalog identity/);
assert.match(financeUi, /Vinyl Size/, "Finance must collect a structured vinyl size.");
assert.match(financeUi, /"Poster", "Book", "Zine", "Magazine"/);
assert.match(financeUi, /data-finance-publication-fields/);
assert.match(financeUi, /Available size quantities/);
assert.match(financeUi, /Apparel size quantities must equal Qty before saving/);

const financeSyncSource = await readFile(new URL("../api/_lib/financeState.js", import.meta.url), "utf8");
assert.match(financeSyncSource, /edit_revision: revision \+ 1/);
assert.match(financeSyncSource, /editorial_updated_by: "finance-stock"/);
assert.match(financeSyncSource, /financeVinylSize/);
assert.match(financeSyncSource, /catalogCategoryForFinanceItem/);
assert.match(financeSyncSource, /financeItemType/);
assert.match(financeSyncSource, /financeApparelSizesForStock/);
assert.match(financeSyncSource, /vinylSize: normalizeVinylSize\(product\.vinylSize\)/, "Admin edits must mirror vinyl size to Finance.");

const adminStoreSource = await readFile(new URL("../api/admin/store.js", import.meta.url), "utf8");
assert.match(adminStoreSource, /syncAdminCatalogInventory\(refreshedTargets\)/, "The legacy backfill must also repair Finance rows that already existed.");

console.log("Finance catalog identity synchronization contract passed.");
