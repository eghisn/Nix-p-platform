import { readFile } from "node:fs/promises";
import { isPriceRequest, priceRequestActions } from "../../src/data/priceRequest.js";
import { imageCreditMarkup } from "../../src/components/imageCredit.js";
import { requiresApparelSize, sizePickerMarkup } from "../../src/components/sizePicker.js";
import { homeAppMarkup } from "../../src/components/homePage.js";
import { join } from "node:path";
import { artistDirectoryMarkup, productGrid, shell } from "../../src/components/layout.js";
import { artistCreditNames, productArtistCreditNames, artistIdentityKey, canonicalLabelName } from "../../src/data/catalogIdentity.js";
import { publicCategoryPath, publicProductPath } from "../../src/data/publicUrls.js";
import { isPosterProduct, productDisplayHeading } from "../../src/data/productDisplay.js";
import { labelEntries, labelSlug, productMatchesLabel } from "../../src/data/labelCatalog.js";
import { labelLogoAvailable } from "../../src/data/labelLogoManifest.js";
import { labelProductsPageMarkup, labelsPageMarkup } from "../../src/components/labelsPage.js";
import { needsRecordConditionDetails, recordConditionDisplayValue, recordMetadataValue, recordNotes } from "../../src/data/recordMetadata.js";
import { loadStore, verifiedPrices } from "./supabase.js";
import { recordDisplayFormat } from "../../src/data/vinylSize.js";

const ORIGIN = "https://www.nix-p.com";
const RELEASE_REVISION = String(process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || "local")
  .toLowerCase()
  .replace(/[^a-z0-9]/g, "")
  .slice(0, 16) || "local";
const BUNDLE_URL = `/assets/app-${RELEASE_REVISION}.js`;
const PUBLIC_SNAPSHOT_URL = `/public/data/releases/${RELEASE_REVISION}.json`;

export async function renderHomePage(req, res) {
  const protocol = String(req.headers?.["x-forwarded-proto"] || "https").split(",")[0];
  const host = String(req.headers?.host || "www.nix-p.com").split(",")[0];
  const store = await loadStore({ publicSnapshotUrl: `${protocol}://${host}${PUBLIC_SNAPSHOT_URL}` });
  const products = store.products || [];
  let commerceVerified = false;
  try {
    const verified = await verifiedPrices(products.map((product) => product.id));
    const liveById = new Map(verified.map((row) => [String(row.id), row]));
    store.products = products.map((product) => {
      const live = liveById.get(String(product.id));
      if (!live) return product;
      return {
        ...product,
        ...(live.price === null || live.price === undefined ? {} : { price: live.price }),
        ...(live.qty === null || live.qty === undefined ? {} : { qty: live.qty }),
        ...(live.sizes === null || live.sizes === undefined ? {} : { sizes: live.sizes })
      };
    });
    commerceVerified = verified.length === products.length;
  } catch {
    // Keep the homepage available from its released snapshot during a temporary
    // Supabase outage; the browser will retry live commerce after hydration.
  }

  const catalogProducts = store.products.filter((product) =>
    product.image &&
    !(product.category === "Records" && product.image.includes("nixp-product-example"))
  );
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Store",
        "@id": `${ORIGIN}/#store`,
        name: "NIXP",
        url: `${ORIGIN}/`,
        image: `${ORIGIN}/public/assets/nixp-logo.png`,
        description: "A shifting selection of records, objects, publishing and apparel."
      },
      {
        "@type": "ItemList",
        name: "NIXP catalog",
        numberOfItems: catalogProducts.length,
        itemListElement: catalogProducts.map((product, index) => ({
          "@type": "ListItem",
          position: index + 1,
          url: `${ORIGIN}${publicProductPath(product)}`,
          name: `${product.artist} - ${product.title}`
        }))
      }
    ]
  };
  const document = await pageDocument({
    title: "NIXP",
    description: "A shifting selection of records, objects, publishing and apparel.",
    canonicalUrl: `${ORIGIN}/`,
    image: `${ORIGIN}/public/assets/nixp-logo.png`,
    appMarkup: homeAppMarkup(catalogProducts),
    structuredData,
    commerceVerified
  });
  sendNoStoreHtml(res, document);
}

export async function renderCatalogPage(req, res, url) {
  try {
    const requestedPath = normalizePath(url.searchParams.get("catalogPath"));
    const protocol = String(req.headers?.["x-forwarded-proto"] || "https").split(",")[0];
    const host = String(req.headers?.host || "www.nix-p.com").split(",")[0];
    const store = await loadStore({ publicSnapshotUrl: `${protocol}://${host}${PUBLIC_SNAPSHOT_URL}` });
    if (requestedPath === "/artists") {
      return renderArtistsIndexPage(res, store);
    }
    if (requestedPath.startsWith("/artists/")) {
      return renderArtistPage(res, store, requestedPath);
    }
    if (requestedPath === "/labels") {
      return renderLabelsIndexPage(res, store);
    }
    if (requestedPath.startsWith("/labels/")) {
      return renderLabelPage(res, store, requestedPath);
    }
    const product = (store.products || []).find((item) => publicProductPath(item) === requestedPath);
    if (!product) return notFound(res);

    let renderedProduct = product;
    let commerceVerified = false;
    try {
      const verified = await verifiedPrices([product.id]);
      const live = verified.find((row) => String(row.id) === String(product.id));
      if (live) {
        renderedProduct = {
          ...product,
          ...(live.price === null || live.price === undefined ? {} : { price: live.price }),
          ...(live.qty === null || live.qty === undefined ? {} : { qty: live.qty }),
          ...(live.sizes === null || live.sizes === undefined ? {} : { sizes: live.sizes })
        };
        store.products = store.products.map((item) => item.id === product.id ? renderedProduct : item);
        commerceVerified = true;
      }
    } catch {
      // Keep the released page available; the client will retry commerce data after hydration.
    }

    res.statusCode = 200;
    res.setHeader("content-type", "text/html; charset=utf-8");
    sendPublicSnapshotHeaders(res);
    res.end(await productDocument(renderedProduct, requestedPath, store, commerceVerified));
  } catch {
    notFound(res);
  }
}

async function renderArtistsIndexPage(res, store) {
  const records = (store.products || []).filter((product) => product.category === "Records");
  const artists = [...new Map(records.flatMap((product) => productArtistCreditNames(product).map((artist) => [slugify(artist), artist]))).values()].sort((left, right) => left.localeCompare(right));
  const document = await pageDocument({
    title: "Artists | NIXP",
    description: "Artists with releases available from NIXP.",
    canonicalUrl: `${ORIGIN}/artists`,
    image: `${ORIGIN}/public/nixp-logo.png`,
    appMarkup: shell(artistDirectoryMarkup(artists), "/artists", 0)
  });
  res.statusCode = 200;
  res.setHeader("content-type", "text/html; charset=utf-8");
  sendPublicSnapshotHeaders(res);
  res.end(document);
}

async function renderArtistPage(res, store, requestedPath) {
  const slug = requestedPath.slice("/artists/".length);
  const records = (store.products || []).filter((product) => product.category === "Records");
  const artistName = records.flatMap((product) => productArtistCreditNames(product)).find((artist) => slugify(artist) === slug);
  if (!artistName) return notFound(res);
  const products = (store.products || []).filter((product) =>
    ["Records", "Apparel"].includes(product.category) &&
    productArtistCreditNames(product).some((artist) => slugify(artist) === slug)
  );
  const availableArtistNames = new Map(records.flatMap((product) => productArtistCreditNames(product).map((artist) => [slugify(artist), artist])));
  const document = await pageDocument({
    title: `${artistName} | NIXP`,
    description: `${artistName} releases available from NIXP.`,
    canonicalUrl: `${ORIGIN}${requestedPath}`,
    image: absoluteUrl(products[0]?.image),
    appMarkup: shell(`<section class="section shop-section artist-products"><div class="toolbar artist-toolbar"><a class="back-link" href="/artists" data-link>Artists</a><span>${escapeHtml(artistName)}</span></div>${productGrid(products, { availableArtistNames })}</section>`, requestedPath, 0)
  });
  res.statusCode = 200;
  res.setHeader("content-type", "text/html; charset=utf-8");
  sendPublicSnapshotHeaders(res);
  res.end(document);
}

async function renderLabelsIndexPage(res, store) {
  const labels = labelEntries(store.products || []).filter((label) => labelLogoAvailable(label.slug));
  const document = await pageDocument({
    title: "Labels | NIXP",
    description: "Record labels represented in the NIXP catalogue.",
    canonicalUrl: `${ORIGIN}/labels`,
    image: `${ORIGIN}/public/nixp-logo.png`,
    appMarkup: shell(labelsPageMarkup(labels), "/labels", 0)
  });
  sendNoStoreHtml(res, document);
}

async function renderLabelPage(res, store, requestedPath) {
  const slug = requestedPath.slice("/labels/".length);
  const labels = labelEntries(store.products || []).filter((label) => labelLogoAvailable(label.slug));
  const label = labels.find((entry) => entry.slug === slug);
  if (!label) return notFound(res);
  const products = (store.products || []).filter((product) => productMatchesLabel(product, label.slug));
  const records = (store.products || []).filter((product) => product.category === "Records");
  const availableArtistNames = new Map(
    records.flatMap((product) => productArtistCreditNames(product).map((artist) => [artistIdentityKey(artist), artist]))
  );
  const document = await pageDocument({
    title: `${label.name} | Labels | NIXP`,
    description: `${label.name} releases available from NIXP.`,
    canonicalUrl: `${ORIGIN}${requestedPath}`,
    image: `${ORIGIN}/public/nixp-logo.png`,
    appMarkup: shell(labelProductsPageMarkup(label, products, { availableArtistNames }), requestedPath, 0)
  });
  sendNoStoreHtml(res, document);
}

function sendNoStoreHtml(res, document) {
  res.statusCode = 200;
  res.setHeader("content-type", "text/html; charset=utf-8");
  sendPublicSnapshotHeaders(res);
  res.end(document);
}

function sendPublicSnapshotHeaders(res) {
  // Product URLs stay stable while their price and availability can change at
  // any time. Never let an old rendered product page survive a catalog deploy;
  // the referenced bundle and release snapshot remain revisioned assets.
  res.setHeader("cache-control", "no-store, max-age=0");
  res.setHeader("cdn-cache-control", "no-store");
  res.setHeader("vercel-cdn-cache-control", "no-store");
}

async function productDocument(product, path, store, commerceVerified = false) {
  const title = `${product.artist} - ${product.title} | NIXP`;
  const format = recordDisplayFormat(product);
  const price = formatPrice(product.price);
  const description = isPriceRequest(product) ? `${product.artist} - ${product.title}. Price on request.` : product.open_to_offers
    ? `${product.artist} - ${product.title}. Private Collection item available by offer.`
    : `${product.artist} - ${product.title}. ${format}${product.condition && !isPosterProduct(product) ? ` / ${product.condition}` : ""}. ${price}.`;
  const image = absoluteUrl(product.image || product.images?.[0]);
  const canonicalUrl = `${ORIGIN}${path}`;
  const initialCommerce = commerceVerified
    ? `<script type="application/json" id="nixp-initial-commerce">${JSON.stringify([{ id: product.id, price: product.price, qty: product.qty, sizes: product.sizes }]).replaceAll("<", "\\u003c")}</script>`
    : "";

  return pageDocument({
    title,
    description,
    canonicalUrl,
    image,
    type: "product",
    appMarkup: shell(productMarkup(product, store) + initialCommerce, path, 0),
    commerceVerified
  });
}

async function pageDocument({ title, description, canonicalUrl, image, type = "website", appMarkup, structuredData, commerceVerified = false }) {
  let template = await readFile(join(process.cwd(), "index.html"), "utf8");
  template = template.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  template = replaceMeta(template, "name", "description", description);
  template = replaceMeta(template, "property", "og:title", title);
  template = replaceMeta(template, "property", "og:description", description);
  template = replaceMeta(template, "property", "og:type", type);
  template = replaceMeta(template, "property", "og:url", canonicalUrl);
  template = replaceMeta(template, "property", "og:image", image);
  template = replaceMeta(template, "property", "og:image:secure_url", image);
  template = replaceMeta(template, "property", "og:image:alt", title);
  template = replaceMeta(template, "name", "twitter:card", "summary_large_image");
  template = replaceMeta(template, "name", "twitter:title", title);
  template = replaceMeta(template, "name", "twitter:description", description);
  template = replaceMeta(template, "name", "twitter:image", image);
  template = template.replace(/<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`);
  template = template.replace(/<script\s+type="module"\s+src="\/src\/main\.js[^"]*"><\/script>/i, `<script type="module" src="${BUNDLE_URL}"></script>`);
  template = template.replace(/\/src\/styles\/base\.css\?v=[^"]+/i, `/src/styles/base.css?v=${RELEASE_REVISION}`);
  template = template.replace(
    "</head>",
    `    <meta name="nixp-release-revision" content="${RELEASE_REVISION}" />\n    <meta name="nixp-catalog-snapshot" content="${PUBLIC_SNAPSHOT_URL}" />\n    ${commerceVerified ? '<meta name="nixp-commerce-verified" content="true" />\n    ' : ""}<link rel="modulepreload" href="${BUNDLE_URL}" />\n  </head>`
  );
  if (structuredData) {
    const json = JSON.stringify(structuredData).replaceAll("<", "\\u003c");
    template = template.replace("</head>", `    <script type="application/ld+json">${json}</script>\n  </head>`);
  }
  template = template.replace("<!-- NIXP_APP_MARKER -->", appMarkup);
  return template;
}

export function productMarkup(product, store = {}) {
  const displayHeading = productDisplayHeading(product);
  const images = [...new Set((Array.isArray(product.images) && product.images.length ? product.images : [product.image]).filter(Boolean))];
  const format = recordDisplayFormat(product);
  const isRecord = product.category === "Records";
  const isOfferOnly = product.open_to_offers === true;
  const soldOut = productQuantity(product) <= 0;
  const hasRecordConditionDetails = needsRecordConditionDetails(product);
  const labelMarkup = isRecord && product.label
    ? `<a class="record-label-link" href="/labels/${encodeURIComponent(labelSlug(product.label))}" data-link>${escapeHtml(canonicalLabelName(product.label))}</a>`
    : escapeHtml(product.label || "-");
  const posterMetadata = product.financeMetadata || product.raw?.financeMetadata || {};
  const isPoster = isPosterProduct(product);
  const details = isRecord
    ? `<div><dt>Format</dt><dd>${escapeHtml(format)}</dd></div><div><dt>Condition</dt><dd>${escapeHtml(product.condition || "Available")}</dd></div><div><dt>Edition</dt><dd>${escapeHtml(product.edition || "Not specified")}</dd></div><div><dt>Label</dt><dd>${labelMarkup}</dd></div><div><dt>Year</dt><dd>${escapeHtml(product.year || "-")}</dd></div><div><dt>Catalog number</dt><dd>${escapeHtml(recordMetadataValue(product, "catalogNumber") || "Not specified")}</dd></div><div><dt>Barcode</dt><dd>${escapeHtml(recordMetadataValue(product, "barcode") || "Not specified")}</dd></div>${hasRecordConditionDetails ? `<div><dt>Media condition</dt><dd>${escapeHtml(recordConditionDisplayValue(product, "media") || "Not specified")}</dd></div><div><dt>Sleeve condition</dt><dd>${escapeHtml(recordConditionDisplayValue(product, "sleeve") || "Not specified")}</dd></div>` : ""}<div><dt>Notes</dt><dd>${escapeHtml(recordNotes(product).join(" / "))}</dd></div>`
    : isPoster
      ? `<div><dt>Format</dt><dd>${escapeHtml(format)}</dd></div>${posterMetadata.dimensions ? `<div><dt>Dimensions</dt><dd>${escapeHtml(posterMetadata.dimensions)}</dd></div>` : ""}${posterMetadata.printDetails ? `<div><dt>Print details</dt><dd>${escapeHtml(posterMetadata.printDetails)}</dd></div>` : ""}<div><dt>Label</dt><dd>${labelMarkup}</dd></div><div><dt>Year</dt><dd>${escapeHtml(product.year || "-")}</dd></div>`
      : `<div><dt>Condition</dt><dd>${escapeHtml(product.condition || "Available")}</dd></div>`;
  const review = product.reviewQuote
    ? `<blockquote class="product-review"><p>&quot;${escapeHtml(product.reviewQuote)}&quot;</p><cite>${reviewSourceMarkup(product)}</cite></blockquote>`
    : "";
  const availableArtists = new Map(
    (store.products || [])
      .filter((item) => item.category === "Records")
      .flatMap((item) => productArtistCreditNames(item).map((artist) => [artistIdentityKey(artist), artist]))
  );
  const relatedArtists = product.category === "Records" && Array.isArray(product.relatedArtists)
    ? product.relatedArtists.filter(Boolean)
    : [];
  const relatedMarkup = relatedArtists.length
    ? `<div class="related-artist-section"><p class="related-artist-heading">Related Artists</p><div class="related-artist-tags" aria-label="Related artists">${relatedArtists.map((artist) => {
        const available = artistCreditNames(artist)
          .map((name) => availableArtists.get(artistIdentityKey(name)))
          .find(Boolean);
        return available
          ? `<a href="/artists/${slugify(available)}" data-link data-related-artist-link>${escapeHtml(artist)}</a>`
          : `<span>${escapeHtml(artist)}</span>`;
      }).join("")}</div></div>`
    : "";
  const needsSize = requiresApparelSize(product);
  const picker = product.category === "Apparel" ? sizePickerMarkup(product) : "";
  if (isPriceRequest(product)) {
    const metadata = product.financeMetadata || product.raw?.financeMetadata || {};
    const rows = [["Availability", metadata.objectAvailability], ["Production lead time", metadata.objectLeadTime]].filter(([, value]) => value).map(([name, value]) => `<div><dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");
    return `<section class="product-detail" data-product-id="${escapeHtml(product.id)}"><div class="detail-gallery">${images.map((image, index) => `<figure class="product-art product-art-large"><img src="${escapeHtml(image)}" alt="${escapeHtml(product.title)}${images.length > 1 ? ` image ${index + 1}` : ""}" />${imageCreditMarkup(product, image)}</figure>`).join("")}</div><aside class="detail-copy"><a class="back-link" href="/objects" data-link>Objects</a><p class="eyebrow">${escapeHtml(displayHeading.eyebrow)}</p><h1>${escapeHtml(displayHeading.heading)}</h1><div class="detail-price">Price on request</div><p class="product-description">${escapeHtml(product.description || "").replaceAll("\n", "<br />")}</p><div class="detail-actions">${priceRequestActions(product)}</div><dl class="detail-list">${rows}</dl></aside></section>`;
  }
  return `<section class="product-detail" data-product-id="${escapeHtml(product.id)}"><div class="detail-gallery">${images.map((image, index) => `<figure class="product-art product-art-large ${soldOut ? "is-sold-out" : ""}"><img src="${escapeHtml(image)}" alt="${escapeHtml(product.title)}${images.length > 1 ? ` image ${index + 1}` : ""}" />${soldOut ? '<span class="sold-out-label">Sold out</span>' : ""}${imageCreditMarkup(product, image)}</figure>`).join("")}</div><aside class="detail-copy"><a class="back-link" href="/${publicCategoryPath(product)}" data-link>${escapeHtml(product.category)}</a><p class="eyebrow">${escapeHtml(displayHeading.eyebrow)}</p><h1>${escapeHtml(displayHeading.heading)}</h1><div class="detail-price">${isOfferOnly ? "Private Collection / Offer Only" : escapeHtml(formatPrice(product.price))}</div><p class="product-description">${escapeHtml(product.description || "").replaceAll("\n", "<br />")}</p>${review}${picker}<div class="detail-actions">${isOfferOnly ? `<a class="button button-dark" href="/make-an-offer?product=${encodeURIComponent(product.id)}" data-link data-offer-product="${escapeHtml(product.id)}" ${soldOut ? "aria-disabled=\"true\" tabindex=\"-1\"" : ""}>${soldOut ? "Sold out" : "Make an Offer"}</a>` : `<button class="button button-dark" type="button" data-add-cart="${escapeHtml(product.id)}" ${soldOut || needsSize ? "disabled" : ""}>${soldOut ? "Sold out" : needsSize ? (picker ? "Select a size" : "Sizes unavailable") : "Add to cart"}</button>`}</div><dl class="detail-list">${details}</dl>${relatedMarkup}</aside></section>`;
}

function productQuantity(product = {}) {
  if (Array.isArray(product.sizes) && product.sizes.length) {
    return product.sizes.reduce(
      (sum, size) => sum + Math.max(0, Number(size.quantity ?? size.qty ?? (size.soldOut ? 0 : 1)) || 0),
      0
    );
  }
  return Math.max(0, Number(product.qty ?? 1) || 0);
}

function normalizePath(value) {
  const path = String(value || "").trim();
  return path.startsWith("/") && !path.includes("..") ? path.replace(/\/+$/, "") : "";
}

function slugify(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function absoluteUrl(value) {
  const image = String(value || "").trim();
  return /^https?:\/\//i.test(image) ? image : `${ORIGIN}${image.startsWith("/") ? "" : "/"}${image}`;
}

function reviewSourceMarkup(product = {}) {
  const source = escapeHtml(product.reviewSource || "Source review");
  const url = safeExternalUrl(product.reviewUrl);
  return url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${source}</a>` : source;
}

function safeExternalUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function formatPrice(value) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(value || 0));
}

function replaceMeta(html, attribute, name, value) {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`<meta\\s+${attribute}="${escapedName}"\\s+content="[^"]*"\\s*\\/?>`, "i");
  const tag = `<meta ${attribute}="${name}" content="${escapeHtml(value)}" />`;
  return pattern.test(html) ? html.replace(pattern, tag) : html.replace("</head>", `    ${tag}\n  </head>`);
}

function escapeHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}

function notFound(res) {
  res.statusCode = 404;
  res.setHeader("content-type", "text/plain; charset=utf-8");
  res.end("Product not found.");
}
