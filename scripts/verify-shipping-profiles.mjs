import assert from "node:assert/strict";
import { effectivePosterShippingProfile, hasCompleteShippingProfile, referenceShippingProfile } from "../src/data/shippingProfiles.js";

const vinyl = referenceShippingProfile({ format: "Vinyl", edition: "LP" });
assert.equal(vinyl.packagingGroup, "VINYL");
assert.equal(vinyl.weightGrams, 550);
assert.equal(hasCompleteShippingProfile(vinyl), true);

const heavyVinyl = referenceShippingProfile({ format: "Vinyl", edition: "180g 2 x LP" });
assert.equal(heavyVinyl.vinylWeightClass, "heavy");
assert.equal(heavyVinyl.weightGrams, 750);

const cassette = referenceShippingProfile({ format: "Cassette" });
assert.equal(cassette.packagingGroup, "SMALL_MEDIA");
assert.equal(cassette.shippingClass, "small-media-cassette-bubble");

const manual = { manualShippingOverride: true, weightGrams: 999 };
assert.equal(referenceShippingProfile({ format: "CD" }, manual), manual);

const tshirt = referenceShippingProfile({ category: "Apparel", apparelType: "T-shirt", title: "New Tee" });
assert.equal(tshirt.packagingGroup, "SOFT_APPAREL");
assert.equal(tshirt.packageType, "zip-lock-polybag-shipping-wrap");
assert.equal(tshirt.weightGrams, 280);

const hoodie = referenceShippingProfile({ category: "Apparel", apparelType: "Hoodie" });
assert.equal(hoodie.packagingGroup, "SOFT_APPAREL");
assert.equal(hoodie.weightGrams, 900);

const cap = referenceShippingProfile({ category: "Apparel", apparelType: "Cap" });
assert.equal(cap.packagingGroup, "CAP_HARDBOX");
assert.deepEqual([cap.lengthCm, cap.widthCm, cap.heightCm], [20, 20, 8]);

const ring = referenceShippingProfile({ category: "Objects", title: "Silver Ring" });
const poster = referenceShippingProfile({ category: "Objects", title: "Budun Poster A3" });
assert.equal(poster.packagingGroup, "POSTER_TUBE");
assert.equal(poster.packageType, "poster-shipping-tube");
assert.equal(poster.status, "format_reference");
assert.deepEqual([poster.weightGrams, poster.lengthCm, poster.widthCm, poster.heightCm], [500, 50, 5, 5]);
assert.equal(referenceShippingProfile({ format: "Vinyl", title: "Poster" }).packagingGroup, "VINYL");
const measuredPoster = { ...poster, weightGrams: 680, lengthCm: 52, status: "measured", source: "Scale and ruler" };
assert.equal(referenceShippingProfile({ format: "Poster" }, measuredPoster), measuredPoster);
assert.deepEqual([effectivePosterShippingProfile({ format: "Poster" }, {}).weightGrams, effectivePosterShippingProfile({ format: "Poster" }, {}).lengthCm], [500, 50]);
assert.equal(effectivePosterShippingProfile({ format: "Poster" }, measuredPoster), measuredPoster);
assert.deepEqual(effectivePosterShippingProfile({ format: "Vinyl" }, {}), {});
assert.equal(hasCompleteShippingProfile(poster), true);
assert.equal(ring.packagingGroup, "RING_HARDBOX");
assert.deepEqual([ring.lengthCm, ring.widthCm, ring.heightCm], [10, 8, 7]);

const preserved = referenceShippingProfile(
  { category: "Apparel", apparelType: "T-shirt" },
  { weightGrams: 333, lengthCm: 37, widthCm: 29, heightCm: 4, status: "needs_measurement" }
);
assert.equal(preserved.weightGrams, 333);
assert.equal(preserved.packagingGroup, "SOFT_APPAREL");

const unknownApparel = referenceShippingProfile({ category: "Apparel", apparelType: "Jacket" });
assert.equal(unknownApparel.status, "needs_measurement");
assert.equal(unknownApparel.packagingGroup, undefined);

process.stdout.write("Shipping profile contract passed.\n");
