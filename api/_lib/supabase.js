import { syncAdminCatalogInventory, syncAdminProductInventory } from "./financeState.js";
import { applyFinalReviewedCoverLock } from "./catalogEnrichment.js";
import { applyCatalogPublicationSafety, isFinanceCatalogProduct, isRecordPublicationReady } from "../../src/data/catalogPublication.js";
import { canonicalProductArtist, canonicalRelatedArtistName } from "../../src/data/catalogIdentity.js";

const TABLES = ["products", "artists", "collections", "requests", "offers", "orders", "cashflow", "inventory"];
const REQUIRED_STORE_ARRAYS = ["products", "artists", "collections", "requests", "offers", "orders", "cashflow", "inventory"];

export function isSupabaseConfigured({ requireServiceRole = false } = {}) {
  return Boolean(
    process.env.SUPABASE_URL &&
      (requireServiceRole ? process.env.SUPABASE_SERVICE_ROLE_KEY : process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY)
  );
}

function apiKey({ service = false } = {}) {
  return service ? process.env.SUPABASE_SERVICE_ROLE_KEY : process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
}

export async function supabaseFetch(path, options = {}) {
  const key = apiKey({ service: options.service });
  if (!process.env.SUPABASE_URL || !key) {
    throw new Error("Supabase runtime environment variables are not configured.");
  }
  let response;
  try {
    response = await fetch(`${process.env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${path}`, {
      method: options.method || "GET",
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        prefer: options.prefer || "return=representation",
        ...(options.headers || {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: options.signal || AbortSignal.timeout(Number(options.timeoutMs || 12000))
    });
  } catch (error) {
    const message = error?.name === "TimeoutError" || error?.name === "AbortError"
      ? `Supabase request timed out after ${Number(options.timeoutMs || 12000)}ms.`
      : error instanceof Error ? error.message : "Supabase request failed.";
    throw new Error(message);
  }
  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new Error(payload?.message || payload?.error || `Supabase request failed: ${response.status}`);
  }
  return payload;
}

export async function loadStore({ privateScope = false, publicSnapshotUrl = "", privateMode = "full" } = {}) {
  // Public HTML and the public SPA must use the same deployed editorial
  // revision. If we read the live catalog first, a Supabase-only publication
  // can appear during hydration and then be replaced by the older deployed
  // snapshot (or the reverse). Prices and stock have their own verified
  // commerce endpoint, so the public catalog does not need a second editorial
  // source here.
  if (!privateScope && publicSnapshotUrl) {
    try {
      const snapshotResponse = await fetch(publicSnapshotUrl);
      if (snapshotResponse.ok) {
        const snapshot = await snapshotResponse.json();
        return {
          ...snapshot,
          products: Array.isArray(snapshot.products) ? snapshot.products : [],
          artists: Array.isArray(snapshot.artists) ? snapshot.artists : [],
          collections: Array.isArray(snapshot.collections) ? snapshot.collections : [],
          requests: [],
          offers: [],
          orders: [],
          cashflow: [],
          inventory: []
        };
      }
    } catch {
      // Fall through to the public Supabase read only when the deployed
      // snapshot is unreachable before the response has been rendered.
    }
  }

  const editorMode = privateScope && privateMode === "editor";
  const [products, artists, collections, requests, offers, orders, cashflow, inventory] = await Promise.all([
    supabaseFetch(
      privateScope
        ? "products?select=*&order=created_at.desc"
        : "products?select=*&publish_status=eq.Published&visibility=eq.Public&order=created_at.desc"
    ),
    supabaseFetch(privateScope ? "artists?select=*&order=sort.asc" : "artists?select=*&status=eq.Published&order=sort.asc"),
    supabaseFetch(privateScope ? "collections?select=*&order=sort.asc" : "collections?select=*&status=eq.Published&order=sort.asc"),
    privateScope ? supabaseFetch("requests?select=*&order=created_at.desc", { service: true }) : [],
    privateScope ? supabaseFetch("offers?select=*&order=created_at.desc", { service: true }) : [],
    privateScope && !editorMode ? supabaseFetch("orders?select=*&order=created_at.desc", { service: true }) : [],
    privateScope && !editorMode ? supabaseFetch("cashflow?select=*&order=created_at.desc", { service: true }) : [],
    privateScope && !editorMode ? supabaseFetch("inventory?select=*&order=created_at.desc", { service: true }) : []
  ]);
  const mappedProducts = products.map((row) => applyFinalReviewedCoverLock(fromProductRow(row, { privateScope, compactAdmin: editorMode })));
  const store = {
    version: "supabase-live-2026-07-13",
    products: privateScope
      ? mappedProducts
      : mappedProducts.filter((product) =>
          product.image &&
          !(product.category === "Records" && product.image.includes("nixp-product-example")) &&
          (!isFinanceCatalogProduct(product) || isRecordPublicationReady(product))
        ),
    artists: artists.map(fromRawRow),
    collections: collections.map(fromRawRow),
    requests: requests.map(fromRawRow),
    offers: offers.map(fromRawRow),
    orders: orders.map(fromRawRow),
    cashflow: cashflow.map(fromRawRow),
    inventory: inventory.map(fromRawRow)
  };
  if (editorMode) {
    delete store.orders;
    delete store.cashflow;
    delete store.inventory;
  }
  if (!privateScope && publicSnapshotUrl) {
    try {
      const snapshotResponse = await fetch(publicSnapshotUrl, { cache: "no-store" });
      if (snapshotResponse.ok) {
        const snapshot = await snapshotResponse.json();
        store.products = reconcilePublicRevision(store.products, snapshot.products || []);
        store.artists = reconcilePublicRows(store.artists, snapshot.artists || []);
        store.collections = Array.isArray(snapshot.collections) ? snapshot.collections : store.collections;
      }
    } catch {
      // Supabase remains the source of truth if the deploy snapshot is unavailable.
    }
  }
  return store;
}

function editorialProductIsComplete(product = {}) {
  const relatedResearchStatus = String(product.relatedArtistsResearch?.status || product.raw?.relatedArtistsResearch?.status || "").trim();
  return Boolean(
    product.category === "Records" &&
      String(product.description || "").trim() &&
      String(product.reviewQuote || "").trim() &&
      (Array.isArray(product.relatedArtists) && product.relatedArtists.length || ["verified", "combined", "lastfm", "no-verified-match"].includes(relatedResearchStatus)) &&
      ["complete", "complete-no-related-artists"].includes(String(product.enrichmentStatus || product.raw?.enrichmentStatus || "").toLowerCase())
  );
}

function isManagedCatalogImage(value) {
  const image = String(value || "").trim();
  return Boolean(
    image &&
      (image.startsWith("/public/") || image.startsWith("/assets/") || /supabase\.co\/storage\/v1\/object\/public\//i.test(image))
  );
}

export function assertProductManagedCoverOwnership(product = {}) {
  const expectedSku = String(product.sku || product.id || "").trim().toLowerCase();
  if (!expectedSku) return;
  const candidates = [product.image, ...(Array.isArray(product.images) ? product.images : [])];
  for (const candidate of candidates) {
    const match = String(candidate || "").match(/\/public\/covers\/(nxp-\d{4}-[a-z]+-\d{4})(?:[-.])/i);
    if (match && match[1].toLowerCase() !== expectedSku) {
      throw requestError(`Managed cover ${match[1].toUpperCase()} belongs to a different SKU.`, 400);
    }
  }
}

function snapshotOwnsEditorialFields(snapshotProduct = {}) {
  return Boolean(
    editorialProductIsComplete(snapshotProduct) &&
      (isManagedCatalogImage(snapshotProduct.image) || (snapshotProduct.images || []).some(isManagedCatalogImage))
  );
}

function isPlaceholderCatalogTitle(value) {
  return /^(?:untitled(?:\s+inventory)?\s+item|new\s+inventory\s+item)$/i.test(String(value || "").trim());
}

function hasExplicitManualRelatedArtistsOverride(product = {}) {
  if (product.manualRelatedArtistsOverride !== true && product.raw?.manualRelatedArtistsOverride !== true) return false;
  const manual = Array.isArray(product.manualRelatedArtists)
    ? product.manualRelatedArtists
    : Array.isArray(product.raw?.manualRelatedArtists) ? product.raw.manualRelatedArtists : [];
  if (String(product.manualRelatedArtistsOverrideSource || product.raw?.manualRelatedArtistsOverrideSource || "").trim().toLowerCase() === "admin") return true;
  if (manual.length) return true;
  const automatic = Array.isArray(product.relatedArtistsResearch?.artists)
    ? product.relatedArtistsResearch.artists
    : Array.isArray(product.raw?.relatedArtistsResearch?.artists) ? product.raw.relatedArtistsResearch.artists : [];
  return automatic.length === 0;
}

export function reconcilePublicRevision(remoteProducts = [], snapshotProducts = []) {
  const remoteById = new Map(remoteProducts.map((product) => [product.id, product]));
  const researchFields = [
    "relatedArtists",
    "manualRelatedArtists",
    "manualRelatedArtistsOverride",
    "relatedArtistEvidence",
    "relatedArtistsResearch",
    "enrichmentStatus",
    "autoEditorial"
  ];
  const identityFields = [
    "sku",
    "title",
    "artist",
    "category",
    "format",
    "display_format",
    "condition",
    "label",
    "year",
    "collection",
    "edition",
    "catalogNumber",
    "vinylSize",
    "barcode",
    "details"
  ];
  const fields = [
    "description",
    "descriptionSource",
    "reviewQuote",
    "reviewSource",
    "reviewUrl",
    "image",
    "images",
    "imageCredits",
    "autoProductPhoto",
    "enrichmentOrigin",
    "enrichmentUpdatedAt",
    "metadataSourceUrl",
    "musicBrainzReleaseId",
    "edition",
    "catalogNumber",
    "vinylSize",
    "barcode",
    "details"
  ];
  const snapshotIds = new Set(snapshotProducts.map((product) => String(product?.id || "")).filter(Boolean));
  const reconciledSnapshot = snapshotProducts
    .map((snapshotProduct) => {
      const remoteProduct = remoteById.get(snapshotProduct.id);
      // The deployed snapshot defines which editorial revision is public.
      // Supabase may update price, stock, offer state, and visibility in real
      // time, but a remote-only draft cannot enter public HTML before deploy.
      if (!remoteProduct) return null;
      const merged = {
        ...snapshotProduct,
        price: remoteProduct.price,
        qty: remoteProduct.qty,
        sizes: remoteProduct.sizes,
        publishStatus: remoteProduct.publishStatus,
        visibility: remoteProduct.visibility,
        open_to_offers: remoteProduct.open_to_offers,
        listingMode: remoteProduct.listingMode || "Standard Sale",
        minimumAcceptableOffer: remoteProduct.minimumAcceptableOffer
      };
      // Editorial fields belong to the deployed snapshot. Pulling related
      // artists or copy from Supabase here caused a page to render one revision
      // and then visibly replace itself after hydration. A completed deploy is
      // the single publication boundary for editorial changes.
      const withRemoteResearch = merged;
      const withCurrentIdentity = identityFields.reduce((product, field) => {
        const value = remoteProduct[field];
        const usable = field === "title"
          ? String(value || "").trim() && !isPlaceholderCatalogTitle(value)
          : value !== undefined && value !== null && (typeof value !== "string" || value.trim());
        return usable ? { ...product, [field]: value } : product;
      }, withRemoteResearch);
      const withCanonicalArtist = {
        ...withCurrentIdentity,
        artist: canonicalProductArtist(withCurrentIdentity)
      };
      if (!snapshotOwnsEditorialFields(snapshotProduct)) return withCanonicalArtist;
      const withSnapshotEditorial = fields.reduce(
        (product, field) => (snapshotProduct[field] !== undefined ? { ...product, [field]: snapshotProduct[field] } : product),
        withCanonicalArtist
      );
      return withSnapshotEditorial;
    })
    .filter(Boolean);
  return reconciledSnapshot;
}

function reconcilePublicRows(remoteRows = [], snapshotRows = []) {
  const remoteById = new Map(remoteRows.map((row) => [String(row?.id || ""), row]));
  const snapshotIds = new Set(snapshotRows.map((row) => String(row?.id || "")).filter(Boolean));
  const reconciled = snapshotRows
    .map((snapshotRow) => remoteById.get(String(snapshotRow?.id || "")) || snapshotRow)
    .filter(Boolean);
  return reconciled.sort((a, b) => Number(a?.sort || 0) - Number(b?.sort || 0) || String(a?.name || "").localeCompare(String(b?.name || "")));
}

export async function verifiedPrices(ids = []) {
  const uniqueIds = [...new Set(ids.map(String).filter(Boolean))];
  if (!uniqueIds.length) return [];
  const inList = uniqueIds.map((id) => `"${id.replaceAll('"', '\\"')}"`).join(",");
  return supabaseFetch(`products?select=id,price,qty,sizes&id=in.(${inList})`);
}

export async function saveStore(store, { inventoryProduct = null, syncCatalogProducts = false, tables = TABLES } = {}) {
  const safeStore = applyCatalogPublicationSafety({
    ...store,
    products: (store.products || []).map(applyFinalReviewedCoverLock)
  });
  validateStore(safeStore);
  await backupStore("admin-store", safeStore);
  const rowsByTable = {
    products: (safeStore.products || []).map(toProductRow),
    artists: (safeStore.artists || []).map((item, index) => toRawRow(item, "artists", index)),
    collections: (safeStore.collections || []).map((item, index) => toRawRow(item, "collections", index)),
    requests: (safeStore.requests || []).map((item, index) => toRawRow(item, "requests", index)),
    offers: (safeStore.offers || []).map((item, index) => toRawRow(item, "offers", index)),
    orders: (safeStore.orders || []).map((item, index) => toRawRow(item, "orders", index)),
    cashflow: (safeStore.cashflow || []).map((item, index) => toRawRow(item, "cashflow", index)),
    inventory: (safeStore.inventory || []).map((item, index) => toRawRow(item, "inventory", index))
  };
  const requestedTables = new Set((Array.isArray(tables) ? tables : TABLES).filter((table) => TABLES.includes(table)));
  for (const table of TABLES) {
    if (requestedTables.has(table)) await upsert(table, dedupeRows(rowsByTable[table]));
  }
  if (syncCatalogProducts) await syncAdminCatalogInventory(safeStore.products || []);
  else if (inventoryProduct) await syncAdminProductInventory(inventoryProduct);
  return safeStore;
}

export async function saveAdminHomeSlider(updates = [], { actor = "admin" } = {}) {
  const safeUpdates = (Array.isArray(updates) ? updates : [])
    .map((update) => ({
      id: String(update?.id || "").trim(),
      expectedRevision: Math.max(1, Number(update?.expectedRevision) || 1),
      homeCollections: Array.isArray(update?.homeCollections) ? update.homeCollections.map(String) : [],
      homeSlideSort: update?.homeSlideSort === null || update?.homeSlideSort === undefined
        ? null
        : Number(update.homeSlideSort)
    }))
    .filter((update) => update.id);
  if (!safeUpdates.length) return [];
  const ids = safeUpdates.map((update) => update.id);
  const previous = await supabaseFetch(`products?select=*&id=in.(${ids.map((id) => `"${id.replaceAll('"', '\\"')}"`).join(",")})`, { service: true });
  await backupStore("admin-home-slider", { previous, updates: safeUpdates });
  try {
    const rows = await supabaseFetch("rpc/save_admin_home_slider", {
      method: "POST",
      service: true,
      body: { p_updates: safeUpdates, p_actor: String(actor || "admin").slice(0, 160) },
      prefer: "return=representation"
    });
    return (rows || []).map((row) => fromProductRow(row, { privateScope: true, compactAdmin: true }));
  } catch (error) {
    if (String(error?.message || "").includes("ADMIN_PRODUCT_CONFLICT")) {
      throw requestError("A product changed while the slider editor was open. Refresh before saving the slider.", 409);
    }
    throw error;
  }
}

export async function saveProductPublicationStatus(store, productId, { expectedRevision = null, actor = "admin" } = {}) {
  const safeStore = applyCatalogPublicationSafety(store);
  validateStore(safeStore);
  const product = (safeStore.products || []).find((item) => item.id === productId);
  if (!product) throw new Error("Product publication save failed: product not found.");
  const previousRows = await supabaseFetch(
    `products?select=*&id=eq.${encodeURIComponent(productId)}`,
    { service: true }
  );
  await backupStore("product-publication", {
    productId,
    previous: previousRows?.[0] || null,
    next: product
  });
  const previous = previousRows?.[0];
  if (!previous) throw new Error("Product publication save failed: current product not found.");
  const currentRevision = Math.max(1, Number(previous.edit_revision) || 1);
  const revisionFromProduct = Math.max(0, Number(product.editRevision) || 0);
  const expected = expectedRevision === null || expectedRevision === undefined
    ? revisionFromProduct
    : Math.max(0, Number(expectedRevision) || 0);
  if (expected !== currentRevision) {
    const error = requestError("This product changed after the publication action was opened. Refresh it before publishing so newer edits are not overwritten.", 409);
    error.currentProduct = fromProductRow(previous, { privateScope: true, compactAdmin: true });
    throw error;
  }
  const raw = {
    ...(previous.raw || {}),
    publishStatus: product.publishStatus || previous.publish_status || "Draft",
    visibility: product.visibility || previous.visibility || "Private",
    adminPublishOverride: product.raw?.adminPublishOverride ?? previous.raw?.adminPublishOverride ?? null,
    publicationState: product.raw?.publicationState ?? previous.raw?.publicationState ?? null
  };
  const updated = await supabaseFetch(`products?id=eq.${encodeURIComponent(productId)}&edit_revision=eq.${currentRevision}`, {
    method: "PATCH",
    service: true,
    body: {
      publish_status: raw.publishStatus,
      visibility: raw.visibility,
      updated_at: new Date().toISOString().slice(0, 10),
      raw,
      edit_revision: currentRevision + 1,
      editorial_updated_at: new Date().toISOString(),
      editorial_updated_by: String(actor || "admin").trim().slice(0, 160) || "admin"
    },
    prefer: "return=representation"
  });
  if (!updated?.[0]) {
    const latestRows = await supabaseFetch(`products?select=*&id=eq.${encodeURIComponent(productId)}&limit=1`, { service: true });
    const error = requestError("This product changed while publication was being saved. Refresh it before retrying.", 409);
    error.currentProduct = latestRows?.[0] ? fromProductRow(latestRows[0], { privateScope: true, compactAdmin: true }) : null;
    throw error;
  }
  return fromProductRow(updated[0], { privateScope: true });
}

export async function saveAdminProduct(product, { expectedRevision = 0, actor = "admin" } = {}) {
  const productId = String(product?.id || "").trim();
  if (!productId) throw requestError("Product save failed: product ID is required.", 400);
  const currentRows = await supabaseFetch(`products?select=*&id=eq.${encodeURIComponent(productId)}&limit=1`, { service: true });
  const currentRow = currentRows?.[0] || null;
  const expected = Math.max(0, Number(expectedRevision) || 0);
  const currentRevision = Math.max(1, Number(currentRow?.edit_revision) || 1);
  if ((currentRow && expected !== currentRevision) || (!currentRow && expected !== 0)) {
    const error = requestError("This product changed after the editor was opened. Refresh it before saving so the newer edit is not overwritten.", 409);
    error.currentProduct = currentRow ? fromProductRow(currentRow, { privateScope: true, compactAdmin: true }) : null;
    throw error;
  }

  const currentProduct = currentRow ? fromProductRow(currentRow, { privateScope: true }) : null;
  const merged = preserveServerResearchFields(currentProduct, {
    ...currentProduct,
    ...product,
    id: productId,
    raw: currentRow?.raw || product.raw || {}
  });
  const safeProduct = applyFinalReviewedCoverLock(applyCatalogPublicationSafety({ products: [merged] }).products[0]);
  assertProductManagedCoverOwnership(safeProduct);
  const nextRevision = currentRow ? currentRevision + 1 : 1;
  const savedAt = new Date().toISOString();
  const row = {
    ...toProductRow(safeProduct),
    edit_revision: nextRevision,
    editorial_updated_at: savedAt,
    editorial_updated_by: String(actor || "admin").trim().slice(0, 160) || "admin"
  };
  await backupStore("admin-product", {
    productId,
    expectedRevision: expected,
    previous: currentRow,
    next: row
  });

  let savedRows;
  if (currentRow) {
    savedRows = await supabaseFetch(
      `products?id=eq.${encodeURIComponent(productId)}&edit_revision=eq.${currentRevision}`,
      { method: "PATCH", service: true, body: row, prefer: "return=representation" }
    );
  } else {
    savedRows = await supabaseFetch("products?on_conflict=id", {
      method: "POST",
      service: true,
      body: [row],
      prefer: "resolution=ignore-duplicates,return=representation"
    });
  }
  if (!savedRows?.[0]) {
    const latestRows = await supabaseFetch(`products?select=*&id=eq.${encodeURIComponent(productId)}&limit=1`, { service: true });
    const error = requestError("This product was saved elsewhere at the same time. Refresh it before retrying.", 409);
    error.currentProduct = latestRows?.[0] ? fromProductRow(latestRows[0], { privateScope: true, compactAdmin: true }) : null;
    throw error;
  }
  const savedProduct = fromProductRow(savedRows[0], { privateScope: true, compactAdmin: true });
  await ensureProductArtist(savedProduct);
  return {
    product: savedProduct,
    previousStatus: currentRow?.publish_status || "",
    created: !currentRow
  };
}

async function upsert(table, rows) {
  if (!rows.length) return [];
  return supabaseFetch(`${table}?on_conflict=id`, {
    method: "POST",
    body: rows,
    service: true,
    prefer: "resolution=merge-duplicates,return=minimal"
  });
}

export async function upsertRawRows(table, items) {
  if (!TABLES.includes(table)) throw new Error("Unsupported table.");
  const rows = (Array.isArray(items) ? items : [items]).map((item, index) => toRawRow(item, table, index));
  if (!rows.length) return [];
  return upsert(table, dedupeRows(rows));
}

export async function backupStore(source, raw) {
  const id = `${source}-${new Date().toISOString().replace(/[^0-9]/g, "")}-${Math.random().toString(36).slice(2, 8)}`;
  return supabaseFetch("store_backups", {
    method: "POST",
    service: true,
    body: [{ id, source, raw }],
    prefer: "return=minimal"
  });
}

function validateStore(store) {
  for (const key of REQUIRED_STORE_ARRAYS) {
    if (!Array.isArray(store?.[key])) {
      throw new Error(`Store save blocked: missing ${key} array.`);
    }
  }
}

function fromRawRow(row) {
  return row.raw || row;
}

export function fromProductRow(row, { privateScope = false, compactAdmin = false } = {}) {
  const sourceRaw = row.raw || {};
  const nestedRaw = sourceRaw.raw && typeof sourceRaw.raw === "object" ? sourceRaw.raw : {};
  const { shipping, raw: _discardNestedRaw, ...raw } = { ...nestedRaw, ...sourceRaw };
  const responseRaw = compactAdmin ? compactAdminRaw(raw) : raw;
  const requestPrice = row.category === "Objects" && raw.listingMode === "Price Request";
  const manualRelatedArtists = Array.isArray(raw.manualRelatedArtists) ? raw.manualRelatedArtists : [];
  const researchedRelatedArtists = Array.isArray(raw.relatedArtistsResearch?.artists)
    ? raw.relatedArtistsResearch.artists
    : Array.isArray(raw.autoEditorial?.relatedArtists) ? raw.autoEditorial.relatedArtists : [];
  const relatedArtists = canonicalRelatedArtists(
    raw.manualRelatedArtistsOverride === true && (manualRelatedArtists.length || String(raw.manualRelatedArtistsOverrideSource || "").toLowerCase() === "admin")
      ? manualRelatedArtists
      : Array.isArray(raw.relatedArtists) && raw.relatedArtists.length ? raw.relatedArtists : [...manualRelatedArtists, ...researchedRelatedArtists]
  );
  const product = {
    ...responseRaw,
    ...(requestPrice ? { catalogPriceSync: 0 } : {}),
    id: row.id,
    sku: row.sku,
    title: row.title,
    artist: canonicalProductArtist({ ...row, artist: row.artist }),
    category: row.category,
    format: row.format,
    displayFormat: row.display_format,
    apparelType: row.apparel_type,
    condition: row.condition,
    price: requestPrice ? 0 : row.price,
    year: row.year,
    label: row.label,
    collection: row.collection,
    color: row.color,
    material: row.material,
    image: row.image,
    images: row.images || [],
    imageCredits: row.image_credits || [],
    tags: row.tags || [],
    details: row.details || [],
    sizes: row.sizes || [],
    description: row.description || "",
    qty: row.qty,
    open_to_offers: row.open_to_offers === true || row.raw?.open_to_offers === true,
    minimumAcceptableOffer: Number.isFinite(Number(row.minimum_acceptable_offer ?? row.raw?.minimumAcceptableOffer))
      ? Math.max(0, Number(row.minimum_acceptable_offer ?? row.raw?.minimumAcceptableOffer))
      : null,
    publishStatus: row.publish_status,
    visibility: row.visibility,
    updatedAt: row.updated_at,
    editRevision: Math.max(1, Number(row.edit_revision) || 1),
    editorialUpdatedAt: row.editorial_updated_at || "",
    editorialUpdatedBy: row.editorial_updated_by || ""
  };
  product.relatedArtists = relatedArtists;
  product.manualRelatedArtists = canonicalRelatedArtists(manualRelatedArtists);
  product.relatedArtistsResearch = responseRaw.relatedArtistsResearch || null;
  if (privateScope) product.shipping = shipping || null;
  return product;
}

function toRawRow(item, table = "items", index = 0) {
  const id = rawRowId(item, table, index);
  return {
    id,
    name: item.name || null,
    title: item.title || null,
    status: item.status || null,
    sort: Number(item.sort || 0),
    raw: { ...item, id }
  };
}

function rawRowId(item = {}, table = "items", index = 0) {
  const explicit = String(item.id || "").trim();
  if (explicit) return explicit;
  const candidates = [
    item.productId,
    item.sku,
    item.orderNumber,
    item.email,
    item.month,
    item.date,
    item.title,
    item.name
  ];
  const source = candidates.map((value) => String(value || "").trim()).find(Boolean) || `row-${index + 1}`;
  return `${table}-${slugify(source)}`;
}

function dedupeRows(rows = []) {
  const byId = new Map();
  for (const row of rows) {
    if (!row?.id) continue;
    byId.set(row.id, row);
  }
  return [...byId.values()];
}

function toProductRow(product) {
  const raw = normalizedProductRaw(product);
  return {
    id: String(product.id),
    sku: product.sku || product.id,
    title: product.title || "Untitled Item",
    artist: product.artist || "",
    category: product.category || "",
    format: product.format || "",
    display_format: product.displayFormat || "",
    apparel_type: product.apparelType || "",
    condition: product.condition || "",
    price: product.category === "Objects" && product.listingMode === "Price Request" ? 0 : Number(product.price || 0),
    year: Number(product.year || new Date().getFullYear()),
    label: product.label || "",
    collection: product.collection || "",
    color: product.color || "",
    material: product.material || "",
    image: product.image || product.images?.[0] || "",
    images: product.images || [],
    image_credits: product.imageCredits || [],
    tags: product.tags || [],
    details: product.details || [],
    sizes: product.sizes || [],
    description: product.description || "",
    qty: Number(product.qty || 0),
    open_to_offers: product.open_to_offers === true,
    minimum_acceptable_offer:
      product.minimumAcceptableOffer === null || product.minimumAcceptableOffer === undefined || product.minimumAcceptableOffer === ""
        ? null
        : Math.max(0, Math.floor(Number(product.minimumAcceptableOffer) || 0)),
    publish_status: product.publishStatus || "Published",
    visibility: product.visibility || "Public",
    updated_at: product.updatedAt || new Date().toISOString().slice(0, 10),
    raw
  };
}

function compactAdminRaw(raw = {}) {
  const compact = { ...raw };
  delete compact.syncAudit;
  delete compact.relatedArtistEvidence;
  if (compact.autoEditorial && typeof compact.autoEditorial === "object") {
    compact.autoEditorial = {
      relatedArtists: Array.isArray(compact.autoEditorial.relatedArtists) ? compact.autoEditorial.relatedArtists : []
    };
  }
  if (compact.relatedArtistsResearch && typeof compact.relatedArtistsResearch === "object") {
    compact.relatedArtistsResearch = {
      status: compact.relatedArtistsResearch.status || "",
      artists: Array.isArray(compact.relatedArtistsResearch.artists) ? compact.relatedArtistsResearch.artists : [],
      version: compact.relatedArtistsResearch.version || compact.relatedArtistResearchVersion || "",
      researchedAt: compact.relatedArtistsResearch.researchedAt || compact.relatedArtistsResearch.updatedAt || ""
    };
  }
  return compact;
}

function preserveServerResearchFields(current, next) {
  if (!current) return next;
  const protectedFields = [
    "autoEditorial",
    "relatedArtistsResearch",
    "relatedArtistEvidence",
    "relatedArtistResearchVersion",
    "syncAudit",
    "syncStatus"
  ];
  const preserved = { ...next };
  for (const field of protectedFields) {
    if (current[field] !== undefined) preserved[field] = current[field];
  }
  return preserved;
}

async function ensureProductArtist(product = {}) {
  if (String(product.category || "") !== "Records") return;
  const name = String(product.artist || "").trim();
  if (!name) return;
  const id = slugify(name);
  const existing = await supabaseFetch(`artists?select=id&id=eq.${encodeURIComponent(id)}&limit=1`, { service: true });
  if (existing?.length) return;
  await supabaseFetch("artists?on_conflict=id", {
    method: "POST",
    service: true,
    body: [{ id, name, title: null, status: "Published", sort: 9999, raw: { id, name, bio: "", status: "Published", sort: 9999 } }],
    prefer: "resolution=ignore-duplicates,return=minimal"
  });
}

function requestError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function canonicalRelatedArtists(values = []) {
  const seen = new Set();
  return (Array.isArray(values) ? values : [])
    .map(canonicalRelatedArtistName)
    .filter((value) => {
      const key = String(value || "").trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function normalizedProductRaw(product = {}) {
  const { raw: _discardProductRaw, ...productFields } = product;
  const previousRaw = product.raw && typeof product.raw === "object" ? { ...product.raw } : {};
  delete previousRaw.raw;
  return {
    ...previousRaw,
    ...productFields,
    ...(product.category === "Objects" && product.listingMode === "Price Request" ? { price: 0, catalogPriceSync: 0 } : {}),
    publishStatus: product.publishStatus || previousRaw.publishStatus || "Published",
    visibility: product.visibility || previousRaw.visibility || "Public",
    open_to_offers: product.open_to_offers === true,
    minimumAcceptableOffer:
      product.minimumAcceptableOffer === null || product.minimumAcceptableOffer === undefined || product.minimumAcceptableOffer === ""
        ? null
        : Math.max(0, Math.floor(Number(product.minimumAcceptableOffer) || 0))
  };
}

function slugify(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "row";
}

export async function uploadImage({ dataUrl, fileName, sku, title }) {
  if (!isSupabaseConfigured({ requireServiceRole: true })) {
    throw new Error("Supabase Storage is not configured.");
  }
  const match = String(dataUrl || "").match(/^data:([^;]+);base64,(.+)$/);
  if (!match) throw new Error("Invalid image upload.");
  const contentType = match[1];
  const buffer = Buffer.from(match[2], "base64");
  const safeName = `${String(sku || title || "product").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}-${String(fileName || "upload").toLowerCase().replace(/[^a-z0-9.]+/g, "-")}`;
  const objectPath = `products/${safeName}`;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const response = await fetch(`${process.env.SUPABASE_URL.replace(/\/$/, "")}/storage/v1/object/product-images/${objectPath}`, {
    method: "POST",
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      "content-type": contentType,
      "x-upsert": "false"
    },
    body: buffer
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.message || "Image upload failed.");
  return `${process.env.SUPABASE_URL.replace(/\/$/, "")}/storage/v1/object/public/product-images/${objectPath}`;
}
