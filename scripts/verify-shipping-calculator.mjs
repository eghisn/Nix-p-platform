import assert from "node:assert/strict";
import { calculatePackages, priceShippingOptions } from "../api/_lib/shippingCalculator.js";
import { shippingSnapshotCoverage, tariffCacheFallback } from "../api/_lib/nixpShippingEngine.js";
import { referenceShippingProfile } from "../src/data/shippingProfiles.js";

const product = (id, format, title = format, extra = {}) => ({ id, sku: id.toUpperCase(), category: format === "Vinyl" || format === "CD" || format === "Cassette" ? "Records" : "Apparel", format, title, ...extra });

const vinyl = calculatePackages([{ product: product("v1", "Vinyl"), quantity: 4 }]);
assert.equal(vinyl.packages.length, 2);
assert.deepEqual(vinyl.packages.map((pkg) => [pkg.lengthCm, pkg.widthCm, pkg.heightCm]), [[34, 34, 8], [34, 34, 4]]);
assert.equal(vinyl.totalChargeableWeightKg, 3);

const mixedMedia = calculatePackages([
  { product: product("cd", "CD"), quantity: 3 },
  { product: product("tape", "Cassette"), quantity: 4 }
]);
assert.equal(mixedMedia.packages.length, 1);
assert.equal(mixedMedia.packages[0].packingPoints, 24);
assert.equal(mixedMedia.packages[0].chargeableWeightKg, 1);

const apparel = calculatePackages([
  { product: product("tee", "Apparel", "T-Shirt"), quantity: 1 },
  { product: product("hood", "Apparel", "Hoodie"), quantity: 2 }
]);
assert.equal(apparel.packages.length, 2);
assert.deepEqual(apparel.packages.map((pkg) => pkg.packingPoints), [5, 4]);

const caps = calculatePackages([{ product: product("cap", "Apparel", "Cap"), quantity: 4 }]);
assert.equal(caps.packages.length, 2);
assert.deepEqual(caps.packages.map((pkg) => pkg.chargeableWeightKg), [4, 2]);
assert.deepEqual(caps.packages.map((pkg) => [pkg.lengthCm, pkg.widthCm, pkg.heightCm]), [[20, 20, 24], [20, 20, 8]]);

const rings = calculatePackages([{ product: product("ring", "Object", "Silver Ring", { category: "Objects" }), quantity: 17 }]);
assert.deepEqual(rings.packages.map((pkg) => pkg.chargeableWeightKg), [2, 1]);
assert.deepEqual(rings.packages.map((pkg) => [pkg.lengthCm, pkg.widthCm, pkg.heightCm]), [[20, 32, 14], [20, 16, 7]]);

const manual = calculatePackages([{ product: product("obj", "Object", "Object", { category: "Objects", shipping: { manualShippingOverride: true, weightGrams: 1200, lengthCm: 20, widthCm: 20, heightCm: 20 } }), quantity: 2 }]);
assert.equal(manual.packages.length, 2);
assert.equal(manual.packages[0].manualShippingOverride, true);

const poster = product("poster", "Poster", "Budun Poster", { category: "Objects", shipping: { packagingGroup: "POSTER_TUBE", packageType: "poster-shipping-tube", weightGrams: 400, lengthCm: 35, widthCm: 8, heightCm: 8 } });
const posters = calculatePackages([{ product: poster, quantity: 2 }, { product: product("cd2", "CD"), quantity: 1 }]);
assert.equal(posters.packages.length, 3);
assert.equal(posters.packages.filter((pkg) => pkg.packagingGroup === "POSTER_TUBE").length, 2);
assert.equal(calculatePackages([{ product: { ...poster, shipping: { packagingGroup: "POSTER_TUBE" } }, quantity: 1 }]).packages[0].lengthCm, 50);
const manualVinyl = calculatePackages([{ product: product("mv", "Vinyl", "Vinyl", { shipping: { packagingGroup: "VINYL", manualShippingOverride: true, weightGrams: 1200, lengthCm: 20, widthCm: 20, heightCm: 20 } }), quantity: 1 }]);
assert.equal(manualVinyl.packages[0].actualPackedWeightKg, 1.2);
const financePoster = { id: "finance-poster", sku: "POSTER-1", format: "Poster", title: "A3 Poster", shipping: referenceShippingProfile({ format: "Poster" }) };
const posterParcel = calculatePackages([{ product: financePoster, quantity: 1 }]);
assert.deepEqual([posterParcel.packages[0].lengthCm, posterParcel.packages[0].widthCm, posterParcel.packages[0].heightCm, posterParcel.packages[0].actualPackedWeightKg, posterParcel.packages[0].chargeableWeightKg], [50, 5, 5, 0.5, 1]);
assert.equal(priceShippingOptions(posterParcel, [{ id: "jne-1", courier: "JNE", service: "REG", chargeable_weight_kg: 1, rate: 20000 }])[0].shippingTotal, 20000);
const legacyPoster = { id: "legacy-poster", sku: "NXP-2026-PUB-001", format: "Poster", title: "Dunlhouette", raw: { shipping: {} } };
const legacyParcel = calculatePackages([{ product: legacyPoster, quantity: 1 }]).packages[0];
assert.deepEqual([legacyParcel.packagingGroup, legacyParcel.lengthCm, legacyParcel.widthCm, legacyParcel.heightCm, legacyParcel.actualPackedWeightKg, legacyParcel.chargeableWeightKg], ["POSTER_TUBE", 50, 5, 5, 0.5, 1]);
assert.throws(() => calculatePackages([{ product: { ...legacyPoster, raw: { shipping: { manualShippingOverride: true } } }, quantity: 1 }]), /SHIPPING_OVERRIDE_INCOMPLETE/);

const options = priceShippingOptions(vinyl, [
  { id: "one", origin: "Jakarta", courier: "JNE", service: "REG", chargeable_weight_kg: 1, rate: 20000, effective_date: "2026-01-01", active: true },
  { id: "two", origin: "Jakarta", courier: "JNE", service: "REG", chargeable_weight_kg: 2, rate: 35000, effective_date: "2026-01-01", active: true }
], { origin: "Jakarta" });
assert.equal(options.length, 1);
assert.equal(options[0].shippingTotal, 55000);

const fetchedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
const staleCache = [{
  id: "CGK-BDO-1-REG",
  status: "available",
  service_code: "REG",
  service_name: "REG",
  shipment_type: "Document/Paket",
  chargeable_weight_kg: 1,
  rate: 12000,
  estimated_days_min: 1,
  estimated_days_max: 2,
  fetched_at: fetchedAt,
  valid_until: fetchedAt,
  source: "JNE_OFFICIAL"
}];
const exactFallback = tariffCacheFallback(staleCache, 1, 2160);
assert.equal(exactFallback.cacheStatus, "stale");
assert.equal(exactFallback.services[0].rate, 12000);
const derivedFallback = tariffCacheFallback(staleCache, 2, 2160);
assert.equal(derivedFallback.cacheStatus, "miss");
assert.equal(derivedFallback.services.length, 0);

const snapshotCoverage = shippingSnapshotCoverage([
  { destination_code: "TGR10000", local_region_code: "36.03" },
  { destination_code: "TGR10000", local_region_code: "36.71" },
  { destination_code: "TGR10000", local_region_code: "36.74" },
  { destination_code: "BDO10000", local_region_code: "32.73" }
]);
assert.deepEqual(snapshotCoverage, { destinationCount: 4, destinationCodeCount: 2 });

console.log("Shipping calculator contract verified.");
