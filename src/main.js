import { requestStatuses } from "./data/sampleData.js";
import { isPriceRequest, priceRequestActions } from "./data/priceRequest.js";
import { OBJECT_CONDITIONS, objectConditionOptions } from "./data/objectCondition.js";
import { imageCreditMarkup } from "./components/imageCredit.js";
import { requiresApparelSize, sizePickerMarkup } from "./components/sizePicker.js";
import { artistCreditNames, productArtistCreditNames, artistIdentityKey, canonicalArtistName, canonicalLabelName } from "./data/catalogIdentity.js";
import { parsePublicProductPath, publicCategoryPath, publicProductPath, publicProductSlug } from "./data/publicUrls.js";
import { productDisplayHeading } from "./data/productDisplay.js";
import { recommendedProducts } from "./data/productRecommendations.js";
import { indonesiaRegencies } from "./data/indonesiaRegencies.js";
import { searchCheckoutDestinations, checkoutQuoteError } from "./data/checkoutDestinations.js";
import { checkoutShippingServiceLabel } from "./data/jneServiceLabels.js";
import { effectivePosterShippingProfile } from "./data/shippingProfiles.js";
import { termsOfUseContent } from "./data/termsOfUse.js";
import { privacyPolicyContent } from "./data/privacyPolicy.js";
import { shippingReturnsContent } from "./data/shippingReturns.js";
import { labelEntries, labelSlug } from "./data/labelCatalog.js";
import { isLimitedPressingProduct, isRecentReleaseProduct, recentReleaseSortComparator } from "./data/homeCollections.js";
import {
  RECORD_CONDITION_GRADES,
  needsRecordConditionDetails,
  recordConditionDisplayValue,
  recordConditionEditorValue,
  recordMetadataValue,
  recordNotes
} from "./data/recordMetadata.js";
import {
  APPAREL_MEASUREMENT_FIELDS,
  apparelConditionOptions,
  apparelDetailValue,
  apparelMeasurementSummary,
  apparelMeasurements,
  hasOriginalTags,
  normalizeApparelCondition
} from "./data/apparelCondition.js";
import { recordArtistInitial, validRecordArtistInitial } from "./components/recordsPage.js";
import { adminStore } from "./services/adminStore.js";
import { catalogService } from "./services/catalogService.js";
import { checkoutMarketingAttribution, initializeAnalytics, syncCheckoutEntry, syncPaidPurchase, trackAnalytics, trackCurrentPageView, trackSuccessfulAddToCart } from "./services/analytics.js";
import { commitCartAddition } from "./services/cartAddition.js";
import { checkoutEventPayload } from "./services/checkoutEventPayload.js";
import { artistDirectoryMarkup, pageHero, productGrid, shell, table } from "./components/layout.js";
import { homeApparelMarkup } from "./components/homePage.js";
import { storePageMarkup } from "./components/storePage.js";
import { apparelPageMarkup, catalogGridPageMarkup, publishingPageMarkup } from "./components/catalogPage.js";
import { labelProductsPageMarkup, labelsPageMarkup } from "./components/labelsPage.js";
import { NIXP_ADDRESS, PICKUP_INSTRUCTIONS, pickupWhatsAppUrl } from "./data/siteDetails.js";
import { LEGACY_VINYL_SIZE_BY_SKU, VINYL_SIZES, isVinylRecord, normalizeVinylSize, recordDisplayFormat } from "./data/vinylSize.js";

const app = document.querySelector("#app");
const CHECKOUT_SESSION_STORAGE_KEY = "nixp-checkout-session";
let homeSliderCleanup = null;
let homeApparelSliderCleanup = null;
let adminOrdersRefreshTimer = null;
let adminOrdersVisibilityHandler = null;
let priceCache = { expiresAt: 0, prices: new Map() };
let renderRequestId = 0;
const money = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0
});

const state = {
  recordsFilter: "All",
  recordsSort: "artist-asc",
  homeCollectionFilter: "recent-releases",
  apparelFilter: "All Apparel",
  apparelCollection: "",
  publishingFilter: "All",
  cart: readCart(),
  requests: [],
  cartOpen: false,
  checkoutMessage: "",
  checkoutTone: "",
  orderStatusNotice: "",
  orderStatusNoticeTone: "",
  checkoutShippingQuote: null,
  checkoutOrderToken: readCheckoutSession()?.orderId || "",
  checkoutOrderAccessToken: readCheckoutSession()?.customerAccessToken || "",
  requestNotice: "",
  requestNoticeTone: "",
  searchOpen: false,
  selectedSizes: {},
  zoomedProductId: null,
  auth: {
    loaded: false,
    authenticated: false,
    workspace: null,
    username: null
  },
  adminEditingProductId: null,
  adminNotice: "",
  adminNoticeTone: "",
  adminCompletionNotice: "",
  adminCompletionNoticeTone: "",
  adminProductPublishNotices: {},
  adminSearch: {},
  adminSort: {
    products: "artist",
    artists: "name",
    collections: "sort",
    requests: "status",
    orders: "date",
    offers: "date",
    preview: "artist"
  }
};

function readCart() {
  try {
    const parsed = JSON.parse(localStorage.getItem("nixp-cart") || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.map((id) => String(id || "").trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function persistCart(cart = state.cart) {
  localStorage.setItem("nixp-cart", JSON.stringify(cart));
}

function syncPublicCartCount() {
  document.querySelectorAll("[data-cart-count]").forEach((element) => {
    element.textContent = String(state.cart.length);
  });
}

function checkoutCartFingerprint(cart = state.cart) {
  return [...cart].sort().join("|");
}

function readCheckoutSession() {
  try {
    const session = JSON.parse(localStorage.getItem(CHECKOUT_SESSION_STORAGE_KEY) || "null");
    if (!session?.orderId || !session?.cartFingerprint || !session?.createdAt) return null;
    if (Date.now() - Number(session.createdAt) > 2 * 60 * 60 * 1000) return null;
    return session;
  } catch {
    return null;
  }
}

function getCheckoutOrderToken() {
  const fingerprint = checkoutCartFingerprint();
  const existing = readCheckoutSession();
  if (existing?.cartFingerprint === fingerprint) {
    state.checkoutOrderToken = existing.orderId;
    state.checkoutOrderAccessToken = existing.customerAccessToken || "";
    return existing.orderId;
  }
  const orderId = createCheckoutOrderToken();
  state.checkoutOrderToken = orderId;
  state.checkoutOrderAccessToken = "";
  writeCheckoutSession({ orderId, cartFingerprint: fingerprint, createdAt: Date.now() });
  return orderId;
}

function rememberCheckoutOrderAccessToken(token) {
  const cleanToken = String(token || "").trim();
  if (!cleanToken || !state.checkoutOrderToken) return;
  const existing = readCheckoutSession();
  state.checkoutOrderAccessToken = cleanToken;
  writeCheckoutSession({
    orderId: state.checkoutOrderToken,
    cartFingerprint: checkoutCartFingerprint(),
    customerAccessToken: cleanToken,
    createdAt: existing?.createdAt || Date.now()
  });
}

function writeCheckoutSession(session) {
  localStorage.setItem(CHECKOUT_SESSION_STORAGE_KEY, JSON.stringify(session));
}

function clearCheckoutSession() {
  state.checkoutOrderToken = "";
  state.checkoutOrderAccessToken = "";
  localStorage.removeItem(CHECKOUT_SESSION_STORAGE_KEY);
}

function checkoutOrderStatusUrl() {
  const session = readCheckoutSession();
  const orderId = String(session?.orderId || "").trim();
  const token = String(session?.customerAccessToken || "").trim();
  if (!/^order-[A-Za-z0-9_-]{8,96}$/.test(orderId) || !/^[a-f0-9]{32,96}$/i.test(token)) return "";
  return `/order-status#order=${encodeURIComponent(orderId)}&token=${encodeURIComponent(token)}`;
}

function replaceCheckoutHistoryWithOrderStatus(statusUrl = "") {
  const candidate = checkoutOrderStatusUrl() || String(statusUrl || "").trim();
  if (!candidate) return false;
  try {
    const url = new URL(candidate, location.origin);
    if (url.origin !== location.origin || normalizePath(url.pathname) !== "/order-status" || !url.hash) return false;
    history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    return true;
  } catch {
    return false;
  }
}

function cartKey(productId, size = "") {
  const cleanId = String(productId || "").trim();
  const cleanSize = String(size || "").trim();
  return cleanSize ? `${cleanId}::${encodeURIComponent(cleanSize)}` : cleanId;
}

function parseCartKey(key) {
  const [productId, encodedSize = ""] = String(key || "").split("::");
  return {
    key: String(key || "").trim(),
    productId,
    size: encodedSize ? decodeURIComponent(encodedSize) : ""
  };
}

function cartItemQuantity(key) {
  return state.cart.filter((itemKey) => itemKey === key).length;
}

function setCartItemQuantity(key, quantity) {
  const cleanKey = String(key || "").trim();
  const cleanQuantity = Math.max(0, Math.floor(Number(quantity) || 0));
  state.cart = state.cart.filter((itemKey) => itemKey !== cleanKey);
  state.cart.push(...Array.from({ length: cleanQuantity }, () => cleanKey));
  state.checkoutShippingQuote = null;
  clearCheckoutSession();
  persistCart();
}

function createCheckoutOrderToken() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

const homeCollectionOptions = [
  ["recent-releases", "Recent Releases"],
  ["nixp-selection", "NIXP Selection"],
  ["back-in-stock", "Back in Stock"],
  ["limited-pressing", "Limited Pressing"],
  ["private-collection", "Private Collection"]
];

const indonesiaRegionByCode = new Map(indonesiaRegencies.map((region) => [region.code, region]));

function checkoutCityOptions(regions = indonesiaRegencies) {
  const byProvince = new Map();
  for (const region of regions) {
    const cities = byProvince.get(region.province) || [];
    cities.push(region);
    byProvince.set(region.province, cities);
  }
  return [...byProvince.entries()]
    .map(
      ([province, cities]) =>
        `<optgroup label="${escapeAttr(province)}">${cities
          .map((region) => `<option value="${escapeAttr(region.code)}">${escapeHtml(region.city)}</option>`)
          .join("")}</optgroup>`
    )
    .join("");
}

const routes = {
  "/": homePage,
  "/records": recordsPage,
  "/objects": categoryPage("Objects", "Objects", "Objects and editions made for rooms, shelves, and listening rituals."),
  "/apparel": () => apparelPage(),
  "/accessories": () => apparelPage("Accessories"),
  "/accesories": () => apparelPage("Accessories"),
  "/publishing": () => publishingPage(),
  "/artists": artistsPage,
  "/labels": labelsPage,
  "/blog": blogPage,
  "/request-item": requestItemPage,
  "/make-an-offer": makeOfferPage,
  "/about": aboutPage,
  "/store": storePageMarkup,
  "/contact": contactPage,
  "/shipping-returns": shippingReturnsPage,
  "/international-order": internationalOrderPage,
  "/terms-of-use": termsOfUsePage,
  "/privacy": privacyPolicyPage,
  "/cart": cartPage,
  "/order-status": customerOrderStatusPage,
  "/login": loginPage,
  "/finance": cashflowPage,
  "/finance/cashflow": cashflowPage,
  "/admin": adminDashboardPage,
  "/admin/editor": adminEditorPage,
  "/admin/products": adminProductsPage,
  "/admin/media": adminMediaPage,
  "/admin/artists": adminArtistsPage,
  "/admin/collections": adminCollectionsPage,
  "/admin/requests": adminRequestsPage,
  "/admin/inventory": inventoryPage,
  "/admin/orders": ordersPage,
  "/admin/shipping": adminShippingPage,
  "/admin/cashflow": cashflowPage,
  "/admin/reports": reportsPage,
  "/admin/preview": adminPreviewPage
};

async function render({ preserveScroll = false, scrollToTop = false } = {}) {
  const requestId = ++renderRequestId;
  const previousScrollTop = preserveScroll ? window.scrollY : 0;
  let path = normalizePath(location.pathname);
  await loadAuthSession();
  const legacyProduct = path.startsWith("/product/")
    ? adminStore.getProduct(decodeRoutePart(path.replace("/product/", "")), { includeDrafts: true })
    : null;
  if (legacyProduct) {
    const canonicalPath = publicProductPath(legacyProduct);
    if (canonicalPath !== path) {
      history.replaceState({}, "", canonicalPath);
      path = canonicalPath;
    }
  }
  const requiredWorkspace = workspaceForPath(path);
  const view =
    requiredWorkspace && !isWorkspaceRuntime(requiredWorkspace)
      ? privateWorkspacePage
      : requiredWorkspace && !hasWorkspaceAccess(requiredWorkspace)
        ? () => loginPage(requiredWorkspace, path)
        : path.startsWith("/product/") || parsePublicProductPath(path)
          ? productDetailPage
          : path.startsWith("/admin/preview/product/")
            ? previewProductDetailPage
            : path.startsWith("/artists/")
              ? artistProductsPage
              : path.startsWith("/labels/")
                ? labelProductsPage
              : routes[path] || notFoundPage;
  let content = "";
  try {
    content = await view(path);
  } catch (error) {
    content = routeErrorPage(requiredWorkspace, error);
  }
  if (requestId !== renderRequestId) return;
  const isLoginView = path === "/login" || (requiredWorkspace && !hasWorkspaceAccess(requiredWorkspace));
  document.body.classList.toggle("page-lock", Boolean(isLoginView));
  document.body.classList.toggle("login-lock", isLoginView);
  document.body.classList.toggle("preview-lock", path === "/admin/preview");
  const [drawerMarkup, searchMarkup] = await Promise.all([cartDrawer(), searchOverlay()]);
  const markup = shell(content, path, state.cart.length, drawerMarkup, searchMarkup);
  if (requestId !== renderRequestId) return;
  updateDocumentTitle(path);
  const commit = () => {
    app.innerHTML = markup;
    applyDynamicInlineStyles(app);
    bindEvents();
  };
  const privateRoute = Boolean(requiredWorkspace);
  let commitDone = Promise.resolve();
  if (document.startViewTransition && !privateRoute) {
    const transition = document.startViewTransition(commit);
    commitDone = transition.updateCallbackDone || transition.ready || Promise.resolve();
  } else if (privateRoute) {
    commit();
  } else {
    app.classList.add("is-rendering");
    commit();
    requestAnimationFrame(() => app.classList.remove("is-rendering"));
  }
  await commitDone.catch(() => {});
  if (requestId !== renderRequestId) return;
  if (preserveScroll) window.scrollTo({ top: previousScrollTop, behavior: "auto" });
  else if (scrollToTop) window.scrollTo({ top: 0, behavior: "auto" });
  setupAdminOrdersLiveRefresh(path);
  trackCurrentPageView();
  syncCheckoutEntry();
  syncPaidPurchase();
}

function updateDocumentTitle(path) {
  if (path.startsWith("/product/") || parsePublicProductPath(path)) {
    const product = findProductForPublicPath(path);
    document.title = product ? `${product.artist} - ${product.title} | NIXP` : "NIXP";
    return;
  }
  if (path.startsWith("/artists/")) {
    const artist = decodeRoutePart(path.replace("/artists/", "")).replace(/-/g, " ");
    document.title = `${artist.replace(/\b\w/g, (letter) => letter.toUpperCase())} | NIXP`;
    return;
  }
  if (path.startsWith("/labels/")) {
    const requested = decodeRoutePart(path.replace("/labels/", ""));
    const label = labelEntries(adminStore.listProducts()).find((entry) => entry.slug === labelSlug(requested));
    document.title = label ? `${label.name} | Labels | NIXP` : "Labels | NIXP";
    return;
  }
  const titles = {
    "/": "NIXP",
    "/records": "Records | NIXP",
    "/objects": "Objects | NIXP",
    "/apparel": "Apparel | NIXP",
    "/accessories": "Accessories | NIXP",
    "/accesories": "Accessories | NIXP",
    "/publishing": "Publishing | NIXP",
    "/artists": "Artists | NIXP",
    "/labels": "Labels | NIXP",
    "/blog": "Blog | NIXP",
    "/request-item": "Request Item | NIXP",
    "/make-an-offer": "Make an Offer | NIXP",
    "/about": "About | NIXP",
    "/store": "Store | NIXP",
    "/contact": "Contact | NIXP",
    "/cart": "Cart | NIXP"
  };
  document.title = titles[path] || (path.startsWith("/admin") ? "Admin | NIXP" : path.startsWith("/finance") ? "Finance | NIXP" : "NIXP");
}

function routeErrorPage(workspace, error) {
  const title = workspace ? "Workspace Could Not Load" : "Page Could Not Load";
  const message = error instanceof Error ? error.message : "Please refresh and try again.";
  return `
    ${workspace ? adminHero(title, "The route opened, but one section could not finish loading.") : ""}
    <section class="section">
      <div class="admin-panel admin-section-error">
        <div class="admin-panel-head">
          <h2>${escapeHtml(title)}</h2>
        </div>
        <p class="admin-form-note" data-tone="error">${escapeHtml(message)}</p>
      </div>
    </section>
  `;
}

async function loadAuthSession({ force = false } = {}) {
  if (state.auth.loaded && !force) return state.auth;
  if (!isLocalEditorHost() && !workspaceForHost()) {
    state.auth = { loaded: true, authenticated: false, workspace: null, username: null };
    return state.auth;
  }
  try {
    const response = await fetch("/api/auth/session", { cache: "no-store" });
    state.auth = { loaded: true, ...(await response.json()) };
  } catch {
    state.auth = { loaded: true, authenticated: false, workspace: null, username: null };
  }
  return state.auth;
}

function workspaceForPath(path) {
  if (path.startsWith("/finance") || path === "/admin/cashflow") return "finance";
  if (path.startsWith("/admin")) return "admin";
  return null;
}

function workspaceForHost() {
  const host = location.hostname.toLowerCase();
  if (host === "admin.nix-p.com") return "admin";
  if (host === "finance.nix-p.com") return "finance";
  return null;
}

function isWorkspaceRuntime(workspace) {
  return isLocalEditorHost() || workspaceForHost() === workspace;
}

function hasWorkspaceAccess(workspace) {
  return state.auth.authenticated && state.auth.workspace === workspace;
}

function isLocalEditorHost() {
  return ["localhost", "127.0.0.1", ""].includes(location.hostname);
}

function normalizePath(path) {
  const value = String(path || "/");
  const withLeadingSlash = value.startsWith("/") ? value : `/${value}`;
  return withLeadingSlash.replace(/\/+$/, "") || "/";
}

function decodeRoutePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function findProductForPublicPath(path, { includeDrafts = true } = {}) {
  if (path.startsWith("/product/")) {
    return adminStore.getProduct(decodeRoutePart(path.replace("/product/", "")), { includeDrafts });
  }
  const parsed = parsePublicProductPath(path);
  if (!parsed) return null;
  return adminStore
    .listProducts({ includeDrafts })
    .find((product) => publicCategoryPath(product) === parsed.categoryPath && publicProductSlug(product) === parsed.slug);
}

async function homePage() {
  const products = await catalogService.listProducts();
  const selectedCollection = homeCollectionOptions.some(([id]) => id === state.homeCollectionFilter)
    ? state.homeCollectionFilter
    : homeCollectionOptions[0][0];
  const collectionProducts = products
    .filter((product) => homeCollectionMatch(product, selectedCollection))
    .sort(["recent-releases", "limited-pressing"].includes(selectedCollection) ? recentReleaseSortComparator : homeSlideSortComparator);
  const featured = collectionProducts.filter((product) => product.image && !product.image.includes("nixp-product-example"));
  const slides = featured.length ? featured : products;
  const loopSlides = [...slides, ...slides];
  return `
    <section class="home-slider" aria-label="Product slider">
      <div class="home-collections" role="group" aria-label="Home collections">
        ${homeCollectionOptions
          .map(
            ([id, label]) => `
              <button class="home-collection-button ${selectedCollection === id ? "is-active" : ""}" type="button" data-home-collection="${id}" aria-pressed="${selectedCollection === id}">
                ${label}
              </button>
            `
          )
          .join("")}
      </div>
      <div class="slider-viewport" data-home-slider-viewport aria-roledescription="carousel" aria-label="Automatic product slider. Drag or swipe to browse.">
        ${
          featured.length || selectedCollection !== "private-collection"
            ? `<div class="slider-track" data-home-slider-track>
                ${loopSlides
                  .map(
                    (product) => {
                      const soldOut = totalProductStock(product) <= 0;
                      return `
                      <article class="slide ${soldOut ? "is-sold-out" : ""}">
                        <a href="${publicProductPath(product)}" data-link data-product-link data-product-id="${escapeAttr(product.id)}">
                          <figure class="product-art slide-art ${soldOut ? "is-sold-out" : ""}">
                            <img src="${product.image}" alt="${product.title}" />
                            ${soldOut ? `<span class="sold-out-label">Sold out</span>` : ""}
                          </figure>
                          <div class="slide-caption">
                            <strong>${product.artist}</strong>
                            <em>${product.title}</em>
                          </div>
                        </a>
                      </article>
                    `;
                    }
                  )
                  .join("")}
              </div>`
            : `<div class="home-slider-empty"><span>Private Collection</span><strong>Open for future bid-only pieces.</strong></div>`
        }
      </div>
      ${
        featured.length || selectedCollection !== "private-collection"
          ? `<div class="slider-scrollbar" aria-label="Catalogue navigation">
              <button class="slider-scroll-button" type="button" aria-label="Previous catalogue items" data-home-slider-previous>&larr;</button>
              <div class="slider-scroll-rail" data-home-slider-control role="slider" aria-label="Browse catalogue" aria-valuemin="0" aria-valuemax="1000" aria-valuenow="0" tabindex="0">
                <span class="slider-scroll-thumb" data-home-slider-thumb></span>
              </div>
              <button class="slider-scroll-button" type="button" aria-label="Next catalogue items" data-home-slider-next>&rarr;</button>
            </div>`
          : ""
      }
    </section>
    ${homeApparelMarkup(products)}
  `;
}

function homeCollectionMatch(product, collectionId) {
  if (collectionId === "recent-releases") {
    return isRecentReleaseProduct(product);
  }
  if (collectionId === "limited-pressing") {
    return isLimitedPressingProduct(product);
  }
  if (collectionId === "private-collection") {
    return product.open_to_offers === true;
  }
  return Array.isArray(product.homeCollections) && product.homeCollections.includes(collectionId);
}

function homeSlideSortComparator(a, b) {
  const sortA = hasHomeSlideSort(a) ? Number(a.homeSlideSort) : 9999;
  const sortB = hasHomeSlideSort(b) ? Number(b.homeSlideSort) : 9999;
  return sortA - sortB || String(a.artist || "").localeCompare(String(b.artist || ""));
}

function hasHomeSlideSort(product) {
  return product.homeSlideSort !== null && product.homeSlideSort !== undefined && product.homeSlideSort !== "" && Number.isFinite(Number(product.homeSlideSort));
}

async function recordsPage() {
  const { recordsPageMarkup } = await import("./components/recordsPage.js");
  const searchParams = new URLSearchParams(location.search);
  const labelFilter = searchParams.get("label") || "";
  const artistTagFilter = searchParams.get("artistTag") || "";
  const artistInitialFilter = validRecordArtistInitial(searchParams.get("letter"));
  const availableArtistNames = inventoryArtistNames(await catalogService.listProducts());
  const records = (await catalogService.listRecords(state.recordsFilter, labelFilter))
    .filter((product) =>
      artistTagFilter ? productRelatedArtists(product).some((artist) => artist.toLowerCase() === artistTagFilter.toLowerCase()) : true
    )
    .filter((product) => !artistInitialFilter || recordArtistInitial(product.artist) === artistInitialFilter);
  records.sort(recordSortComparator(state.recordsSort));
  return recordsPageMarkup({
    records,
    recordsFilter: state.recordsFilter,
    recordsSort: state.recordsSort,
    artistInitialFilter,
    labelFilter,
    artistTagFilter,
    availableArtistNames
  });
}

function categoryPage(category, title, text) {
  return async () => {
    const items = await catalogService.listProductsByCategory(category);
    return catalogGridPageMarkup(items);
  };
}

async function apparelPage(filter = state.apparelFilter) {
  const activeFilter = filter || "All Apparel";
  const apparel = await catalogService.listApparel(activeFilter, state.apparelCollection);
  return apparelPageMarkup(apparel, activeFilter, state.apparelCollection);
}

async function productDetailPage(path) {
  const parsed = parsePublicProductPath(path);
  const product = path.startsWith("/product/")
    ? await catalogService.getProduct(decodeRoutePart(path.replace("/product/", "")))
    : parsed
      ? await catalogService.getProductByPublicSlug(parsed.categoryPath, parsed.slug)
      : null;
  if (!product) return notFoundPage();
  return productDetailMarkup(product);
}

async function productDetailMarkup(product) {
  const displayHeading = productDisplayHeading(product);
  const allProducts = await catalogService.listProducts();
  const availableArtistNames = inventoryArtistNames(allProducts);
  const related = product.category === "Records" ? recommendedProducts(product, allProducts) : [];
  const displayFormat = recordDisplayFormat(product);
  const conditionLabel = product.condition || "Available";
  const isApparel = product.category === "Apparel";
  const isRecord = product.category === "Records";
  const hasRecordConditionDetails = needsRecordConditionDetails(product);
  const isSoldOut = !isPriceRequest(product) && totalProductStock(product) <= 0;
  const isOfferOnly = product.open_to_offers === true;
  const galleryImages = productImages(product);
  const isSizedProduct = (product.category === "Apparel" || product.category === "Objects") && product.sizes?.length;
  const rememberedSize = product.sizes?.find((size) => size.label === state.selectedSizes[product.id] && !isSizeSoldOut(size))?.label || "";
  const selectedSize = rememberedSize || (isApparel ? "" : product.sizes?.find((size) => !isSizeSoldOut(size))?.label || "");
  const priceReady = Number.isInteger(Number(product.price)) && Number(product.price) > 0;

  return `
    <section class="product-detail" data-product-id="${escapeAttr(product.id)}">
      <div class="detail-gallery">
        ${galleryImages
          .map(
            (image, index) => `
              <figure class="product-art product-art-large ${isApparel ? "product-art-apparel" : ""} ${isSoldOut ? "is-sold-out" : ""}">
                <img src="${image}" alt="${product.title}${galleryImages.length > 1 ? ` image ${index + 1}` : ""}" />
                ${isSoldOut ? `<span class="sold-out-label">Sold out</span>` : ""}
                ${imageCreditMarkup(product, image)}
              </figure>
            `
          )
          .join("")}
      </div>
      <aside class="detail-copy">
        <a class="back-link" href="/${publicCategoryPath(product)}" data-link>${product.category}</a>
        <p class="eyebrow">${escapeHtml(displayHeading.eyebrow)}</p>
        <h1>${escapeHtml(displayHeading.heading)}</h1>
        <div class="detail-price">${isPriceRequest(product) ? "Price on request" : isOfferOnly ? "Private Collection / Offer Only" : priceReady ? money.format(product.price) : "Price pending"}</div>
        <p class="product-description">${escapeHtml(product.description || "").replaceAll("\n", "<br />")}</p>
        ${productReviewMarkup(product)}
        ${
          isSizedProduct ? sizePickerMarkup(product, selectedSize) : ""
        }
        <div class="detail-actions">
          ${isPriceRequest(product) ? priceRequestActions(product) : isOfferOnly
            ? `<a class="button button-dark" href="/make-an-offer?product=${encodeURIComponent(product.id)}" data-link data-offer-product="${escapeAttr(product.id)}" ${isSoldOut ? "aria-disabled=\"true\" tabindex=\"-1\"" : ""}>${isSoldOut ? "Sold out" : "Make an Offer"}</a>`
            : `<button class="button button-dark" type="button" data-add-cart="${product.id}" ${isSoldOut || !priceReady || (requiresApparelSize(product) && !selectedSize) ? "disabled" : ""}>${isSoldOut ? "Sold out" : !priceReady ? "Unavailable" : requiresApparelSize(product) && !selectedSize ? (isSizedProduct ? "Select a size" : "Sizes unavailable") : "Add to cart"}</button>
               <a class="button button-outline" href="/request-item" data-link>Request similar</a>`}
        </div>
        <dl class="detail-list">
          ${
            isApparel
              ? apparelDetailMarkup(product)
              : isRecord
                ? `<div><dt>Format</dt><dd>${escapeHtml(displayFormat)}</dd></div>
                 <div><dt>Condition</dt><dd>${escapeHtml(conditionLabel)}</dd></div>
                 <div><dt>Edition</dt><dd>${escapeHtml(product.edition || "Not specified")}</dd></div>
                 <div><dt>Label</dt><dd>${recordLabelMarkup(product)}</dd></div>
                 <div><dt>Year</dt><dd>${product.year}</dd></div>
                 <div><dt>Catalog number</dt><dd>${escapeHtml(recordMetadataValue(product, "catalogNumber") || "Not specified")}</dd></div>
                 <div><dt>Barcode</dt><dd>${escapeHtml(recordMetadataValue(product, "barcode") || "Not specified")}</dd></div>
                 ${
                   hasRecordConditionDetails
                     ? `<div><dt>Media condition</dt><dd>${escapeHtml(recordConditionDisplayValue(product, "media") || "Not specified")}</dd></div>
                        <div><dt>Sleeve condition</dt><dd>${escapeHtml(recordConditionDisplayValue(product, "sleeve") || "Not specified")}</dd></div>`
                     : ""
                 }
                 <div><dt>Notes</dt><dd>${productNotesMarkup(product)}</dd></div>`
                : `<div><dt>Format</dt><dd>${escapeHtml(displayFormat)}</dd></div>
                   ${financeItemMetadataMarkup(product)}
                   <div><dt>Label</dt><dd>${escapeHtml(product.label || "-")}</dd></div>
                   <div><dt>Year</dt><dd>${product.year}</dd></div>
                   ${["NXP-2026-PUB-001", "NXP-2026-PUB-002"].includes(String(product.sku || "").trim().toUpperCase()) ? "" : `<div><dt>Notes</dt><dd>${productNotesMarkup(product)}</dd></div>`}`
          }
        </dl>
        ${recordRelatedArtistsMarkup(product, availableArtistNames)}
      </aside>
    </section>
    ${
      related.length
        ? `<section class="section shop-section">${productGrid(related, { availableArtistNames })}</section>`
        : ""
    }
  `;
}

function productNotesMarkup(product = {}) {
  return escapeHtml(recordNotes(product).join(" / "));
}

async function publishingPage(filter = state.publishingFilter) {
  const activeFilter = filter || "All";
  const items = await catalogService.listPublishing(activeFilter);
  return publishingPageMarkup(items, activeFilter);
}

function financeItemMetadataMarkup(product = {}) {
  const metadata = product.financeMetadata || product.raw?.financeMetadata || {};
  const item = String(product.raw?.financeItemType || product.format || "").trim();
  const rows = item === "Poster"
    ? [["Dimensions", metadata.dimensions], ["Print details", metadata.printDetails]]
    : product.category === "Objects"
      ? [["Object type", metadata.objectType], ["Material", metadata.objectMaterial], ["Finish / color", metadata.objectFinish], ["Dimensions", metadata.objectDimensions], ["Product weight", metadata.objectWeight], ["Availability", metadata.objectAvailability], ["Production lead time", metadata.objectLeadTime], ["Load capacity", metadata.objectLoadCapacity], ["Care / safety", metadata.objectCare]]
    : ["Book", "Zine", "Magazine"].includes(item)
      ? [["Publisher", metadata.publisher], ["ISBN / ISSN", metadata.isbn], ["Pages", metadata.pages], ["Binding", metadata.binding], ["Language", metadata.language]]
      : [];
  return rows
    .filter(([, value]) => String(value || "").trim())
    .map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`)
    .join("");
}

function applyDynamicInlineStyles(root) {
  root.querySelectorAll("[data-inline-width]").forEach((node) => {
    const width = Math.max(0, Math.min(100, Number(node.dataset.inlineWidth) || 0));
    node.style.width = `${width}%`;
  });
}

async function artistsPage() {
  return artistDirectoryMarkup(await catalogService.listArtists());
}

async function artistProductsPage(path) {
  const requestedArtist = decodeRoutePart(path.replace("/artists/", ""));
  const allProducts = await catalogService.listProducts();
  const artistNames = await catalogService.listArtists();
  const artist = artistNames.find((name) => artistSlug(name) === artistSlug(requestedArtist));
  if (!artist) return notFoundPage();
  const products = artist
    ? allProducts.filter((product) =>
        ["Records", "Apparel"].includes(product.category) &&
        productArtistCreditNames(product).some((name) => artistIdentityKey(name) === artistIdentityKey(artist))
      )
    : [];
  const availableArtistNames = inventoryArtistNames(allProducts);
  return `
    <section class="section shop-section artist-products">
      <div class="toolbar artist-toolbar">
        <a class="back-link" href="/artists" data-link>Artists</a>
        <span>${artist}</span>
      </div>
      ${productGrid(products, { availableArtistNames })}
    </section>
  `;
}

async function labelsPage() {
  return labelsPageMarkup(await catalogService.listLabels());
}

async function labelProductsPage(path) {
  const requested = decodeRoutePart(path.replace("/labels/", ""));
  const labels = await catalogService.listLabels();
  const label = labels.find((entry) => entry.slug === labelSlug(requested));
  if (!label) return notFoundPage();
  const products = await catalogService.listProductsByLabel(label.slug);
  const availableArtistNames = inventoryArtistNames(await catalogService.listProducts());
  return labelProductsPageMarkup(label, products, { availableArtistNames });
}

async function makeOfferPage() {
  const productId = new URLSearchParams(location.search).get("product") || "";
  const product = productId ? await catalogService.getProduct(productId) : null;
  if (!product || product.open_to_offers !== true) return notFoundPage();
  return `
    <section class="section form-layout offer-page">
      <form class="request-form offer-form" data-offer-form data-product-id="${escapeAttr(product.id)}">
        <p class="eyebrow">Private Collection</p>
        <h1>Make an Offer</h1>
        <p class="form-intro"><strong>${escapeHtml(product.artist)} / ${escapeHtml(product.title)}</strong><br>Submit your offer in whole rupiah. NIXP will review it before confirming availability.</p>
        <label>Name<input name="name" required autocomplete="name" /></label>
        <label>Email<input name="email" type="email" required autocomplete="email" /></label>
        <label>Mobile phone<input name="mobilePhone" type="tel" required autocomplete="tel" /></label>
        <label>Offer amount (Rp)<input name="offerAmount" type="text" inputmode="numeric" pattern="[0-9]+" autocomplete="off" required data-whole-rupiah-offer data-minimum-acceptable-offer="${escapeAttr(product.minimumAcceptableOffer)}" /></label>
        <input class="request-honeypot" name="company" tabindex="-1" autocomplete="off" aria-hidden="true" />
        <button class="button button-dark" type="submit" data-offer-submit disabled>Submit Offer</button>
        <p class="form-message" data-offer-message aria-live="polite"></p>
      </form>
      <aside class="status-panel">
        <p class="eyebrow">How it works</p>
        <p>NIXP will review your offer and contact you by email to confirm whether it is accepted.</p>
        <a class="button button-outline" href="${publicProductPath(product)}" data-link>Back to item</a>
      </aside>
    </section>
  `;
}

function blogPage() {
  return `
    <section class="section editorial-page blog-page">
      <div class="editorial-shell">
        <h1>Blog</h1>
        <p class="empty-state">No journal entries are published at the moment.</p>
      </div>
    </section>
  `;
}

async function requestItemPage() {
  return `
    <section class="section form-layout">
      <form class="request-form" data-request-form>
        <label>Artist Name:<input name="artistName" required /></label>
        <label>Title / Item Name:<input name="itemName" required /></label>
        <label>Format:
          <select name="format" required>
            ${["Vinyl", "CD", "Cassette", "Book", "Magazine", "Object", "Apparel", "Other"]
              .map((format) => `<option>${format}</option>`)
              .join("")}
          </select>
        </label>
        <label>Email:<input name="email" type="email" autocomplete="email" required /></label>
        <label>WhatsApp:<input name="whatsapp" /></label>
        <label>Notes:<textarea name="notes" rows="5"></textarea></label>
        <input class="request-honeypot" name="company" tabindex="-1" autocomplete="off" aria-hidden="true" />
        <button class="button button-dark" type="submit">Submit request</button>
        ${state.requestNotice ? `<p class="form-message ${state.requestNoticeTone === "error" ? "is-error" : "is-success"}">${escapeHtml(state.requestNotice)}</p>` : ""}
      </form>
      <aside class="status-panel">
        <p class="eyebrow">Looking for something?</p>
        <h2>Tell us what you want us to find.</h2>
        <p>Share the artist, title, and format. We will check availability and contact you using the details above.</p>
        <p>Your request is handled privately and is not displayed publicly.</p>
      </aside>
    </section>
  `;
}

function aboutPage() {
  return `
    <section class="section editorial-page about-page">
      <div class="editorial-shell">
        <h1>About</h1>
        <div class="editorial-copy">
          <p>NIXP is an extension of Nix Powell, built around a growing catalogue of records, tapes, discs, printed matter, and objects selected through personal taste, research, and repeat listening.</p>
          <p>The focus moves across experimental music, heavy music, electronic music, contemporary composition, independent publishing, and their surrounding edges.</p>
          <p>Currently based online. Our physical store will open at ${NIXP_ADDRESS} in late 2026.</p>
        </div>
      </div>
    </section>
  `;
}

function contactPage() {
  return `
    <section class="section editorial-page contact-page">
      <div class="editorial-shell">
        <h1>Contact</h1>
        <div class="editorial-copy contact-copy">
          <address>${NIXP_ADDRESS}</address>
          <p><a href="https://wa.me/6282122876289">+628 2122 8762 89</a><br><a href="mailto:contact@nix-p.com">contact@nix-p.com</a></p>
        </div>
      </div>
    </section>
  `;
}

function shippingReturnsPage() {
  return `
    <section class="section editorial-page">
      <div class="editorial-shell">
        <h1>Shipping & Returns</h1>
        <div class="editorial-copy">${shippingReturnsContent}</div>
      </div>
    </section>
  `;
}

function internationalOrderPage() {
  return `
    <section class="section editorial-page contact-page">
      <div class="editorial-shell">
        <h1>International Orders</h1>
        <div class="editorial-copy contact-copy">
          <p>Online checkout is currently available for delivery within Indonesia only. For an international order, contact NIXP directly with the item name, your destination country, and postal code.</p>
          <p><a href="mailto:contact@nix-p.com?subject=International%20order%20enquiry">contact@nix-p.com</a><br><a href="https://wa.me/6282122876289?text=Hello%20NIXP%2C%20I%20would%20like%20to%20arrange%20an%20international%20order.">WhatsApp NIXP</a></p>
        </div>
      </div>
    </section>
  `;
}

function termsOfUsePage() {
  return `
    <section class="section editorial-page terms-page">
      <div class="editorial-shell terms-shell">
        <h1>Terms of Use</h1>
        ${termsOfUseContent}
      </div>
    </section>
  `;
}

async function cartPage() {
  const { rows, total } = await cartSummary();
  const checkoutPayload = checkoutEventPayload(rows);
  if (rows.some((row) => row.missingSize)) {
    return `<section class="section cart-view"><h1>Choose a size</h1>${rows.filter((row) => row.missingSize).map((row) => `<p>${escapeHtml(row.product.title)}: <a href="${escapeAttr(publicProductPath(row.product))}" data-link>Choose a size on the product page</a>, then remove the previous item from your cart.</p><button class="button" type="button" data-remove-cart="${escapeAttr(row.id)}">Remove previous item</button>`).join("")}</section>`;
  }
  return `
    <section class="section cart-view">
      ${
        rows.length
          ? `
            <div class="checkout-layout">
              <div class="checkout-main">
                <aside class="checkout-assurance" aria-label="Checkout details">
                  <p><strong>One-hour reservation</strong><span>Stock is held for one hour after checkout, then released automatically when payment is not completed.</span></p>
                  <p><strong>Delivery quote before payment</strong><span>JNE and GoSend delivery costs are confirmed from your address before payment opens. The final total always includes items and shipping.</span></p>
                </aside>
                <form class="checkout-form" data-checkout-form ${checkoutPayload ? `data-meta-checkout="${escapeAttr(JSON.stringify(checkoutPayload))}"` : ""}>
                  <h2>Contact</h2>
                  <div class="admin-form-grid">
                    <label>Name<input name="name" required autocomplete="name" /></label>
                    <label>Email<input name="email" type="email" required autocomplete="email" placeholder="name@email.com" /></label>
                    <label>WhatsApp<input name="whatsapp" required autocomplete="tel" inputmode="tel" /></label>
                    <label class="admin-form-span">Notes<textarea name="notes" rows="3" placeholder="Delivery, pickup, or payment notes"></textarea></label>
                  </div>
                  <h2>Delivery or pickup</h2>
                  <div class="admin-form-grid">
                    <label>Receive your order
                      <select name="fulfillment" data-checkout-fulfillment>
                        <option value="delivery">Delivery</option>
                        <option value="pickup">Store Pickup (Free)</option>
                      </select>
                    </label>
                    <label data-checkout-courier-field>Courier
                      <select name="shippingMethod" required data-checkout-shipping-method>
                        <option value="JNE">JNE</option>
                        <option value="GoSend Manual">GoSend Manual (Jakarta Area Only)</option>
                        <option value="Store Pickup" hidden>Store Pickup</option>
                      </select>
                    </label>
                    <label data-checkout-address-field>Recipient<input name="shippingRecipient" required autocomplete="shipping name" /></label>
                    <label data-checkout-address-field>Recipient phone<input name="shippingPhone" required autocomplete="shipping tel" inputmode="tel" /></label>
                    <label class="admin-form-span" data-checkout-address-field>Address<input name="shippingAddress1" required autocomplete="shipping address-line1" /></label>
                    <label class="admin-form-span" data-checkout-address-field>Address details<input name="shippingAddress2" autocomplete="shipping address-line2" placeholder="Building, unit, or landmark (optional)" /></label>
                    <label class="admin-form-span checkout-location-search" data-checkout-address-field>Search city / province
                      <input type="search" data-checkout-city-search autocomplete="off" placeholder="Jakarta, Bandung, Bali, Yogya..." aria-label="Search city / province" aria-controls="checkout-city" />
                      <span class="checkout-city-results" data-checkout-city-results aria-live="polite"></span>
                    </label>
                    <label class="checkout-city-field" data-checkout-address-field>City / regency
                      <select id="checkout-city" name="shippingCity" required autocomplete="shipping address-level2" data-checkout-city>
                        <option value="" selected disabled>Select city or regency</option>
                        ${checkoutCityOptions()}
                      </select>
                    </label>
                    <label class="checkout-province-field" data-checkout-address-field>Province<input name="shippingProvince" required readonly autocomplete="shipping address-level1" data-checkout-province /></label>
                    <label class="checkout-district-field" data-checkout-address-field>District<input name="shippingDistrict" required autocomplete="shipping address-level3" /></label>
                    <label class="checkout-postal-code-field" data-checkout-address-field>Postal code<input name="shippingPostalCode" required autocomplete="shipping postal-code" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" /></label>
                    <label class="admin-form-span checkout-country-field" data-checkout-address-field>Country<input name="shippingCountry" value="Indonesia" readonly /></label>
                    <label class="admin-form-span" data-checkout-service-field hidden>Shipping service
                      <select name="shippingOption" data-checkout-shipping-option></select>
                    </label>
                    <div class="admin-form-span checkout-manual-contact" data-checkout-manual-contact hidden>
                      <div>
                        <strong>Arrange GoSend directly</strong>
                        <span>For eligible Jakarta deliveries, confirm the final delivery cost with NIXP before payment.</span>
                      </div>
                      <div class="checkout-manual-contact-actions">
                        <a class="button button-dark" href="https://wa.me/6282122876289?text=Hello%20NIXP%2C%20I%20would%20like%20to%20arrange%20a%20GoSend%20delivery." target="_blank" rel="noreferrer">WhatsApp NIXP</a>
                        <a class="button" href="mailto:contact@nix-p.com?subject=GoSend%20delivery%20enquiry">Email NIXP</a>
                      </div>
                    </div>
                    <a class="button checkout-international-order" href="/international-order" data-checkout-delivery-only data-link>Ordering from outside Indonesia?</a>
                  </div>
                  <div class="checkout-shipping-quote" data-checkout-shipping-quote aria-live="polite">
                    <strong>Shipping quote</strong>
                    <span>Select a city or regency to calculate the packed shipment and available service.</span>
                  </div>
                  <button class="button" type="button" data-checkout-shipping-retry hidden>Retry shipping calculation</button>
                  <div class="admin-form-actions">
                    <button class="button button-dark" type="submit" data-checkout-submit>Request delivery quote</button>
                    <p class="admin-form-note" data-admin-form-message aria-live="polite" data-tone="${escapeAttr(state.checkoutTone)}">${escapeHtml(state.checkoutMessage)}</p>
                  </div>
                </form>
              </div>
              <details class="checkout-summary" aria-label="Order summary" data-checkout-summary open>
                <summary class="checkout-summary-heading">
                  <span class="checkout-summary-title">Order summary</span>
                  <span class="checkout-summary-count">${rows.reduce((sum, row) => sum + row.quantity, 0)} item${rows.reduce((sum, row) => sum + row.quantity, 0) === 1 ? "" : "s"}</span>
                  <span class="checkout-summary-mobile-totals">
                    <small>Delivery</small><strong data-checkout-mobile-delivery-total>Pending</strong>
                    <small>Total</small><strong data-checkout-mobile-grand-total>${money.format(total)} + delivery</strong>
                  </span>
                </summary>
                <div class="checkout-summary-items">
                  ${rows
                    .map(
                      (row) => `
                        <article class="checkout-summary-item">
                          <img src="${escapeAttr(row.product.image || "")}" alt="${escapeAttr(row.product.title)}" />
                          <div class="checkout-summary-copy">
                            <span>${escapeHtml(row.product.artist)}</span>
                            <strong>${escapeHtml(row.product.title)}</strong>
                            ${row.size ? `<small>${escapeHtml(row.size)}</small>` : ""}
                            ${cartQuantityControl(row)}
                          </div>
                          <strong class="checkout-summary-price">${money.format(row.lineTotal)}</strong>
                        </article>
                      `
                    )
                    .join("")}
                </div>
                <div class="cart-total cart-totals checkout-summary-totals" aria-label="Order total">
                  <span>Items</span><strong>${money.format(total)}</strong>
                  <span>Delivery</span><em data-checkout-delivery-total>Calculated after city selection</em>
                  <span>Total at payment</span><strong data-checkout-grand-total>${money.format(total)} + delivery</strong>
                </div>
              </details>
            </div>
          `
          : `<p class="empty-state">Your cart is empty.</p>`
      }
    </section>
  `;
}

async function customerOrderStatusPage() {
  try {
    await establishCustomerOrderAccess();
    const response = await fetch("/api/order-status", { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Order status is unavailable.");
    const order = payload.order || {};
    const payment = payload.payment || {};
    const activeQuote = (payload.quotes || []).find((quote) => quote.status === "Sent") || (payload.quotes || [])[0];
    const paymentPending = order.paymentStatus === "Pending" && order.orderStatus === "Active";
    const pickup = order.shippingMethod === "Store Pickup";
    const quotePending = order.shippingStatus === "Awaiting Quote";
    const expiresAt = order.paymentExpiresAt ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(order.paymentExpiresAt)) : "";
    const paymentInstructions = orderPaymentInstructionsMarkup(payment.instructions, order.total);
    const pendingPaymentActions = [
      payment.resumeAvailable && payment.resumeUrl
        ? `<a class="button button-dark" href="${escapeAttr(payment.resumeUrl)}" referrerpolicy="no-referrer">Reopen QRIS / payment</a>`
        : payment.startAvailable ? `<button class="button button-dark" type="button" data-order-pay>Open secure payment</button>` : "",
      `<button class="button button-outline" type="button" data-order-status-refresh>Refresh status</button>`
    ].filter(Boolean).join("");
    const paymentRecoveryNote = payment.resumeUrl && !paymentInstructions
      ? `<p class="order-status-note">If the QR disappeared before you paid, reopen the same Midtrans session below. You do not need to place another order.</p>`
      : "";
    return `
      <section class="section order-status-page"${payment.purchase ? ` data-meta-purchase="${escapeAttr(JSON.stringify(payment.purchase))}"` : ""}>
        <div class="order-status-shell">
          <div class="order-status-heading">
            <p class="eyebrow">NIXP ORDER</p>
            <h1>${escapeHtml(order.reference || order.id)}</h1>
            <p>${quotePending ? "Delivery details received. NIXP is preparing your shipping quote." : paymentPending && payment.expired ? "The payment window for this order has ended. Contact NIXP for help before trying again." : paymentPending ? (pickup ? "Pay online to confirm your store pickup order." : "Your delivery quote is ready. Payment is secured through Midtrans.") : "This page reflects the latest verified order status."}</p>
            ${pickup && order.paymentStatus === "Paid" && order.fulfillmentStatus !== "Returned" ? order.fulfillmentStatus === "Fulfilled" ? "<p>Collected at the store.</p>" : `<p><strong>Store Pickup</strong><br>${escapeHtml(NIXP_ADDRESS)}<br>${order.fulfillmentStatus === "Ready for Pickup" ? "Your order is ready. Contact the store to arrange collection." : escapeHtml(PICKUP_INSTRUCTIONS)}</p><a class="button" href="${escapeAttr(pickupWhatsAppUrl(order.reference || order.id))}" target="_blank" rel="noreferrer">Contact store on WhatsApp</a>` : ""}
          </div>
          <div class="order-status-grid">
            <div class="order-status-lines">
              ${(order.items || []).map((item) => `<p><span>${escapeHtml([item.artist, item.title, item.size ? `/${item.size}` : ""].filter(Boolean).join(" "))} <small>x${item.quantity}</small></span><strong>${money.format(item.lineTotal || 0)}</strong></p>`).join("")}
              <p><span>Items</span><strong>${money.format(order.merchandiseTotal || 0)}</strong></p>
              <p><span>Shipping${activeQuote?.service ? ` / ${escapeHtml(activeQuote.service)}` : ""}</span><strong>${quotePending ? "Awaiting quote" : money.format(order.shippingTotal || 0)}</strong></p>
              <p class="order-status-total"><span>Total</span><strong>${quotePending ? "To be confirmed" : money.format(order.total || 0)}</strong></p>
            </div>
            <div class="order-status-meta">
              <p><span>Order</span><strong>${escapeHtml(order.orderStatus || "-")}</strong></p>
              <p><span>Payment</span><strong>${escapeHtml(order.paymentStatus || "-")}</strong></p>
              <p><span>Fulfillment</span><strong>${escapeHtml(order.fulfillmentStatus || "-")}</strong></p>
              <p><span>Delivery</span><strong>${pickup ? "Store Pickup" : escapeHtml(order.shippingStatus || "-")}${activeQuote?.eta ? ` / ${escapeHtml(activeQuote.eta)}` : ""}</strong></p>
              ${order.trackingNumber ? `<p><span>Tracking</span><strong>${escapeHtml(order.trackingNumber)}</strong></p>` : ""}
            </div>
          </div>
          ${paymentPending ? `<div class="order-status-payment"><p class="order-status-note">${payment.expired ? "This payment link has expired. Do not use an old QR code or transfer instruction." : `Payment reservation ends ${escapeHtml(expiresAt)}. NIXP only marks payment as paid after provider verification.`}</p>${paymentInstructions}${paymentRecoveryNote}<div class="order-status-actions">${pendingPaymentActions}</div>${orderPaymentSupportMarkup(order.reference || order.id)}<p class="order-status-message" data-order-status-message data-tone="${escapeAttr(state.orderStatusNoticeTone)}" aria-live="polite">${escapeHtml(state.orderStatusNotice)}</p></div>` : `<div class="order-status-actions"><button class="button button-outline" type="button" data-order-status-refresh>Refresh status</button><button class="button button-outline" type="button" data-order-return-cart>Back to cart</button></div><p class="order-status-message" data-order-status-message data-tone="${escapeAttr(state.orderStatusNoticeTone)}" aria-live="polite">${escapeHtml(state.orderStatusNotice)}</p>`}
        </div>
      </section>
    `;
  } catch (error) {
    return `<section class="section order-status-page"><div class="order-status-shell"><p class="eyebrow">NIXP ORDER</p><h1>Order unavailable</h1><p class="empty-state">${escapeHtml(error instanceof Error ? error.message : "Order status is unavailable.")}</p></div></section>`;
  }
}

async function cartSummary({ verifyPrices = true } = {}) {
  const products = await catalogService.listProducts();
  const counts = state.cart.reduce((map, key) => {
    map.set(key, (map.get(key) || 0) + 1);
    return map;
  }, new Map());
  const productIds = [...new Set([...counts.keys()].map((key) => parseCartKey(key).productId))];
  const serverPrices = verifyPrices ? await verifiedCartPrices(productIds) : [];
  const priceById = new Map(serverPrices.map((item) => [item.id, Number(item.price || 0)]));
  const rows = [...counts.entries()]
    .map(([key, requestedQuantity]) => {
      const parsed = parseCartKey(key);
      const product = products.find((item) => item.id === parsed.productId);
      const missingSize = Boolean(requiresApparelSize(product) && !parsed.size);
      const size = missingSize ? "" : parsed.size || defaultAvailableSize(product);
      const nextKey = size ? cartKey(parsed.productId, size) : parsed.productId;
      const price = priceById.has(parsed.productId) ? priceById.get(parsed.productId) : product?.price;
      const knownStock = missingSize ? totalProductStock(product) : productStock(product, size);
      // The first shell render must not discard a locally stored cart while the
      // public commerce snapshot is still being verified in the background.
      const stock = verifyPrices ? knownStock : Math.max(requestedQuantity, knownStock);
      const quantity = verifyPrices ? Math.min(requestedQuantity, stock) : requestedQuantity;
      return product
        ? {
            id: nextKey,
            productId: parsed.productId,
            product: { ...product, price },
            size,
            missingSize,
            stock,
            quantity,
            lineTotal: price * quantity
          }
        : null;
    })
    .filter((row) => row && row.quantity > 0);
  const nextCart = rows.flatMap((row) => Array.from({ length: row.quantity }, () => row.id));
  if (verifyPrices && nextCart.join("|") !== state.cart.join("|")) {
    state.cart = nextCart;
    clearCheckoutSession();
    persistCart();
  }
  return {
    rows,
    total: rows.reduce((sum, row) => sum + row.lineTotal, 0)
  };
}

async function verifiedCartPrices(productIds) {
  if (!productIds.length) return [];

  const now = Date.now();
  const missingIds = productIds.filter((id) => !priceCache.prices.has(id) || priceCache.expiresAt <= now);
  if (missingIds.length) {
    const verified = await adminStore.verifyPrices(missingIds);
    for (const item of verified) priceCache.prices.set(item.id, Number(item.price || 0));
    priceCache.expiresAt = now + 15_000;
  }

  return productIds
    .filter((id) => priceCache.prices.has(id))
    .map((id) => ({ id, price: priceCache.prices.get(id) }));
}

function cartQuantityControl(row) {
  const max = Math.max(0, Number(row.stock || 0));
  const decreaseDisabled = row.quantity <= 1 ? "disabled" : "";
  const increaseDisabled = row.quantity >= max ? "disabled" : "";
  return `
    <div class="cart-quantity" aria-label="Quantity for ${escapeAttr(row.product.title)}${row.size ? ` size ${escapeAttr(row.size)}` : ""}">
      <button type="button" data-cart-quantity-step="${escapeAttr(row.id)}" data-delta="-1" ${decreaseDisabled}>-</button>
      <input type="number" min="1" max="${max}" value="${row.quantity}" data-cart-quantity="${escapeAttr(row.id)}" aria-label="Quantity" />
      <button type="button" data-cart-quantity-step="${escapeAttr(row.id)}" data-delta="1" ${increaseDisabled}>+</button>
      <small>${max} available</small>
    </div>
  `;
}

async function cartDrawer() {
  const { rows, total } = await cartSummary({ verifyPrices: false });
  return `
    <div class="cart-overlay ${state.cartOpen ? "is-open" : ""}" data-cart-overlay>
      <button class="cart-backdrop" type="button" aria-label="Close cart" data-cart-close></button>
      <aside class="cart-drawer" aria-label="Cart">
        <div class="drawer-head">
          <h2>Cart</h2>
          <button type="button" aria-label="Close cart" data-cart-close>Close</button>
        </div>
        <div class="drawer-lines">
          ${
            rows.length
              ? rows
                  .map(
                    (row) => `
                      <article class="drawer-line">
                        <img class="drawer-thumb" src="${row.product.image}" alt="${row.product.title}" />
                        <div>
                          <strong>${row.product.title}</strong>
                          <span>${row.product.format} / ${row.product.artist}${row.size ? ` / ${escapeHtml(row.size)}` : ""}</span>
                          ${row.missingSize ? "<small>Size not selected</small>" : ""}
                          <small>${row.quantity} x ${money.format(row.product.price)}</small>
                          ${cartQuantityControl(row)}
                        </div>
                        <button type="button" aria-label="Remove ${row.product.title}" data-remove-cart="${row.id}">Remove</button>
                      </article>
                    `
                  )
                  .join("")
              : `<p class="empty-state">Cart empty ;(</p>`
          }
        </div>
        <div class="drawer-foot">
          <div class="cart-total"><span>Subtotal</span><strong>${money.format(total)}</strong></div>
          <a class="button button-dark" href="/cart" data-link data-cart-checkout>Checkout</a>
        </div>
      </aside>
    </div>
  `;
}

async function searchOverlay() {
  const [products, artists] = await Promise.all([catalogService.listProducts(), catalogService.listArtists()]);
  const suggestions = [
    ...products.map((product) => ({
      type: product.category,
      title: product.title,
      meta: `${product.artist} / ${product.displayFormat || product.format}${product.label ? ` / ${product.label}` : ""}`,
      href: publicProductPath(product)
    })),
    ...artists.map((artist) => ({
      type: "Artist",
      title: artist,
      meta: "Artist index",
      href: `/artists/${encodeURIComponent(artist)}`
    }))
  ];

  return `
    <div class="search-overlay ${state.searchOpen ? "is-open" : ""}" data-search-overlay>
      <button class="search-backdrop" type="button" aria-label="Close search" data-search-close></button>
      <aside class="search-panel" aria-label="Search">
        <div class="search-head">
          <label for="site-search">Search</label>
          <button type="button" data-search-close>Close</button>
        </div>
        <input id="site-search" type="search" autocomplete="off" placeholder="Search" data-search-input />
        <div class="search-results" data-search-results></div>
        <script type="application/json" data-search-data>${JSON.stringify(suggestions).replace(/</g, "\\u003c")}</script>
      </aside>
    </div>
  `;
}

function loginPage(workspaceOrPath = "admin", nextPath = null) {
  const params = new URLSearchParams(location.search);
  const hostWorkspace = workspaceForHost();
  const requestedWorkspace = params.get("workspace") === "finance" ? "finance" : "admin";
  const workspace = ["admin", "finance"].includes(workspaceOrPath) ? workspaceOrPath : hostWorkspace || requestedWorkspace;
  const next = nextPath || params.get("next") || (workspace === "finance" ? "/finance" : "/admin");
  const workspaceLabel = workspace === "finance" ? "NIXP Finance" : "NIXP Admin";
  return `
    <section class="section private-entry">
      <div class="private-entry-copy">
        <p class="eyebrow">Private</p>
        <h1>${workspaceLabel}</h1>
        <p>Sign in to continue.</p>
      </div>
      <form class="private-entry-form" data-login-form data-workspace="${escapeAttr(workspace)}" data-next="${escapeAttr(next)}">
        <label>Username<input name="username" type="text" autocomplete="username" /></label>
        <label>Password<input name="password" type="password" autocomplete="current-password" /></label>
        <button class="button button-dark" type="submit">Enter ${workspace === "finance" ? "Finance" : "Admin"}</button>
        <p class="form-message" data-login-message></p>
      </form>
    </section>
  `;
}

function privateWorkspacePage() {
  return `
    ${pageHero({
      eyebrow: "Private Workspace",
      title: "NIXP Admin Is Not Public",
      text: "Admin and finance tools are intentionally disabled on the public storefront until authenticated subdomains are connected."
    })}
  `;
}

async function adminDashboardPage() {
  const [inventory, orders, requests] = await Promise.all([
    catalogService.listInventory(),
    catalogService.listOrders({ refresh: true }),
    catalogService.listRequests()
  ]);
  const products = await catalogService.listAllProducts();
  const stockUnits = inventory.reduce((sum, item) => sum + numericValue(item.stock), 0);
  const isTestOrder = (order) => String(order.orderClass || order.raw?.order_class || "Customer").toLowerCase() === "test";
  const isPaidOrder = (order) => ["paid", "settlement", "capture", "completed"].includes(String(order.paymentStatus || "").toLowerCase());
  const paidCustomerOrders = orders.filter((order) => !isTestOrder(order)).filter(isPaidOrder);
  const testOrders = orders.filter(isTestOrder);
  return `
    ${adminHero("Admin Dashboard", "Operations snapshot for catalog, stock, orders, requests, and shop health.")}
    <section class="section metric-grid">
      ${metric("Products", products.length)}
      ${metric("Drafts", products.filter((product) => product.publishStatus !== "Published").length)}
      ${metric("Stock units", stockUnits)}
      ${metric("Customer paid orders", paidCustomerOrders.length)}
      ${metric("Requests", requests.length)}
      ${metric("Customer website revenue", money.format(paidCustomerOrders.reduce((sum, order) => sum + numericValue(order.total), 0)))}
      ${metric("Test orders excluded", testOrders.length)}
    </section>
  `;
}

async function adminEditorPage() {
  const [products, artists, collections, requests, orders, offers] = await Promise.all([
    safeAdminValue(catalogService.listAllProducts(), []),
    safeAdminValue(catalogService.listAdminArtists(), []),
    safeAdminValue(catalogService.listCollections(), []),
    safeAdminValue(catalogService.listRequests(), []),
    safeAdminValue(catalogService.listOrders(), []),
    safeAdminValue(catalogService.listOffers(), [])
  ]);
  const drafts = products.filter((product) => product.publishStatus !== "Published").length;
  const completableDrafts = products.filter((product) =>
    product.category === "Records" &&
    product.publishStatus !== "Published" &&
    (String(product.id || "").startsWith("finance-") || product.financeStockId || product.enrichmentStatus)
  ).length;
  let deployStatus = null;
  try {
    deployStatus = await adminStore.deployStatus();
  } catch (error) {
    deployStatus = {
      ready: false,
      error: error instanceof Error ? error.message : "Deploy status unavailable."
    };
  }
  const emailHealth = await safeAdminValue(adminStore.emailHealth(), {
    configured: false,
    failed: 0,
    pending: 0,
    sending: 0,
    sent: 0,
    messages: []
  });
  const [
    productsSection,
    homeSliderSection,
    mediaSection,
    artistsSection,
    collectionsSection,
    requestsSection,
    ordersSection,
    offersSection,
    previewSection
  ] = await Promise.all([
    safeAdminSection("Products", () => adminProductsPage({ embedded: true })),
    safeAdminSection("Home Slider", () => adminHomeSliderPage({ embedded: true })),
    safeAdminSection("Images", () => adminMediaPage({ embedded: true })),
    safeAdminSection("Artists", () => adminArtistsPage({ embedded: true })),
    safeAdminSection("Collections", () => adminCollectionsPage({ embedded: true })),
    safeAdminSection("Requests", () => adminRequestsPage({ embedded: true })),
    safeAdminSection("Orders", () => ordersPage({ embedded: true })),
    safeAdminSection("Offers", () => adminOffersPage({ embedded: true })),
    safeAdminSection("Preview", () => adminPreviewPage({ embedded: true }))
  ]);
  return `
    ${adminHero("NIXP Editor", "One workspace for products, images, artists, collections, requests, orders, drafts, and previews.")}
    <section class="section editor-command">
      ${metric("Products", products.length)}
      ${metric("Drafts", drafts)}
      ${metric("Requests", requests.length)}
      ${metric("Orders", orders.length)}
      ${metric("Offers", offers.length)}
      <form class="editor-deploy-panel" data-admin-deploy-form>
        <div>
          <strong>Deploy</strong>
          <span>Save Supabase, commit GitHub, trigger Vercel.</span>
        </div>
        <button class="button button-dark" type="submit">Deploy</button>
        ${deployStatusMarkup(deployStatus)}
        <p class="admin-form-note" data-admin-form-message aria-live="polite"></p>
      </form>
      <form class="editor-deploy-panel" data-admin-complete-drafts-form>
        <div>
          <strong>Research Draft Products</strong>
          <span>Verify release data, archive images, and add available metadata. Review before publishing.</span>
        </div>
        <button class="button" type="submit" ${completableDrafts ? "" : "disabled"}>Research ${completableDrafts || ""}</button>
        <p class="admin-form-note" data-admin-form-message data-tone="${escapeAttr(state.adminCompletionNoticeTone)}" aria-live="polite">${escapeHtml(state.adminCompletionNotice)}</p>
      </form>
      ${adminEmailHealthMarkup(emailHealth)}
      <nav class="editor-tabs" aria-label="Editor sections">
        <a href="#editor-products">Products</a>
        <a href="#editor-home-slider">Home Slider</a>
        <a href="#editor-media">Images</a>
        <a href="#editor-artists">Artists</a>
        <a href="#editor-collections">Collections</a>
        <a href="#editor-requests">Requests</a>
        <a href="#editor-orders">Orders</a>
        <a href="#editor-offers">Offers</a>
        <a href="#editor-preview">Preview</a>
      </nav>
    </section>
    <section class="section editor-section" id="editor-products">
      <div class="editor-section-head">
        <span>01</span>
        <h2>Products</h2>
        <p>Create product drafts, publish finished listings, and archive old items.</p>
      </div>
      ${productsSection}
    </section>
    <section class="section editor-section" id="editor-home-slider">
      <div class="editor-section-head">
        <span>02</span>
        <h2>Home Slider</h2>
        <p>Edit homepage collection tabs and slider order. Saving publishes the current slider revision after it is stored safely.</p>
      </div>
      ${homeSliderSection}
    </section>
    <section class="section editor-section" id="editor-media">
      <div class="editor-section-head">
        <span>03</span>
        <h2>Images</h2>
        <p>Upload or replace product images before they move into Supabase Storage.</p>
      </div>
      ${mediaSection}
    </section>
    <section class="section editor-section" id="editor-artists">
      <div class="editor-section-head">
        <span>04</span>
        <h2>Artists</h2>
        <p>Manage the artist index and editorial metadata.</p>
      </div>
      ${artistsSection}
    </section>
    <section class="section editor-section" id="editor-collections">
      <div class="editor-section-head">
        <span>05</span>
        <h2>Collections</h2>
        <p>Organize categories, shelves, drops, and campaign groupings.</p>
      </div>
      ${collectionsSection}
    </section>
    <section class="section editor-section" id="editor-requests">
      <div class="editor-section-head">
        <span>06</span>
        <h2>Requests</h2>
        <p>Move request items from new lead to closed conversation.</p>
      </div>
      ${requestsSection}
    </section>
    <section class="section editor-section" id="editor-orders">
      <div class="editor-section-head">
        <span>07</span>
        <h2>Orders</h2>
        <p>Review carts and update order statuses.</p>
      </div>
      ${ordersSection}
    </section>
    <section class="section editor-section" id="editor-offers">
      <div class="editor-section-head">
        <span>08</span>
        <h2>Offers</h2>
        <p>Review Private Collection offers, then contact the interested person by email.</p>
      </div>
      ${offersSection}
    </section>
    <section class="section editor-section" id="editor-preview">
      <div class="editor-section-head">
        <span>09</span>
        <h2>Preview</h2>
        <p>Open draft previews before publishing them to the public storefront.</p>
      </div>
      ${previewSection}
    </section>
  `;
}

function adminEmailHealthMarkup(health) {
  if (!health?.configured) {
    return `<section class="editor-deploy-panel" data-admin-email-health data-tone="warning"><div><strong>Email delivery</strong><span>Supabase notification outbox is not configured for this deployment.</span></div></section>`;
  }
  if (Number(health.failed || 0) > 0) {
    const failed = (health.messages || []).filter((message) => message.status === "Failed");
    const details = failed.slice(0, 3).map((message) => `${message.subject || "Message"}: ${message.lastError || "delivery failed"}`).join(" | ");
    return `<form class="editor-deploy-panel" data-admin-email-retry-form data-tone="error"><div><strong>Email delivery needs attention</strong><span>${escapeHtml(health.failed)} failed outbox message${health.failed === 1 ? "" : "s"}. ${escapeHtml(details)}</span></div><button class="button button-dark" type="submit">Retry failed email${health.failed === 1 ? "" : "s"}</button><p class="admin-form-note" data-admin-form-message aria-live="polite"></p></form>`;
  }
  return "";
}

async function safeAdminValue(promise, fallback) {
  try {
    return await promise;
  } catch {
    return fallback;
  }
}

async function safeAdminSection(label, loader) {
  try {
    return await loader();
  } catch (error) {
    const message = error instanceof Error ? error.message : "This editor section could not load.";
    return `
      <div class="admin-panel admin-section-error">
        <div class="admin-panel-head">
          <h2>${escapeHtml(label)}</h2>
        </div>
        <p class="admin-form-note" data-tone="error">${escapeHtml(message)}</p>
      </div>
    `;
  }
}

async function adminHomeSliderPage({ embedded = false } = {}) {
  const products = await catalogService.listAllProducts();
  const visibleProducts = sortItems(
    products.filter((product) => product.category === "Records" || hasHomeSlideSort(product)),
    "homeSlideSort",
    {
      homeSlideSort: (item) => (hasHomeSlideSort(item) ? Number(item.homeSlideSort) : 9999),
      title: (item) => item.title
    }
  );
  return `
    ${embedded ? "" : adminHero("Home Slider", "Edit homepage collection tabs and slider order.")}
    <form class="admin-panel admin-home-slider-form" data-admin-home-slider-form>
      ${table(
        ["Use", "Order", "Product", ...homeCollectionOptions.map(([, label]) => label)],
        visibleProducts.map((product, index) => {
          const sortValue = hasHomeSlideSort(product) ? Number(product.homeSlideSort) : index + 1;
          const collections = Array.isArray(product.homeCollections) ? product.homeCollections : [];
          return [
            `<input type="checkbox" name="homeSlide:${escapeAttr(product.id)}" ${hasHomeSlideSort(product) ? "checked" : ""} />`,
            `<input class="admin-order-input" type="number" min="1" step="1" name="homeSlideSort:${escapeAttr(product.id)}" value="${escapeAttr(sortValue)}" />`,
            `<strong>${escapeHtml(product.artist)}</strong><br><small>${escapeHtml(product.title)} / ${escapeHtml(product.displayFormat || product.format)}</small>`,
            ...homeCollectionOptions.map(
              ([id]) =>
                `<input type="checkbox" name="homeCollection:${escapeAttr(product.id)}:${id}" ${collections.includes(id) ? "checked" : ""} />`
            )
          ];
        })
      )}
      <div class="admin-form-actions">
        <button class="button button-dark" type="submit">Save slider</button>
        <p class="admin-form-note" data-admin-form-message aria-live="polite"></p>
      </div>
    </form>
  `;
}

function adminResearchReferencesMarkup(product) {
  const raw = product.raw || {};
  const researchSources = Array.isArray(product.researchSources) && product.researchSources.length
    ? product.researchSources
    : raw.researchSources;
  const candidates = [
    ...(Array.isArray(researchSources) ? researchSources : []),
    { source: "Release reference", url: product.metadataSourceUrl || raw.metadataSourceUrl }
  ];
  const seen = new Set();
  const links = candidates.flatMap((source) => {
    const candidate = typeof source?.url === "string" ? source.url.trim() : "";
    if (!/^https:\/\//i.test(candidate)) return [];
    const url = safeExternalUrl(candidate);
    if (!url || /(^|\.)discogs\.com$/i.test(new URL(url).hostname) || seen.has(url)) return [];
    seen.add(url);
    return [`<a href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(String(source?.source || "Release reference").trim().slice(0, 80))}</a>`];
  }).slice(0, 3);
  return links.length ? `<p class="admin-research-references">Research references: ${links.join(" / ")}</p>` : "";
}

async function adminProductsPage({ embedded = false, formOnly = false } = {}) {
  const products = formOnly ? adminStore.listProducts({ includeDrafts: true }) : await catalogService.listAllProducts();
  const editing = state.adminEditingProductId
    ? products.find((product) => product.id === state.adminEditingProductId)
    : null;
  const product = editing || {};
  const productCategory = product.category || "Records";
  const legacyVinylSizesPending = products.filter((item) => {
    const size = LEGACY_VINYL_SIZE_BY_SKU[item.sku];
    return size && normalizeVinylSize(item.vinylSize) !== size;
  }).length;
  return `
    ${embedded ? "" : adminHero("Products", "Create product drafts, upload images, publish items, and keep the storefront clean.")}
    <div class="admin-workspace">
      <form class="admin-panel admin-product-form" data-admin-product-form>
        ${editing ? `<input type="hidden" name="expectedEditRevision" value="${escapeAttr(product.editRevision || 1)}" />` : ""}
        <div class="admin-panel-head">
          <h2>${editing ? "Edit product" : "New product"}</h2>
          <div class="admin-panel-actions">
            ${legacyVinylSizesPending ? `<button class="button button-outline" type="button" data-admin-vinyl-backfill>Apply ${legacyVinylSizesPending} verified legacy vinyl sizes</button>` : ""}
            ${editing ? `<button class="button button-outline" type="button" data-admin-new-product>New</button>` : ""}
          </div>
        </div>
        ${productSyncMarkup(product)}
        <div class="admin-form-grid">
          ${input("id", "ID", product.id || "", "Leave blank for auto ID")}
          ${input("sku", "SKU", product.sku || "", "NXP-2026-APP-0002")}
          ${input("title", "Title", product.title || "", "Item title")}
          ${select("category", "Category", ["Records", "Objects", "Apparel", "Publishing"], product.category || "Records")}
          ${input("artist", "Artist", product.artist || "", "Artist / maker")}
          <div class="admin-record-fields" data-admin-record-fields ${productCategory === "Apparel" || productCategory === "Objects" ? "hidden" : ""}>
            ${input("format", "Format", product.format || "", "Vinyl, CD, Book")}
            ${input("displayFormat", "Display format", product.displayFormat || "", "Vinyl 12&quot;")}
            <div data-admin-edition-field ${productCategory === "Records" ? "" : "hidden"}>
              <div data-admin-vinyl-size-field ${isVinylRecord(product) ? "" : "hidden"}>
                ${select("vinylSize", "Vinyl size", VINYL_SIZES.map((size) => size ? `${size}\"` : ""), normalizeVinylSize(product.vinylSize) ? `${normalizeVinylSize(product.vinylSize)}\"` : "")}
              </div>
              ${input("edition", "Edition", product.edition || "", "Original pressing, reissue, limited edition")}
              ${input("barcode", "Barcode", product.barcode || "", "Exact release barcode")}
              ${input("catalogNumber", "Catalog number", product.catalogNumber || "", "Label catalog number")}
            </div>
          </div>
          <div class="admin-product-fields" data-admin-product-fields ${productCategory === "Apparel" || productCategory === "Objects" ? "" : "hidden"}>
            ${input("collection", "Collection", product.collection || product.label || "", "NIXP Apparel")}
            ${input("color", "Color", product.color || "", "Black")}
            ${input("material", "Material", product.material || "", "Knit cotton blend")}
            <div data-admin-apparel-field ${productCategory === "Apparel" ? "" : "hidden"}>
              ${select("apparelType", "Apparel type", ["", "T-shirt", "Longsleeve", "Crewneck", "Hoodie", "Cap", "Ring", "Jacket", "Shirt", "Tops", "Bottoms", "Accessories", "Other"], product.apparelType === "Accesories" ? "Accessories" : product.apparelType || "")}
            </div>
            ${sizeInventoryFields(product)}
          </div>
          <div class="admin-product-fields" data-admin-object-fields ${productCategory === "Objects" ? "" : "hidden"}>
            ${select("objectType", "Object type", ["", "Furniture", "Keychain", "Toy", "Other"], (product.financeMetadata || product.raw?.financeMetadata || {}).objectType || "")}
            ${input("objectMaterial", "Object material", (product.financeMetadata || product.raw?.financeMetadata || {}).objectMaterial || "", "Materials")}
            ${input("objectFinish", "Finish / color", (product.financeMetadata || product.raw?.financeMetadata || {}).objectFinish || "", "Finish and color")}
            ${input("objectDimensions", "Product dimensions", (product.financeMetadata || product.raw?.financeMetadata || {}).objectDimensions || "", "L x W x H, with units")}
            ${input("objectWeight", "Product weight", (product.financeMetadata || product.raw?.financeMetadata || {}).objectWeight || "", "Weight, with units")}
            ${select("objectAvailability", "Availability", ["", "Ready stock", "Made to order"], (product.financeMetadata || product.raw?.financeMetadata || {}).objectAvailability || "")}
            ${input("objectLeadTime", "Production lead time", (product.financeMetadata || product.raw?.financeMetadata || {}).objectLeadTime || "", "e.g. 3-4 weeks")}
            ${input("objectLoadCapacity", "Load capacity", (product.financeMetadata || product.raw?.financeMetadata || {}).objectLoadCapacity || "", "Only if verified")}
            ${input("objectCare", "Care / safety notes", (product.financeMetadata || product.raw?.financeMetadata || {}).objectCare || "", "Care or safety information")}
          </div>
          <div data-admin-condition-field>
            ${select("condition", productCategory === "Apparel" ? "Garment condition" : "Condition", productCategory === "Apparel" ? apparelConditionOptions(product.condition) : productCategory === "Objects" ? objectConditionOptions(product.condition) : ["", "New-Sealed", "New-Unsealed", "Used Mint", "Used Excellent", "Used Excellence", "Used Good", "Used Fair", "Used Poor"], product.condition || "")}
          </div>
          ${apparelConditionEditorFields(product, productCategory === "Apparel")}
          <div class="admin-used-condition-fields" data-admin-used-condition-fields ${needsRecordConditionDetails(product) ? "" : "hidden"}>
            ${select("mediaConditionGrade", "Media condition grade", ["", ...RECORD_CONDITION_GRADES], recordConditionEditorValue(product, "media").grade)}
            ${input("mediaConditionNote", "Media condition notes", recordConditionEditorValue(product, "media").note, "e.g. Light surface noise between tracks")}
            ${select("sleeveConditionGrade", "Sleeve condition grade", ["", ...RECORD_CONDITION_GRADES], recordConditionEditorValue(product, "sleeve").grade)}
            ${input("sleeveConditionNote", "Sleeve condition notes", recordConditionEditorValue(product, "sleeve").note, "e.g. Sleeve has a small tear")}
          </div>
          ${select("listingMode", "Listing mode", productCategory === "Objects" ? ["Standard Sale", "Private Collection / Offer Only", "Price Request"] : ["Standard Sale", "Private Collection / Offer Only"], isPriceRequest(product) ? "Price Request" : product.open_to_offers ? "Private Collection / Offer Only" : "Standard Sale")}
          ${input("price", "Price IDR", product.open_to_offers ? "" : product.price || "", "640000", "number")}
          <div data-admin-offer-field ${product.open_to_offers ? "" : "hidden"}>
            ${input("minimumAcceptableOffer", "Minimum Acceptable Offer (Rp)", product.minimumAcceptableOffer || "", "Whole rupiah amount", "text")}
          </div>
          ${input("year", "Year", product.year || new Date().getFullYear(), "2026", "number")}
          ${input("label", "Label", product.label || "", "NIXP Selection")}
          ${input("qty", "Quantity", product.qty ?? 1, "1", "number")}
          ${input("tags", "Tags", product.tags?.join(", ") || "", "new, vinyl, jakarta")}
          <div data-admin-record-editorial-field ${productCategory === "Records" ? "" : "hidden"}>
            ${input("relatedArtists", "Related artists", product.relatedArtists?.join(", ") || "", "SOPHIE, FKA twigs, Bjork")}
          </div>
          ${input("details", "Details", product.details?.join(", ") || "", "Format, condition, notes")}
          ${shippingAttributeFields(product)}
          ${select("publishStatus", "Status", ["Published", "Draft", "Archived"], product.publishStatus || "Published")}
          ${select("visibility", "Visibility", ["Public", "Hidden"], product.visibility || "Public")}
        </div>
        <label>Description<textarea name="description" rows="4">${escapeHtml(product.description || "")}</textarea></label>
        ${editing && productCategory === "Records" && !String(product.description || "").trim() && (product.enrichmentStatus || product.raw?.enrichmentStatus) === "needs-editorial-quality"
          ? `<p class="admin-form-note" data-tone="warning">The exact release was matched, but no verified editorial description is available. Catalog metadata and review quotes stay separate. Write original copy from a trusted source; this item stays Draft until you publish it.</p>${adminResearchReferencesMarkup(product)}`
          : ""}
        <label data-admin-record-editorial-field ${productCategory === "Records" ? "" : "hidden"}>Description source<input name="descriptionSource" value="${escapeAttr(product.descriptionSource || "")}" placeholder="Official artist / label / release page" /></label>
        <label data-admin-record-editorial-field ${productCategory === "Records" ? "" : "hidden"}>Review quote<textarea name="reviewQuote" rows="3" placeholder="Optional short quote, under 25 words">${escapeHtml(product.reviewQuote || "")}</textarea></label>
        <div class="admin-form-grid" data-admin-record-editorial-field ${productCategory === "Records" ? "" : "hidden"}>
          ${input("reviewSource", "Review source", product.reviewSource || "", "Pitchfork, The Quietus, The Wire")}
          ${input("reviewUrl", "Review source URL", product.reviewUrl || "", "https://...")}
        </div>
        <label>Image URL<input name="image" value="${escapeAttr(product.image || "")}" placeholder="/public/example.png or uploaded data URL" /></label>
        ${galleryUploadFields(product)}
        <p class="admin-form-note" data-admin-form-message data-tone="${escapeAttr(state.adminNoticeTone)}" aria-live="polite">${escapeHtml(state.adminNotice)}</p>
        <div class="admin-form-actions">
          <button class="button button-dark" type="submit">Save product</button>
          ${editing ? `<a class="button button-outline" href="/admin/preview/product/${product.id}" data-link>Preview</a>` : ""}
        </div>
      </form>

      ${formOnly ? "" : adminProductsCatalogMarkup(products)}
    </div>
  `;
}

function productSyncMarkup(product = {}) {
  const sync = product.syncStatus || {};
  const enrichment = String(product.enrichmentStatus || "").trim();
  const reviewResearch = product.reviewResearch || product.raw?.reviewResearch;
  const reviewStatus = reviewResearch?.status === "verified" ? "Review: verified"
    : reviewResearch?.status === "source-unavailable" ? "Review: source unavailable"
    : reviewResearch?.status === "not-found" ? "Review: no matching article found" : "";
  if (!sync?.at && !enrichment) return "";
  const timestamp = sync?.at ? new Date(sync.at) : null;
  const date = !timestamp || Number.isNaN(timestamp.valueOf())
    ? sync?.at || ""
    : new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      }).format(timestamp);
  return `
    <p class="admin-sync-status" aria-live="polite">
      ${enrichment ? `<span>Enrichment: ${escapeHtml(enrichment.replaceAll("-", " "))}</span>` : ""}
      ${reviewStatus ? `<span>${escapeHtml(reviewStatus)}</span>` : ""}
      <strong>${escapeHtml(sync.source || "System")} sync</strong>
      <span>${escapeHtml(sync.action || "Catalog synchronized")} · ${escapeHtml(date)}</span>
    </p>
  `;
}

function visibleAdminProducts(products) {
  return sortItems(
    filterItems(products, "products", (item) => [
      item.sku,
      item.artist,
      item.title,
      item.format,
      item.condition,
      item.category,
      item.publishStatus,
      item.price,
      item.qty
    ]),
    state.adminSort.products,
    {
      artist: (item) => item.artist,
      product: (item) => item.title,
      title: (item) => item.title,
      sku: (item) => item.sku,
      category: (item) => item.category,
      format: (item) => item.format,
      condition: (item) => item.condition || "",
      qty: (item) => Number(item.qty || 0),
      price: (item) => item.price,
      status: (item) => item.publishStatus,
      updated: (item) => item.updatedAt || ""
    }
  );
}

function adminProductsCatalogMarkup(products) {
  const visibleProducts = visibleAdminProducts(products);
  return `
      <div class="admin-panel" data-admin-products-catalog>
        <div class="admin-panel-head">
          <h2>Catalog</h2>
          <span>${visibleProducts.length} / ${products.length} items</span>
        </div>
        <p class="admin-publish-help">Publish sends that product to Supabase, GitHub, Vercel, and verifies the public catalog. No separate Deploy click is needed.</p>
        ${adminListControls("products", "Search SKU, product, category, format, condition", [
          ["status", "Status"],
          ["sku", "SKU"],
          ["product", "Product"],
          ["category", "Category"],
          ["format", "Format"],
          ["condition", "Condition"],
          ["qty", "Quantity"],
          ["price", "Selling price"],
          ["updated:desc", "Updated newest"],
          ["updated", "Updated oldest"],
          ["artist", "Artist"],
          ["title", "Album / title"],
        ])}
        ${table(
          [
            sortHeader("products", "status", "Status"),
            sortHeader("products", "sku", "SKU"),
            sortHeader("products", "product", "Product"),
            sortHeader("products", "category", "Category"),
            sortHeader("products", "format", "Format"),
            sortHeader("products", "condition", "Condition"),
            sortHeader("products", "qty", "Quantity"),
            sortHeader("products", "price", "Selling Price"),
            sortHeader("products", "updated", "Updated"),
            "Actions"
          ],
          visibleProducts.map((item) => {
            const storedPublishNotice = state.adminProductPublishNotices[item.id] || {};
            // A previous research warning is local UI state. Once the server
            // has confirmed this revision live, never show that stale warning
            // again. A saved-but-unverified revision remains visible as
            // Deployment Pending instead of pretending it is already public.
            const publicationPending = item.raw?.publicationState === "deployment_pending";
            const publishNotice = item.publishStatus === "Published" && !publicationPending && !storedPublishNotice.busy
              ? {}
              : storedPublishNotice;
            const needsEditorialCopy = item.category === "Records" && item.publishStatus !== "Published" &&
              !String(item.description || "").trim() && (item.enrichmentStatus || item.raw?.enrichmentStatus) === "needs-editorial-quality";
            const noticeMessage = publishNotice.message || (needsEditorialCopy
              ? "Exact release matched. Add an original, source-backed description before publishing."
              : "");
            const noticeTone = publishNotice.tone || (needsEditorialCopy ? "warning" : "");
            const noticeHeading = publishNotice.busy
              ? publishNotice.action === "Research" ? "Researching" : "Updating"
              : needsEditorialCopy ? "Description needed" : noticeTone === "error" ? "Action failed" : noticeTone === "warning" ? "Review result" : "Update saved";
            return [
              statusPill(productPublicationLabel(item)),
              escapeHtml(item.sku || "-"),
              `<strong>${escapeHtml(item.title)}</strong><br><small>${escapeHtml(item.artist)}</small>`,
              escapeHtml(item.category || "-"),
              item.displayFormat || item.format,
              item.condition || "-",
              Number(item.qty || 0).toString(),
              money.format(item.price || 0),
              item.updatedAt || "-",
              `<div class="admin-product-actions"><button class="link-button" type="button" data-admin-edit-product="${item.id}" ${needsEditorialCopy ? 'data-focus-description="true"' : ""}>${needsEditorialCopy ? "Edit description" : "Edit"}</button>
               ${item.category === "Records" ? `<button class="link-button" type="button" data-admin-complete-product="${item.id}" ${publishNotice.busy ? "disabled" : ""}>${publishNotice.busy && publishNotice.action === "Research" ? "Researching..." : item.publishStatus === "Published" ? "Refresh Research" : "Research & Complete"}</button>` : ""}
               <button class="link-button" type="button" data-admin-product-status="${item.id}" data-status="${item.publishStatus === "Published" ? "Draft" : "Published"}" ${publishNotice.busy ? "disabled" : ""}>${publishNotice.busy && publishNotice.action !== "Research" ? (publishNotice.action === "Published" ? "Publishing..." : "Unpublishing...") : (item.publishStatus === "Published" ? "Unpublish" : "Publish")}</button></div>
               ${noticeMessage ? `<details class="admin-publish-status" data-tone="${escapeAttr(noticeTone)}" aria-live="polite" ${publishNotice.busy ? "open" : ""}><summary>${escapeHtml(noticeHeading)}</summary><p>${escapeHtml(noticeMessage)}</p></details>` : ""}`
            ];
          })
        )}
      </div>
  `;
}

async function adminMediaPage({ embedded = false } = {}) {
  const products = await catalogService.listAllProducts();
  return `
    ${embedded ? "" : adminHero("Media", "Upload or replace product images. Uploaded images are stored in the prototype admin data until Supabase Storage is connected.")}
    <div class="admin-workspace admin-workspace-single">
      <form class="admin-panel" data-admin-media-form>
        <label>Product
          <select name="productId">
            ${products.map((product) => `<option value="${product.id}">${escapeHtml(product.artist)} / ${escapeHtml(product.title)}</option>`).join("")}
          </select>
        </label>
        <label>Image URL<input name="image" placeholder="/public/new-image.png" /></label>
        ${galleryUploadFields({}, "New gallery images")}
        <p class="admin-form-note" data-admin-form-message aria-live="polite"></p>
        <button class="button button-dark" type="submit">Update images</button>
      </form>
      <div class="admin-media-grid">
        ${products
          .map(
            (product) => `
              <article class="admin-media-card">
                <img src="${product.image}" alt="${escapeAttr(product.title)}" />
                <strong>${escapeHtml(product.title)}</strong>
                <span>${escapeHtml(product.artist)} / ${product.publishStatus}</span>
              </article>
            `
          )
          .join("")}
      </div>
    </div>
  `;
}

async function adminArtistsPage({ embedded = false } = {}) {
  const artists = await catalogService.listAdminArtists();
  const visibleArtists = sortItems(
    filterItems(artists, "artists", (artist) => [artist.name, artist.status, artist.bio]),
    state.adminSort.artists,
    {
      name: (artist) => artist.name,
      status: (artist) => artist.status,
      sort: (artist) => artist.sort
    }
  );
  return `
    ${embedded ? "" : adminHero("Artists", "Manage artist names and editorial notes for the public artist index.")}
    <div class="admin-workspace">
      <form class="admin-panel" data-admin-artist-form>
        ${input("name", "Artist name", "", "Artist / maker")}
        <label>Bio<textarea name="bio" rows="4"></textarea></label>
        ${select("status", "Status", ["Draft", "Published", "Archived"], "Published")}
        <button class="button button-dark" type="submit">Save artist</button>
      </form>
      <div class="admin-panel">
        ${adminListControls("artists", "Search artists", [
          ["name", "Artist"],
          ["status", "Status"],
          ["sort", "Sort"]
        ])}
        ${table(
          ["Artist", "Status", "Bio"],
          visibleArtists.map((artist) => [escapeHtml(artist.name), statusPill(artist.status), escapeHtml(artist.bio || "-")])
        )}
      </div>
    </div>
  `;
}

async function adminCollectionsPage({ embedded = false } = {}) {
  const collections = await catalogService.listCollections();
  const visibleCollections = sortItems(
    filterItems(collections, "collections", (collection) => [
      collection.title,
      collection.type,
      collection.status,
      collection.sort
    ]),
    state.adminSort.collections,
    {
      title: (collection) => collection.title,
      type: (collection) => collection.type,
      status: (collection) => collection.status,
      sort: (collection) => collection.sort
    }
  );
  return `
    ${embedded ? "" : adminHero("Collections", "Manage categories, campaign groupings, and editorial shelves.")}
    <div class="admin-workspace">
      <form class="admin-panel" data-admin-collection-form>
        ${input("title", "Collection title", "", "Records")}
        ${select("type", "Type", ["Category", "Campaign", "Shelf", "Drop"], "Category")}
        ${select("status", "Status", ["Draft", "Published", "Archived"], "Published")}
        ${input("sort", "Sort", collections.length + 1, "1", "number")}
        <button class="button button-dark" type="submit">Save collection</button>
      </form>
      <div class="admin-panel">
        ${adminListControls("collections", "Search collections", [
          ["sort", "Sort"],
          ["title", "Title"],
          ["type", "Type"],
          ["status", "Status"]
        ])}
        ${table(
          ["Title", "Type", "Status", "Sort"],
          visibleCollections.map((collection) => [
            escapeHtml(collection.title),
            collection.type,
            statusPill(collection.status),
            collection.sort
          ])
        )}
      </div>
    </div>
  `;
}

async function adminRequestsPage({ embedded = false } = {}) {
  const requests = await catalogService.listRequests();
  const visibleRequests = sortItems(
    filterItems(requests, "requests", (request) => [
      request.id,
      request.artistName,
      request.itemName,
      request.format,
      request.email,
      request.status
    ]),
    state.adminSort.requests,
    {
      id: (request) => request.id,
      artist: (request) => request.artistName,
      item: (request) => request.itemName,
      format: (request) => request.format,
      status: (request) => request.status
    }
  );
  return `
    ${embedded ? "" : adminHero("Request Inbox", "Track customer item requests from new lead to closed conversation.")}
    <div>
      ${adminListControls("requests", "Search requests", [
        ["status", "Status"],
        ["artist", "Artist"],
        ["item", "Item"],
        ["format", "Format"],
        ["id", "Request ID"]
      ])}
      ${table(
        ["Request", "Customer", "Item", "Notes", "Status"],
        visibleRequests.map((request) => [
          request.id,
          `${escapeHtml(request.email)}<br><small>${escapeHtml(request.whatsapp || "-")}</small>`,
          `<strong>${escapeHtml(request.artistName)}</strong><br>${escapeHtml(request.itemName)} / ${request.format}`,
          escapeHtml(request.notes || "-"),
          statusSelect("request", request.id, request.status, requestStatuses)
        ])
      )}
    </div>
  `;
}

async function adminPreviewPage({ embedded = false } = {}) {
  return `<div class="admin-home-preview">${await homePage()}</div>`;
}

async function previewProductDetailPage(path) {
  const id = decodeRoutePart(path.replace("/admin/preview/product/", ""));
  const product = await catalogService.getProduct(id, { includeDrafts: true });
  if (!product) return notFoundPage();
  return productDetailMarkup(product);
}

async function inventoryPage() {
  const items = await catalogService.listInventory();
  return `
    ${adminHero("Inventory", "Track stock counts, locations, and low stock states.")}
    <section class="section">
      ${table(
        ["SKU", "Product", "Format", "Location", "Stock", "Status"],
        items.map((item) => [
          item.sku,
          item.product?.title || "Unknown",
          item.product?.format || "-",
          item.location,
          item.stock,
          `<span class="status ${item.status.toLowerCase().replaceAll(" ", "-")}">${item.status}</span>`
        ])
      )}
    </section>
  `;
}

async function ordersPage({ embedded = false } = {}) {
  const [orders, commerceHealth] = await Promise.all([
    catalogService.listOrders({ refresh: true }),
    safeAdminValue(adminStore.commerceHealth(), null)
  ]);
  const visibleOrders = sortItems(
    filterItems(orders, "orders", (order) => [
      order.id,
      order.customer,
      order.channel,
      order.status,
      order.paymentStatus,
      order.fulfillmentStatus,
      order.shippingStatus,
      order.orderClass,
      order.date,
      order.total,
      orderItemSummary(order)
    ]),
    state.adminSort.orders,
    {
      date: (order) => order.date,
      customer: (order) => order.customer,
      status: (order) => order.status,
      total: (order) => order.total,
      id: (order) => order.id
    }
  );
  return `
    ${embedded ? "" : adminHero("Orders", "Payment, fulfillment, shipping, and action-required order operations.")}
    <div>
      ${adminCommerceHealthMarkup(commerceHealth)}
      <form class="admin-panel admin-shipping-quote-form" data-admin-shipping-quote-form>
        <div class="admin-form-heading"><h3>Issue delivery quote</h3><p>Confirm the courier charge before stock is reserved and payment opens.</p></div>
        <div class="admin-form-grid">
          ${input("orderId", "Order ID", "", "order-...", "text")}
          ${input("amount", "Shipping amount (Rp)", "", "0", "number")}
          ${input("courier", "Courier", "JNE", "JNE", "text")}
          ${input("service", "Service", "", "REG / YES", "text")}
          ${input("eta", "Estimated delivery", "", "2-4 working days", "text")}
        </div>
        <div class="admin-form-actions"><button class="button button-dark" type="submit">Send quote</button><p class="admin-form-note" data-admin-quote-message aria-live="polite"></p></div>
      </form>
      <details class="admin-panel admin-shipping-preview" data-admin-shipping-preview>
        <summary>Preview shipping email</summary>
        <form data-admin-shipping-preview-form>
          <p>Send a dummy dispatch email without changing an order, stock, or customer record.</p>
          <div class="admin-form-grid"><label>Email address<input name="email" type="email" required maxlength="254" autocomplete="email" placeholder="you@example.com" /></label></div>
          <div class="admin-form-actions"><button class="button" type="submit">Send preview</button><p class="admin-form-note" data-admin-shipping-preview-message aria-live="polite"></p></div>
        </form>
      </details>
      ${adminListControls("orders", "Search orders, SKU, artist, album", [
        ["date", "Date"],
        ["customer", "Customer"],
        ["status", "Order status"],
        ["orderClass", "Record class"],
        ["total", "Total"],
        ["id", "Order ID"]
      ])}
      ${table(
        ["Order", "Class", "Customer", "Items", "Payment", "Fulfillment", "Shipping", "Action required", "Total"],
        visibleOrders.map((order) => [
          `${escapeHtml(order.reference || order.id)}<br><button class="admin-order-detail-trigger" type="button" data-admin-order-view="${escapeAttr(order.id)}">View order</button>`,
          statusBadge(order.orderClass || "Customer"),
          `${escapeHtml(order.customer || "-")}<br><small>${escapeHtml(order.email || order.whatsapp || order.channel || "")}</small>`,
          `${escapeHtml(orderItemSummary(order))}${orderPackageBreakdownMarkup(order)}`,
          statusBadge(order.paymentStatus || order.status || "-"),
          statusBadge(order.fulfillmentStatus || "Unfulfilled"),
          statusBadge(order.shippingStatus || "Not Required"),
          escapeHtml(orderActionRequired(order)),
          money.format(order.total)
        ])
      )}
      <dialog class="admin-order-dialog" data-admin-order-dialog aria-labelledby="admin-order-dialog-title">
        <div class="admin-order-dialog-head">
          <div><p class="eyebrow">Order details</p><h2 id="admin-order-dialog-title">Order</h2></div>
          <button class="button button-outline" type="button" data-admin-order-close>Close</button>
        </div>
        <div data-admin-order-content aria-live="polite"></div>
      </dialog>
    </div>
  `;
}

function adminOrderDetailMarkup(order) {
  const address = order.shippingAddress || {};
  const contact = order.customer || {};
  const destination = [address.district, address.city, address.province, address.postalCode].filter(Boolean).join(", ");
  const addressText = [address.recipient || contact.name, address.phone || contact.whatsapp, address.address1, address.address2, destination, address.country].filter(Boolean).join("\n");
  return {
    addressText,
    markup: `
      <div class="admin-order-detail-meta">
        <p><span>Payment</span>${statusBadge(order.paymentStatus || "-")}</p>
        <p><span>Fulfillment</span>${statusBadge(order.fulfillmentStatus || "-")}</p>
        <p><span>Shipping</span>${statusBadge(order.shippingStatus || "-")}</p>
      </div>
      <section class="admin-order-detail-section">
        <h3>${order.shippingMethod === "Store Pickup" ? "Pickup location" : "Delivery address"}</h3>
        ${order.shippingMethod === "Store Pickup" ? `<address>${escapeHtml(NIXP_ADDRESS)}</address><p>${escapeHtml(contact.name || "")} / ${escapeHtml(contact.whatsapp || "")}</p>` : address.address1 ? `<address>
          <strong>${escapeHtml(address.recipient || contact.name || "-")}</strong>
          <span>${escapeHtml(address.phone || contact.whatsapp || "-")}</span>
          <span>${escapeHtml(address.address1)}</span>
          ${address.address2 ? `<span>${escapeHtml(address.address2)}</span>` : ""}
          <span>${escapeHtml(destination)}</span>
          <span>${escapeHtml(address.country || "Indonesia")}</span>
        </address><button class="button button-outline admin-order-copy" type="button" data-admin-order-copy>Copy address</button>` : `<p>No delivery address recorded. Check this order before arranging shipment.</p>`}
        <p class="admin-order-copy-message" data-admin-order-copy-message aria-live="polite"></p>
      </section>
      <section class="admin-order-detail-section">
        <h3>Contact &amp; courier</h3>
        <p>${escapeHtml(contact.email || "No email recorded")}</p>
        <p>${escapeHtml(order.shippingMethod || "No shipping method")} ${order.courier ? ` / ${escapeHtml(order.courier)}` : ""}</p>
        ${order.trackingNumber ? `<p>Tracking: ${escapeHtml(order.trackingNumber)}</p>` : ""}
      </section>
      ${adminOrderDispatchMarkup(order)}
      <section class="admin-order-detail-section">
        <h3>Items</h3>
        ${order.items?.length ? `<ul class="admin-order-detail-items">${order.items.map((item) => `<li><span>${escapeHtml([item.artist, item.title].filter(Boolean).join(" - ") || item.sku)}${item.size ? ` / Size ${escapeHtml(item.size)}` : item.sizeRequired ? " / Size not recorded" : ""}<small>${escapeHtml(item.sku)}</small></span><strong>x${Number(item.quantity) || 0}</strong></li>`).join("")}</ul>` : "<p>No item lines recorded.</p>"}
        ${order.items?.some((item) => item.sizeRequired && !item.size) ? "<p>Confirm apparel size with the customer before dispatch.</p>" : ""}
        <p class="admin-order-detail-total"><span>Total</span><strong>${money.format(order.total)}</strong></p>
      </section>
    `
  };
}

function adminOrderDispatchMarkup(order) {
  if (order.shippingMethod === "Store Pickup") {
    const ready = order.fulfillmentStatus === "Ready for Pickup";
    const actionable = order.paymentStatus === "Paid" && ["Processing", "Packed", "Ready for Pickup", "Stock Reserved"].includes(order.fulfillmentStatus);
    return `<section class="admin-order-detail-section"><h3>Store Pickup</h3>
      ${actionable ? `<form data-admin-order-dispatch-form data-store-pickup>
        <input type="hidden" name="orderId" value="${escapeAttr(order.id)}">
        <input type="hidden" name="fulfillmentStatus" value="${ready ? "Fulfilled" : "Ready for Pickup"}">
        <button class="button" type="submit">${ready ? "Mark as collected" : "Mark ready for pickup"}</button>
        <p>Confirm the collection time directly with the customer.</p>
        <p data-admin-order-dispatch-message aria-live="polite"></p></form>` : `<p>${order.fulfillmentStatus === "Fulfilled" ? "Collected at the store." : "Check payment status before handing over the order."}</p><p data-admin-order-dispatch-message aria-live="polite"></p>`}
    </section>`;
  }
  if (String(order.paymentStatus || "").toLowerCase() !== "paid") {
    return `<section class="admin-order-detail-section"><h3>Dispatch order</h3><p>Dispatch becomes available once payment is verified.</p></section>`;
  }
  const shippingStatus = order.shippingStatus === "Delivered" ? "Delivered" : "In Transit";
  const fulfillmentStatus = "Fulfilled";
  return `
    <section class="admin-order-detail-section">
      <h3>Dispatch order</h3>
      <form class="admin-order-dispatch-form" data-admin-order-dispatch-form>
        <input type="hidden" name="orderId" value="${escapeAttr(order.id)}" />
        <input type="hidden" name="fulfillmentStatus" value="${fulfillmentStatus}" />
        <div class="admin-form-grid">
          <label>Courier<input name="courier" required maxlength="80" value="${escapeAttr(order.courier || "JNE")}" placeholder="JNE" /></label>
          <label>Tracking number<input name="trackingNumber" required maxlength="120" value="${escapeAttr(order.trackingNumber || "")}" placeholder="Enter courier tracking number" /></label>
          <label>Delivery status<select name="shippingStatus"><option${shippingStatus === "In Transit" ? " selected" : ""}>In Transit</option><option${shippingStatus === "Delivered" ? " selected" : ""}>Delivered</option></select></label>
          <label>Internal note<input name="note" maxlength="240" placeholder="Optional dispatch note" /></label>
        </div>
        <p class="admin-order-dispatch-copy">Saving sends the customer a NIXP shipping email with the courier and tracking number.</p>
        <div class="admin-form-actions"><button class="button button-dark" type="submit">Save dispatch and send email</button><p class="admin-form-note" data-admin-order-dispatch-message aria-live="polite"></p></div>
      </form>
    </section>`;
}

async function cashflowPage() {
  const rows = await catalogService.listCashflow();
  const max = Math.max(...rows.map((row) => row.revenue));
  return `
    ${adminHero("Cashflow", "Revenue, expenses, and net cash movement prepared as a future finance view.")}
    <section class="section cashflow-view">
      <div class="chart">
        ${rows
          .map(
            (row) => `
              <div class="bar-row">
                <span>${row.month}</span>
                <div class="bar-track">
                  <i data-inline-width="${(row.revenue / max) * 100}"></i>
                </div>
                <strong>${money.format(row.net)}</strong>
              </div>
            `
          )
          .join("")}
      </div>
      ${table(
        ["Month", "Revenue", "Expenses", "Net"],
        rows.map((row) => [row.month, money.format(row.revenue), money.format(row.expenses), money.format(row.net)])
      )}
    </section>
  `;
}

async function reportsPage() {
  const [products, orders, inventory] = await Promise.all([
    catalogService.listProducts(),
    catalogService.listOrders({ refresh: true }),
    catalogService.listInventory()
  ]);
  return `
    ${adminHero("Reports", "Summary reports for products, formats, sales, and inventory conditions.")}
    <section class="section report-grid">
      ${metric("Products", products.length)}
      ${metric("Record formats", new Set(products.filter((p) => p.category === "Records").map((p) => p.format)).size)}
      ${metric("Orders", orders.length)}
      ${metric("Low stock SKUs", inventory.filter((item) => item.stock <= item.lowStockAt).length)}
    </section>
  `;
}

function adminHero(title, text) {
  const workspace = workspaceForPath(normalizePath(location.pathname));
  const label = workspace === "finance" ? "NIXP Finance" : "NIXP Admin";
  const session = state.auth.authenticated
    ? ` Signed in as ${escapeHtml(state.auth.username || workspace)}. <button class="link-button" type="button" data-auth-logout>Logout</button>`
    : "";
  return pageHero({ eyebrow: label, title, text: `${text}${session}` });
}

function metric(label, value) {
  return `<article class="metric"><span>${label}</span><strong>${value}</strong></article>`;
}

async function adminOffersPage({ embedded = false } = {}) {
  const offers = await catalogService.listOffers();
  const visibleOffers = sortItems(
    filterItems(offers, "offers", (offer) => [
      offer.id,
      offer.sku,
      offer.artistName,
      offer.itemName,
      offer.name,
      offer.email,
      offer.status,
      offer.offerAmount
    ]),
    state.adminSort.offers,
    {
      date: (offer) => offer.createdAt || "",
      amount: (offer) => Number(offer.offerAmount || 0),
      status: (offer) => offer.status || "",
      item: (offer) => offer.itemName || ""
    }
  );
  return `
    ${embedded ? "" : adminHero("Private Collection Offers", "Review offers and contact interested people manually.")}
    <div>
      ${adminListControls("offers", "Search offers, SKU, item, customer, email", [
        ["status", "Status"],
        ["date", "Newest"],
        ["amount", "Offer amount"],
        ["item", "Item"]
      ])}
      ${table(
        ["Received", "Product", "Interested person", "Offer", "Minimum", "Status"],
        visibleOffers.map((offer) => [
          escapeHtml(String(offer.createdAt || "").slice(0, 16).replace("T", " ")),
          `<strong>${escapeHtml(offer.artistName || "")}</strong><br><small>${escapeHtml(offer.itemName || "")} / ${escapeHtml(offer.sku || "")}</small>`,
          `${escapeHtml(offer.name || "")}<br><small>${escapeHtml(offer.email || "")}<br>${escapeHtml(offer.mobilePhone || "")}</small>`,
          money.format(Number(offer.offerAmount || 0)),
          money.format(Number(offer.minimumAcceptableOffer || 0)),
          statusSelect("offer", offer.id, offer.status || "New", ["New", "Reviewing", "Contacting", "Accepted", "Declined", "Closed"])
        ])
      )}
    </div>
  `;
}

function orderPackageBreakdownMarkup(order) {
  const calculation = order.shippingCalculation || order.raw?.metadata?.shippingCalculation;
  const packages = Array.isArray(calculation?.packages) ? calculation.packages : [];
  if (!packages.length) return "";
  return `<details class="admin-order-packages"><summary>${packages.length} package${packages.length === 1 ? "" : "s"}</summary>${packages.map((pkg) => `
    <p><strong>${escapeHtml(pkg.packagingGroup || "Package")} ${escapeHtml(pkg.packageNumber || "")}</strong><span>${escapeHtml(pkg.lengthCm)} x ${escapeHtml(pkg.widthCm)} x ${escapeHtml(pkg.heightCm)} cm / ${escapeHtml(pkg.actualPackedWeightKg)} kg actual / ${escapeHtml(pkg.volumetricWeightKg)} kg volumetric / ${escapeHtml(pkg.chargeableWeightKg)} kg charged / ${money.format(pkg.shippingAmount || 0)}</span></p>
  `).join("")}</details>`;
}

async function adminShippingPage() {
  const response = await fetch(`/api/admin/shipping?v=${Date.now()}`, { cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Shipping settings could not be loaded.");
  const settings = payload.settings || {};
  const metrics = payload.metrics || {};
  const connection = payload.connection || {};
  const events = payload.events || [];
  return `
    ${adminHero("Shipping", "Monitor the internal NIXP packaging engine, official JNE source, destination catalogue, and tariff cache.")}
    <div class="admin-workspace admin-shipping-workspace">
      <div>
        <form class="admin-panel" data-admin-shipping-settings-form>
          <div class="admin-panel-head"><h2>Engine settings</h2><span>${connection.authenticated ? "Official API authenticated" : "Official public source"}</span></div>
          ${input("originCode", "Confirmed JNE origin code", settings.originCode || "", "CGK10000")}
          ${input("originName", "Origin name", settings.originName || "NIXP Jakarta", "NIXP Jakarta")}
          ${input("volumetricDivisor", "Volumetric divisor", settings.volumetricDivisor || 6000, "6000", "number")}
          ${input("cacheTtlHours", "Fresh cache hours", settings.cacheTtlHours || 24, "24", "number")}
          ${input("maxStaleHours", "Maximum stale fallback hours", settings.maxStaleHours || 168, "168", "number")}
          ${input("quoteTtlMinutes", "Checkout quote minutes", settings.quoteTtlMinutes || 15, "15", "number")}
          <div class="admin-form-actions"><button class="button button-dark" type="submit">Save settings</button><p class="admin-form-note" data-admin-form-message aria-live="polite"></p></div>
        </form>
        <section class="admin-panel">
          <div class="admin-panel-head"><h2>Official source</h2><span>${connection.ok ? "Connected" : "Unavailable"}</span></div>
          <p class="admin-form-note">${escapeHtml(connection.source || "JNE official source")} / ${escapeHtml(connection.latencyMs || 0)} ms${connection.error ? ` / ${escapeHtml(connection.error)}` : ""}</p>
          <div class="admin-form-actions admin-shipping-actions">
            <button class="button button-outline" type="button" data-admin-shipping-action="health-check">Check connection</button>
            <button class="button button-outline" type="button" data-admin-shipping-action="sync-destinations">Sync destinations</button>
            <button class="button button-dark" type="button" data-admin-shipping-action="refresh-tariffs">Refresh used tariffs</button>
          </div>
          <p class="admin-form-note" data-admin-shipping-action-message aria-live="polite"></p>
        </section>
      </div>
      <div>
        <section class="section report-grid admin-shipping-metrics">
          ${metric("Active destinations", metrics.activeDestinations || 0)}
          ${metric("Cached routes", metrics.cachedRoutes || 0)}
          ${metric("Fresh tariffs", metrics.freshTariffs || 0)}
          ${metric("Stale tariffs", metrics.staleTariffs || 0)}
          ${metric("Unavailable routes", metrics.unavailableRoutes || 0)}
          ${metric("Failed requests", metrics.failedRequests || 0)}
        </section>
        <section class="admin-panel">
        <div class="admin-panel-head"><h2>Source audit</h2><span>${events.length} recent events</span></div>
        ${table(
          ["Time", "Operation", "Status", "Detail"],
          events.map((event) => [
            escapeHtml(new Date(event.created_at).toLocaleString("en-GB")),
            escapeHtml(event.event_type),
            statusBadge(event.status),
            `<small>${escapeHtml(JSON.stringify(event.details || {}).slice(0, 180))}</small>`
          ])
        )}
        </section>
      </div>
    </div>
  `;
}

function numericValue(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function input(name, label, value = "", placeholder = "", type = "text") {
  return `
    <label>${label}
      <input name="${name}" type="${type}" value="${escapeAttr(value)}" placeholder="${placeholder}" />
    </label>
  `;
}

function statusBadge(value) {
  const label = String(value || "-").trim() || "-";
  const className = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unknown";
  return `<span class="status ${className}">${escapeHtml(label)}</span>`;
}

function orderItemSummary(order = {}) {
  const lineItems = Array.isArray(order.lineItems) ? order.lineItems : [];
  const lineTitles = lineItems
    .map((item) => {
      const title = [item.artist, item.title].filter(Boolean).join(" / ") || item.sku || item.productId || "Item";
      const size = String(item.size || item.size_label || "").trim();
      const product = (order.products || []).find((entry) => entry.id === item.productId || entry.sku === item.sku);
      const sizeLabel = size ? ` / Size ${size}` : isTopApparel(product) ? " / SIZE NOT RECORDED" : "";
      const quantity = Number(item.quantity || 0);
      return `${title}${sizeLabel}${quantity > 1 ? ` x${quantity}` : ""}`;
    })
    .filter(Boolean);
  if (lineTitles.length) return lineTitles.join(", ");
  const productTitles = Array.isArray(order.products)
    ? order.products.map((product) => [product.artist, product.title].filter(Boolean).join(" / ")).filter(Boolean)
    : [];
  return productTitles.length ? productTitles.join(", ") : "-";
}

function isTopApparel(product) {
  return product?.category === "Apparel" && product?.apparelType === "Tops";
}

function orderHasMissingTopSize(order) {
  return (order.lineItems || []).some((item) => {
    const product = (order.products || []).find((entry) => entry.id === item.productId || entry.sku === item.sku);
    return isTopApparel(product) && !String(item.size || item.size_label || "").trim();
  });
}

function orderActionRequired(order) {
  const payment = String(order.paymentStatus || "").toLowerCase();
  const fulfillment = String(order.fulfillmentStatus || "").toLowerCase();
  const shipping = String(order.shippingStatus || "").toLowerCase();
  if (payment === "pending" || payment === "unpaid") return "Awaiting payment";
  if (payment === "refund pending") return "Refund required";
  if (payment === "paid" && orderHasMissingTopSize(order)) return "Confirm size before dispatch";
  if (payment === "paid" && order.shippingMethod === "Store Pickup") {
    if (fulfillment === "ready for pickup") return "Arrange collection with customer";
    if (fulfillment === "packed") return "Confirm pickup readiness";
    if (fulfillment === "processing" || fulfillment === "stock reserved") return "Prepare for store pickup";
  }
  if (fulfillment === "processing" || fulfillment === "stock reserved") return "Pack order";
  if (fulfillment === "packed" && shipping === "awaiting pickup") return "Hand to courier";
  if (shipping === "delivery failed") return "Delivery follow-up";
  if (shipping === "quote sent" || shipping === "awaiting quote") return "Send shipping quote";
  return "-";
}

function shippingAttributeFields(product = {}) {
  const shipping = effectivePosterShippingProfile(product, product.shipping || {});
  return `
    <fieldset class="admin-size-fieldset admin-form-span">
      <legend>Shipping attributes</legend>
      <div class="admin-size-grid">
        ${input("shippingWeightGrams", "Weight (grams)", shipping.weightGrams ?? "", "Measured packed item weight", "number")}
        ${input("shippingLengthCm", "Length (cm)", shipping.lengthCm ?? "", "Measured package length", "number")}
        ${input("shippingWidthCm", "Width (cm)", shipping.widthCm ?? "", "Measured package width", "number")}
        ${input("shippingHeightCm", "Height (cm)", shipping.heightCm ?? "", "Measured package height", "number")}
      </div>
      <div class="admin-size-grid">
        ${input("shippingClass", "Shipping class", shipping.shippingClass || "", "vinyl-cardboard-bubble")}
        ${input("shippingPackageType", "Packaging", shipping.packageType || "", "lp-mailer / poly-mailer")}
      </div>
      <div class="admin-size-grid">
        ${select("shippingPackagingGroup", "Packaging group", ["", "VINYL", "SMALL_MEDIA", "SOFT_APPAREL", "CAP_HARDBOX", "RING_HARDBOX", "POSTER_TUBE"], shipping.packagingGroup || "")}
        ${select("shippingVinylWeightClass", "Vinyl weight class", ["", "Standard", "Heavy"], shipping.vinylWeightClass || "")}
        ${select("manualShippingOverride", "Manual override", ["No", "Yes"], shipping.manualShippingOverride ? "Yes" : "No")}
      </div>
      <label>Measurement status
        <select name="shippingStatus">
          ${["needs_measurement", "verified", "format_reference"].map((status) => `<option ${status === (shipping.status || "needs_measurement") ? "selected" : ""}>${status}</option>`).join("")}
        </select>
      </label>
      <label>Measurement source
        <input name="shippingSource" value="${escapeAttr(shipping.source || "")}" placeholder="Scale / ruler / official product page URL" />
      </label>
    </fieldset>
  `;
}

function select(name, label, options, value = "") {
  return `
    <label>${label}
      <select name="${name}">
        ${options.map((option) => `<option ${option === value ? "selected" : ""}>${option}</option>`).join("")}
      </select>
    </label>
  `;
}

function orderPaymentInstructionsMarkup(instructions, total) {
  if (!instructions) return "";
  if (instructions.vaNumber) {
    return `<div class="order-payment-instructions"><p><span>Bank transfer</span><strong>${escapeHtml(instructions.bank || "Virtual Account")}</strong></p><p><span>Virtual account</span><strong>${escapeHtml(instructions.vaNumber)}</strong></p><p><span>Amount</span><strong>${money.format(total || 0)}</strong></p><button class="button button-outline" type="button" data-copy-payment-code="${escapeAttr(instructions.vaNumber)}">Copy VA number</button></div>`;
  }
  if (instructions.billKey) {
    return `<div class="order-payment-instructions"><p><span>Mandiri biller code</span><strong>${escapeHtml(instructions.billerCode || "-")}</strong></p><p><span>Bill key</span><strong>${escapeHtml(instructions.billKey)}</strong></p><p><span>Amount</span><strong>${money.format(total || 0)}</strong></p><button class="button button-outline" type="button" data-copy-payment-code="${escapeAttr(instructions.billKey)}">Copy bill key</button></div>`;
  }
  if (instructions.paymentCode) {
    return `<div class="order-payment-instructions"><p><span>Payment code</span><strong>${escapeHtml(instructions.paymentCode)}</strong></p><p><span>Amount</span><strong>${money.format(total || 0)}</strong></p><button class="button button-outline" type="button" data-copy-payment-code="${escapeAttr(instructions.paymentCode)}">Copy payment code</button></div>`;
  }
  if (instructions.actionUrl || instructions.qrCodeUrl) {
    return `<div class="order-payment-instructions"><p><span>Payment method</span><strong>${escapeHtml(instructions.paymentType === "qris" ? "QRIS" : instructions.paymentType || "E-wallet")}</strong></p><p><span>Amount</span><strong>${money.format(total || 0)}</strong></p>${instructions.qrCodeUrl ? `<div class="order-payment-qr"><img src="${escapeAttr(instructions.qrCodeUrl)}" alt="QRIS payment code" /><span>Scan with any compatible QRIS payment app.</span></div>` : ""}<div class="order-payment-instruction-actions">${instructions.actionUrl ? `<a class="button button-dark" href="${escapeAttr(instructions.actionUrl)}" target="_blank" rel="noreferrer">${escapeHtml(instructions.actionLabel || "Open payment app")}</a>` : ""}${instructions.qrCodeUrl ? `<a class="button button-outline" href="${escapeAttr(instructions.qrCodeUrl)}" target="_blank" rel="noreferrer">Open QR code</a>` : ""}</div></div>`;
  }
  return "";
}

function orderPaymentSupportMarkup(reference) {
  const subject = encodeURIComponent(`Payment assistance for ${reference}`);
  const message = encodeURIComponent(`Hello NIXP, I need payment assistance for order ${reference}.`);
  return `<aside class="order-payment-support" role="status"><strong>Need payment assistance?</strong><p>Contact NIXP directly from here; you do not need to find us on Instagram.</p><div><a class="button button-dark" href="https://wa.me/6282122876289?text=${message}" target="_blank" rel="noreferrer">WhatsApp NIXP</a><a class="button button-outline" href="mailto:orders@nix-p.com?subject=${subject}">Email NIXP</a></div></aside>`;
}

function apparelConditionEditorFields(product = {}, visible = false) {
  const measurements = apparelMeasurements(product);
  return `
    <fieldset class="admin-size-fieldset admin-form-span" data-admin-apparel-condition-fields ${visible ? "" : "hidden"}>
      <legend>Garment details</legend>
      <div class="admin-size-grid">
        ${input("garmentConditionNote", "Condition notes", apparelDetailValue(product, "garmentConditionNote"), "e.g. Small repair on left cuff")}
        <label>Original tags<input name="originalTags" type="checkbox" ${hasOriginalTags(product) ? "checked" : ""} /></label>
      </div>
      <div class="admin-size-grid">
        ${APPAREL_MEASUREMENT_FIELDS.map(([key, label]) => input(`apparelMeasurement${key[0].toUpperCase()}${key.slice(1)}`, `${label} (cm)`, measurements[key] || "", "", "number")).join("")}
      </div>
      <div class="admin-size-grid">
        ${input("alterations", "Alterations", apparelDetailValue(product, "alterations"), "e.g. Hem shortened")}
        ${input("flaws", "Flaws", apparelDetailValue(product, "flaws"), "e.g. Minor fading at collar")}
        ${input("fabricCare", "Fabric care", apparelDetailValue(product, "fabricCare"), "e.g. Cold wash, line dry")}
      </div>
    </fieldset>
  `;
}

function apparelDetailMarkup(product = {}) {
  const condition = normalizeApparelCondition(product.condition) || "Not specified";
  const rows = [
    ["Condition", condition],
    ["Condition notes", apparelDetailValue(product, "garmentConditionNote")],
    ["Material", String(product.material || "").trim()],
    ["Color", String(product.color || "").trim()],
    ["Measurements", apparelMeasurementSummary(product).join(" | ")],
    ["Original tags", hasOriginalTags(product) ? "Included" : ""],
    ["Alterations", apparelDetailValue(product, "alterations")],
    ["Flaws", apparelDetailValue(product, "flaws")],
    ["Fabric care", apparelDetailValue(product, "fabricCare")]
  ].filter(([, value]) => value);
  return rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");
}

function syncAdminConditionFields(form) {
  const selectElement = form?.elements?.condition;
  const field = form?.querySelector("[data-admin-condition-field]");
  if (!selectElement || !field) return;
  const isApparel = form.elements.category?.value === "Apparel";
  const previousValue = String(selectElement.value || "").trim();
  const current = form.elements.category?.value === "Objects" && !OBJECT_CONDITIONS.includes(previousValue) ? "" : previousValue;
  const options = isApparel
    ? apparelConditionOptions(current)
    : form.elements.category?.value === "Objects" ? objectConditionOptions(current)
    : ["", "New-Sealed", "New-Unsealed", "Used Mint", "Used Excellent", "Used Excellence", "Used Good", "Used Fair", "Used Poor"];
  field.querySelector("label").childNodes[0].nodeValue = isApparel ? "Garment condition" : "Condition";
  selectElement.innerHTML = options
    .map((option) => `<option value="${escapeAttr(option)}" ${option === current ? "selected" : ""}>${escapeHtml(option)}</option>`)
    .join("");
}

function statusPill(status) {
  return `<span class="status ${String(status).toLowerCase().replaceAll(" ", "-")}">${status}</span>`;
}

function productPublicationLabel(product) {
  const state = String(product?.raw?.publicationState || "").trim().toLowerCase();
  if (state === "deployment_pending") return "Deployment Pending";
  if (state === "live" && product?.publishStatus === "Published") return "Published Live";
  return product?.publishStatus || "Draft";
}

function statusSelect(type, id, value, options) {
  return `
    <select class="status-select" data-admin-status="${type}" data-id="${id}">
      ${options.map((option) => `<option ${option === value ? "selected" : ""}>${option}</option>`).join("")}
    </select>
  `;
}

function isSizeSoldOut(size) {
  const quantity = Number(size.quantity ?? size.qty ?? (size.soldOut ? 0 : 1));
  return size.soldOut || quantity <= 0;
}

function defaultAvailableSize(product) {
  if (!product?.sizes?.length) return "";
  return product.sizes.find((size) => !isSizeSoldOut(size))?.label || "";
}

function productStock(product, size = "") {
  if (!product) return 0;
  if (product.sizes?.length) {
    const selected = product.sizes.find((item) => item.label === size);
    if (!selected) return 0;
    return Math.max(0, Math.floor(Number(selected.quantity ?? selected.qty ?? (selected.soldOut ? 0 : 1)) || 0));
  }
  return Math.max(0, Math.floor(Number(product.qty ?? 1) || 0));
}

function totalProductStock(product) {
  if (!product) return 0;
  if (product.sizes?.length) {
    return product.sizes.reduce(
      (sum, size) => sum + Math.max(0, Math.floor(Number(size.quantity ?? size.qty ?? (size.soldOut ? 0 : 1)) || 0)),
      0
    );
  }
  return Math.max(0, Math.floor(Number(product.qty ?? 1) || 0));
}

async function establishCustomerOrderAccess() {
  const hash = new URLSearchParams(location.hash.startsWith("#") ? location.hash.slice(1) : "");
  const legacy = new URLSearchParams(location.search);
  const orderId = String(hash.get("order") || legacy.get("order") || "").trim();
  const token = String(hash.get("token") || legacy.get("token") || "").trim();
  if (!orderId || !token) return;
  const response = await fetch("/api/order-status", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "exchange-access-token", orderId, token })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Order status is unavailable.");
  history.replaceState(null, "", location.pathname);
}

function publicProductRoots(productId) {
  const roots = new Set();
  document.querySelectorAll("[data-product-id]").forEach((node) => {
    if (node.getAttribute("data-product-id") !== productId) return;
    const root = node.matches(".product-detail")
      ? node
      : node.closest(".product-card, .product-detail, .slide");
    if (root) roots.add(root);
  });
  return [...roots];
}

function setPublicProductSoldOutState(product) {
  const soldOut = !isPriceRequest(product) && totalProductStock(product) <= 0;
  const unavailable = product.open_to_offers !== true && !(Number.isInteger(Number(product.price)) && Number(product.price) > 0);
  if (product.category === "Apparel" && product.sizes?.length && !product.sizes.some((size) => size.label === state.selectedSizes[product.id] && !isSizeSoldOut(size))) {
    delete state.selectedSizes[product.id];
  }
  const roots = publicProductRoots(String(product.id));
  if (!roots.length) return;

  for (const root of roots) {
    if (root.classList.contains("product-detail") && product.category === "Apparel" && product.sizes?.length && !root.querySelector(".size-picker")) {
      const actions = root.querySelector(".detail-actions");
      if (actions) {
        actions.insertAdjacentHTML("beforebegin", sizePickerMarkup(product));
        root.querySelectorAll("[data-size-option]").forEach((button) => {
          button.addEventListener("click", () => {
            state.selectedSizes[button.dataset.sizeOption] = button.dataset.sizeValue;
            render();
          });
        });
      }
    }
    root.classList.toggle("is-sold-out", soldOut);
    root.querySelectorAll(".product-art").forEach((art) => {
      art.classList.toggle("is-sold-out", soldOut);
      const badge = art.querySelector(":scope > .sold-out-label");
      if (soldOut && !badge) {
        const label = document.createElement("span");
        label.className = "sold-out-label";
        label.textContent = "Sold out";
        art.append(label);
      } else if (!soldOut && badge) {
        badge.remove();
      }
    });

    root.querySelectorAll("[data-add-cart]").forEach((button) => {
      if (button.getAttribute("data-add-cart") !== String(product.id)) return;
      const needsSize = root.classList.contains("product-detail") && requiresApparelSize(product) && !state.selectedSizes[product.id];
      button.disabled = soldOut || unavailable || Boolean(needsSize);
      button.textContent = soldOut ? "Sold out" : unavailable ? "Unavailable" : needsSize ? (product.sizes?.length ? "Select a size" : "Sizes unavailable") : "Add to cart";
    });

    root.querySelectorAll("[data-offer-product]").forEach((action) => {
      if (action.getAttribute("data-offer-product") !== String(product.id)) return;
      if (soldOut) {
        if (action.hasAttribute("href")) action.dataset.availableHref = action.getAttribute("href");
        action.removeAttribute("href");
        action.setAttribute("aria-disabled", "true");
        action.setAttribute("tabindex", "-1");
        action.textContent = "Sold out";
      } else {
        action.setAttribute("href", action.dataset.availableHref || `/make-an-offer?product=${encodeURIComponent(product.id)}`);
        action.removeAttribute("aria-disabled");
        action.removeAttribute("tabindex");
        action.textContent = "Make an Offer";
      }
    });

    const sizeButtons = [...root.querySelectorAll("[data-size-option]")]
      .filter((button) => button.getAttribute("data-size-option") === String(product.id));
    if (sizeButtons.length && product.sizes?.length) {
      const sizes = new Map(product.sizes.map((size) => [String(size.label), size]));
      for (const button of sizeButtons) {
        const size = sizes.get(button.getAttribute("data-size-value"));
        const sizeSoldOut = !size || isSizeSoldOut(size);
        button.disabled = sizeSoldOut;
        button.classList.toggle("is-sold-out", sizeSoldOut);
      }
      const selected = sizeButtons.find((button) => button.classList.contains("is-selected"));
      if (selected?.disabled) {
        selected.classList.remove("is-selected");
        const available = product.category === "Apparel" ? null : sizeButtons.find((button) => !button.disabled);
        if (available) {
          available.classList.add("is-selected");
          state.selectedSizes[product.id] = available.getAttribute("data-size-value");
        } else {
          delete state.selectedSizes[product.id];
        }
      }
    }
  }
}

function applyPublicCommerceStateToDom(event) {
  if (workspaceForPath(normalizePath(location.pathname)) || workspaceForHost()) return;
  const verifiedIds = new Set((event?.detail?.productIds || []).map(String));
  if (!verifiedIds.size) return;
  for (const product of adminStore.getSnapshot().products || []) {
    if (!verifiedIds.has(String(product.id))) continue;
    setPublicProductSoldOutState(product);
  }
}

function visiblePublicProductIds() {
  return [...new Set(
    [...document.querySelectorAll("[data-product-id]")]
      .map((node) => node.getAttribute("data-product-id"))
      .filter(Boolean)
  )];
}

const PUBLIC_COMMERCE_REFRESH_MS = 15_000;

function refreshVisiblePublicCommerce() {
  if (document.visibilityState === "hidden") return;
  const ids = visiblePublicProductIds();
  if (!ids.length) return;
  adminStore.refreshPublicCommerce(ids);
}

function sizeInventoryFields(product = {}) {
  const sizeOptions = ["S", "M", "L", "XL", "XXL", "One Size", "7", "9", "11"];
  const savedSizes = new Map((product.sizes || []).map((size) => [size.label, size]));
  return `
    <fieldset class="admin-size-fieldset">
      <legend>Size quantity</legend>
      <div class="admin-size-grid">
        ${sizeOptions
          .map((label) => {
            const saved = savedSizes.get(label);
            const quantity = saved ? Number(saved.quantity ?? saved.qty ?? (saved.soldOut ? 0 : 1)) : "";
            return `
              <label>${label}
                <input name="sizeQty:${label}" type="number" min="0" step="1" value="${escapeAttr(quantity)}" />
              </label>
            `;
          })
          .join("")}
      </div>
    </fieldset>
  `;
}

function sortHeader(scope, key, label) {
  const current = state.adminSort[scope] || "";
  const activeKey = current.replace(":desc", "");
  const isActive = activeKey === key;
  const direction = current.endsWith(":desc") ? "desc" : "asc";
  const marker = isActive ? (direction === "desc" ? "↓" : "↑") : "";
  return `<button class="table-sort-button ${isActive ? "is-active" : ""}" type="button" data-scope="${scope}" data-admin-sort-button="${key}">${label}${marker ? ` ${marker}` : ""}</button>`;
}

function adminListControls(scope, placeholder, sortOptions) {
  return `
    <div class="admin-list-tools" data-admin-list-tools="${scope}">
      <label class="admin-search">
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <circle cx="10.5" cy="10.5" r="6.5"></circle>
          <path d="M15.5 15.5L21 21"></path>
        </svg>
        <input
          type="search"
          value="${escapeAttr(state.adminSearch[scope] || "")}"
          placeholder="${placeholder}"
          data-admin-search="${scope}"
        />
      </label>
      <label class="admin-sort">Sort
        <select data-admin-sort="${scope}">
          ${sortOptions
            .map(([value, label]) => `<option value="${value}" ${state.adminSort[scope] === value ? "selected" : ""}>${label}</option>`)
            .join("")}
        </select>
      </label>
    </div>
  `;
}

function filterItems(items, scope, fields) {
  const query = String(state.adminSearch[scope] || "").trim().toLowerCase();
  if (!query) return items;
  return items.filter((item) => fields(item).join(" ").toLowerCase().includes(query));
}

function recordLabelMarkup(product) {
  if (product.category !== "Records" || !product.label) return escapeHtml(product.label || "-");
  const label = canonicalLabelName(product.label);
  return `<a class="record-label-link" href="/labels/${encodeURIComponent(labelSlug(label))}" data-link>${escapeHtml(label)}</a>`;
}

function privacyPolicyPage() {
  return `
    <section class="section editorial-page terms-page">
      <div class="editorial-shell terms-shell">
        <h1>Privacy &amp; Cookies</h1>
        ${privacyPolicyContent}
      </div>
    </section>
  `;
}

function adminCommerceHealthMarkup(health) {
  if (!health) {
    return `<section class="editor-deploy-panel" data-tone="warning"><div><strong>Payment health unavailable</strong><span>The protected health check could not be loaded. Checkout remains unchanged.</span></div></section>`;
  }
  const counts = health.counts || {};
  const summary = health.issues?.length
    ? health.issues.join(" ")
    : `${counts.pendingPayments || 0} pending payments, ${counts.activeReservations || 0} active reservations, no payment errors detected.`;
  return `<form class="editor-deploy-panel" data-admin-payment-reconcile-form data-tone="${health.ok ? "success" : "warning"}"><div><strong>Midtrans ${escapeHtml(health.configuration?.environment || "sandbox")}</strong><span>${escapeHtml(summary)}</span></div><button class="button button-outline" type="submit">Reconcile payments</button><p class="admin-form-note" data-admin-form-message aria-live="polite"></p></form>`;
}

function productRelatedArtists(product) {
  return Array.isArray(product.relatedArtists)
    ? product.relatedArtists.map((artist) => String(artist || "").trim()).filter(Boolean)
    : [];
}

function inventoryArtistNames(products) {
  const artists = new Map();
  for (const product of products) {
    const artist = String(product.artist || "").trim();
    if (!artist) continue;
    for (const credit of productArtistCreditNames(product)) artists.set(artistIdentityKey(credit), canonicalArtistName(credit));
  }
  return artists;
}

function recordRelatedArtistsMarkup(product, availableArtistNames = new Set()) {
  if (product.category !== "Records") return "";
  const artists = productRelatedArtists(product);
  if (!artists.length) return "";
  return `
    <div class="related-artist-section">
    <p class="related-artist-heading">Related Artists</p>
    <div class="related-artist-tags" aria-label="Related artists">
      ${artists
        .map((artist) => {
          const inventoryArtist = artistCreditNames(artist)
            .map((name) => availableArtistNames.get?.(artistIdentityKey(name)))
            .find(Boolean);
          return inventoryArtist
            ? `<a href="/artists/${artistSlug(inventoryArtist)}" data-link data-related-artist-link>${escapeHtml(artist)}</a>`
            : `<span>${escapeHtml(artist)}</span>`;
        })
        .join("")}
    </div>
    </div>
  `;
}

function artistSlug(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function recordSortComparator(sort) {
  const comparisonPrice = (product) => {
    const raw = product?.raw || {};
    const openToOffers = product?.open_to_offers === true || raw.open_to_offers === true;
    const minimumOffer = Number(product?.minimumAcceptableOffer ?? product?.minimum_acceptable_offer ?? raw.minimumAcceptableOffer ?? 0);
    return openToOffers && Number.isFinite(minimumOffer) && minimumOffer > 0
      ? minimumOffer
      : Number(product?.price || 0);
  };
  return (a, b) => {
    if (sort === "price-desc") return comparisonPrice(b) - comparisonPrice(a) || a.title.localeCompare(b.title);
    if (sort === "price-asc") return comparisonPrice(a) - comparisonPrice(b) || a.title.localeCompare(b.title);
    if (sort === "year-desc") return Number(b.year || 0) - Number(a.year || 0) || a.artist.localeCompare(b.artist);
    if (sort === "year-asc") return Number(a.year || 0) - Number(b.year || 0) || a.artist.localeCompare(b.artist);
    const artistCompare = a.artist.localeCompare(b.artist);
    return sort === "artist-desc" ? -artistCompare : artistCompare;
  };
}

function safeExternalUrl(value) {
  try {
    const url = new URL(String(value || ""), location.origin);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function productReviewMarkup(product) {
  const quote = String(product.reviewQuote || "").trim();
  if (!quote) return "";
  const source = String(product.reviewSource || "").trim();
  const url = safeExternalUrl(product.reviewUrl);
  const sourceMarkup = source
    ? url
      ? `<a href="${escapeAttr(url)}" target="_blank" rel="noreferrer">${escapeHtml(source)}</a>`
      : escapeHtml(source)
    : "Sourced review";
  return `<blockquote class="product-review"><p>"${escapeHtml(quote)}"</p><cite>${sourceMarkup}</cite></blockquote>`;
}

function productImages(product) {
  const images = [
    ...(Array.isArray(product.images) ? product.images : []),
    product.image
  ]
    .map((image) => String(image || "").trim())
    .filter(Boolean);
  return [...new Set(images)].slice(0, 5);
}

function galleryUploadFields(product = {}, title = "Upload gallery") {
  const currentImages = productImages(product);
  return `
    <fieldset class="admin-gallery-fieldset">
      <legend>${title}</legend>
      <div class="admin-gallery-slots">
        ${Array.from({ length: 5 }, (_, index) => {
          const slot = index + 1;
          const currentImage = currentImages[index] || "";
          return `
            <label>
              <span>${slot}</span>
              <input name="imageFile${slot}" type="file" accept="image/*" />
              ${currentImage ? `<em>${escapeHtml(currentImage)}</em>` : ""}
            </label>
          `;
        }).join("")}
      </div>
      <p class="admin-form-note">Upload 1-5 images. Public product pages show them in this order.</p>
    </fieldset>
  `;
}

function galleryFilesFromForm(form) {
  return Array.from({ length: 5 }, (_, index) => ({
    index,
    file: form.elements[`imageFile${index + 1}`]?.files?.[0]
  })).filter((slot) => slot.file);
}

async function uploadGallerySlots(form, product = {}) {
  const slots = galleryFilesFromForm(form);
  const currentImages = productImages(product).slice(0, 5);
  if (!slots.length) return currentImages;

  for (const slot of slots) {
    currentImages[slot.index] = await adminStore.uploadProductImage(slot.file, product);
  }

  return currentImages
    .map((image) => String(image || "").trim())
    .filter(Boolean)
    .slice(0, 5);
}

function setFormMessage(form, message, tone = "") {
  const target = form.querySelector("[data-admin-form-message]");
  if (!target) return;
  target.textContent = message;
  target.dataset.tone = tone;
}

async function submitAdminShippingForm(form, action, successMessage) {
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  setFormMessage(form, "Saving...");
  try {
    const response = await fetch("/api/admin/shipping", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, ...Object.fromEntries(new FormData(form).entries()) })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Shipping data could not be saved.");
    setFormMessage(form, successMessage, "success");
    setTimeout(() => render({ preserveScroll: true }), 350);
  } catch (error) {
    setFormMessage(form, error instanceof Error ? error.message : "Shipping data could not be saved.", "error");
    if (button) button.disabled = false;
  }
}

function navigateInternal(href, { preserveScroll = false } = {}) {
  if (!href || href.startsWith("http") || href.startsWith("mailto:")) return false;
  state.zoomedProductId = null;
  history.pushState({}, "", href);
  render({ preserveScroll, scrollToTop: !preserveScroll });
  return true;
}

function setupAdminOrdersLiveRefresh(path) {
  if (adminOrdersRefreshTimer) {
    clearInterval(adminOrdersRefreshTimer);
    adminOrdersRefreshTimer = null;
  }
  if (adminOrdersVisibilityHandler) {
    document.removeEventListener("visibilitychange", adminOrdersVisibilityHandler);
    window.removeEventListener("focus", adminOrdersVisibilityHandler);
    adminOrdersVisibilityHandler = null;
  }
  if (path !== "/admin/orders" || !hasWorkspaceAccess("admin")) return;
  const refreshOrders = () => {
    if (document.hidden || normalizePath(location.pathname) !== "/admin/orders" || document.querySelector("[data-admin-order-dialog]")?.open) return;
    adminStore.refreshOrdersIfChanged().then(({ changed }) => {
      if (changed && !document.querySelector("[data-admin-order-dialog]")?.open) render({ preserveScroll: true });
    }).catch(() => undefined);
  };
  adminOrdersRefreshTimer = setInterval(refreshOrders, 3_000);
  adminOrdersVisibilityHandler = refreshOrders;
  document.addEventListener("visibilitychange", adminOrdersVisibilityHandler);
  window.addEventListener("focus", adminOrdersVisibilityHandler);
}

function deployStatusMarkup(status) {
  if (!status) return "";
  if (status.error) {
    return `<p class="deploy-status" data-tone="error">${escapeHtml(status.error)}</p>`;
  }
  const missing = [...(status.supabase?.missing || []), ...(status.github?.missing || [])];
  const repository = status.github?.repository || "eghisn/Nix-p-platform";
  const branch = status.github?.branch || "main";
  if (status.ready) {
    return `<p class="deploy-status" data-tone="success">Ready: Supabase + GitHub ${escapeHtml(repository)} / ${escapeHtml(branch)}.</p>`;
  }
  const missingText = missing.length ? missing.join(", ") : "deployment configuration";
  return `<p class="deploy-status" data-tone="warning">Needs Vercel env: ${escapeHtml(missingText)}.</p>`;
}

function sortItems(items, key, sorters) {
  const rawKey = String(key || "");
  const isDesc = rawKey.endsWith(":desc");
  const sortKey = rawKey.replace(":desc", "");
  const sorter = sorters[sortKey] || sorters.title || sorters.name || ((item) => item.id);
  return [...items].sort((a, b) => {
    const av = sorter(a);
    const bv = sorter(b);
    const result =
      typeof av === "number" && typeof bv === "number"
        ? av - bv
        : String(av || "").localeCompare(String(bv || ""), undefined, { numeric: true });
    return isDesc ? -result : result;
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttr(value) {
  return escapeHtml(value);
}

function customerPaymentRefreshMessage(refresh = {}) {
  if (refresh.checked) {
    if (refresh.action === "paid") return "Payment confirmed by Midtrans.";
    if (refresh.action === "released") return "Midtrans reports this payment is no longer available.";
    if (refresh.action === "refunded" || refresh.action === "partially-refunded") return "Midtrans payment status has been updated.";
    return "Payment status checked directly with Midtrans.";
  }
  if (refresh.reason === "provider-session-not-found") return "No Midtrans payment session has been opened for this order yet.";
  if (refresh.reason === "midtrans-not-configured") return "Online payment is not available for this order.";
  return "This order no longer needs a payment status check.";
}

function notFoundPage() {
  return pageHero({
    eyebrow: "404",
    title: "Page not found",
    text: "This route is not part of the NIXP prototype yet.",
    actionHref: "/",
    actionLabel: "Return home"
  });
}

function activateDeferredProductCards() {
  const cards = [...document.querySelectorAll("[data-deferred-product-card]")];
  if (!cards.length) {
    bindProductImageFallbacks(document);
    return;
  }

  const activate = (card) => {
    card.querySelectorAll("[data-deferred-product-content]").forEach((container) => {
      const template = container.querySelector("template");
      if (!template) return;
      container.replaceWith(template.content.cloneNode(true));
    });
    card.removeAttribute("data-deferred-product-card");
    bindProductImageFallbacks(card);
    bindDeferredProductCardInteractions(card);
  };

  if (!("IntersectionObserver" in window)) {
    cards.forEach(activate);
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        activate(entry.target);
      }
    },
    { rootMargin: "900px 0px" }
  );
  cards.forEach((card) => observer.observe(card));
  bindProductImageFallbacks(document);
}

function bindDeferredProductCardInteractions(card) {
  card.querySelectorAll("[data-link]").forEach((link) => {
    if (link.dataset.deferredLinkBound === "true") return;
    link.dataset.deferredLinkBound = "true";
    link.addEventListener("click", (event) => {
      const href = link.getAttribute("href");
      if (!href || href.startsWith("http") || href.startsWith("mailto:")) return;
      event.preventDefault();
      navigateInternal(href);
    });
  });
  card.querySelectorAll("[data-add-cart]").forEach(bindAddToCartButton);
}

function bindAddToCartButton(button) {
  if (button.dataset.cartBound === "true") return;
  button.dataset.cartBound = "true";
  button.addEventListener("click", async () => {
    if (button.dataset.cartPending === "true") return;
    button.dataset.cartPending = "true";
    try {
      const product = await catalogService.getProduct(button.dataset.addCart);
      if (requiresApparelSize(product) && !button.closest(".product-detail")) {
        navigateInternal(publicProductPath(product));
        return;
      }
      if (requiresApparelSize(product) && !state.selectedSizes[product.id]) return;
      const selectedSize = product?.sizes?.length ? state.selectedSizes[product.id] || defaultAvailableSize(product) : "";
      const key = cartKey(button.dataset.addCart, selectedSize);
      const nextCart = commitCartAddition({
        product,
        key,
        stock: productStock(product, selectedSize),
        cart: state.cart,
        clearCheckoutSession,
        persistCart
      });
      if (nextCart) {
        state.cart = nextCart;
        trackSuccessfulAddToCart(product, 1);
      }
      state.cartOpen = true;
      render();
    } finally {
      delete button.dataset.cartPending;
    }
  });
}

function bindProductImageFallbacks(root) {
  root.querySelectorAll?.("img[data-image-fallback]").forEach((image) => {
    if (image.dataset.fallbackBound === "true") return;
    image.dataset.fallbackBound = "true";
    image.addEventListener(
      "error",
      () => {
        const fallback = image.dataset.imageFallback;
        if (!fallback || image.src.endsWith(fallback)) return;
        image.removeAttribute("srcset");
        image.removeAttribute("sizes");
        image.src = fallback;
      },
      { once: true }
    );
  });
}

function bindEvents() {
  activateDeferredProductCards();
  homeSliderCleanup?.();
  homeApparelSliderCleanup?.();
  homeSliderCleanup = bindHomeSlider(document.querySelector(".home-slider:not(.home-apparel)"));
  const apparel = document.querySelector(".home-apparel");
  if (apparel) {
    const activate = (name) => {
      homeApparelSliderCleanup?.();
      apparel.querySelectorAll("[data-home-apparel-carousel]").forEach(section => { section.hidden = section.dataset.homeApparelCarousel !== name; });
      apparel.querySelectorAll("[data-home-apparel-filter]").forEach(button => {
        const selected = button.dataset.homeApparelFilter === name;
        button.classList.toggle("is-active", selected);
        button.setAttribute("aria-pressed", String(selected));
      });
      homeApparelSliderCleanup = bindHomeSlider([...apparel.querySelectorAll("[data-home-apparel-carousel]")].find(section => !section.hidden));
    };
    apparel.querySelectorAll("[data-home-apparel-filter]").forEach(button => button.addEventListener("click", () => activate(button.dataset.homeApparelFilter)));
    activate("Nix Powell");
  }
  const orderDialog = document.querySelector("[data-admin-order-dialog]");
  orderDialog?.querySelector("[data-admin-order-close]")?.addEventListener("click", () => orderDialog.close());
  orderDialog?.addEventListener("close", () => {
    delete orderDialog.dataset.activeOrderId;
    orderDialog.querySelector("[data-admin-order-content]")?.replaceChildren();
  });
  const renderAdminOrderDetail = async (order, notice = "", tone = "") => {
    if (!orderDialog?.open) return;
    const content = orderDialog.querySelector("[data-admin-order-content]");
    if (!content) return;
    const detail = adminOrderDetailMarkup(order);
    content.innerHTML = detail.markup;
    content.querySelector("[data-admin-order-copy]")?.addEventListener("click", async () => {
      const message = content.querySelector("[data-admin-order-copy-message]");
      try {
        await navigator.clipboard.writeText(detail.addressText);
        message.textContent = "Address copied.";
      } catch {
        message.textContent = "Could not copy automatically. Select the address above instead.";
      }
    });
    const dispatchForm = content.querySelector("[data-admin-order-dispatch-form]");
    const dispatchMessage = content.querySelector("[data-admin-order-dispatch-message]");
    if (dispatchMessage && notice) {
      dispatchMessage.textContent = notice;
      dispatchMessage.dataset.tone = tone;
    }
    dispatchForm?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const submit = form.querySelector('button[type="submit"]');
      const message = form.querySelector("[data-admin-order-dispatch-message]");
      const data = Object.fromEntries(new FormData(form).entries());
      const pickup = form.hasAttribute("data-store-pickup");
      const statusLabel = data.shippingStatus === "Delivered" ? "delivered" : "in transit";
      if (!window.confirm(pickup ? (data.fulfillmentStatus === "Fulfilled" ? "Confirm the customer has collected this order?" : "Mark this order ready for pickup? Contact the customer to arrange collection.") : `Save this order as ${statusLabel} and email the customer its tracking number?`)) return;
      submit.disabled = true;
      if (message) message.textContent = pickup ? "Saving pickup status..." : "Saving dispatch and preparing customer email...";
      try {
        const result = await adminStore.updateOrderOperation(data);
        const updated = await adminStore.orderDetail(order.id);
        await adminStore.refreshOrders();
        if (pickup) {
          await renderAdminOrderDetail(updated, "Pickup status saved.", "success");
          return;
        }
        const notification = result.notification || {};
        const notificationMessage = notification.delivered || notification.reason === "already-delivered"
          ? "Dispatch saved and shipping email sent to the customer."
          : notification.reason === "customer-email-missing"
            ? "Dispatch saved. This order has no customer email, so no shipping email was sent."
            : notification.reason === "shipping-details-unchanged"
              ? "No dispatch detail changed, so no duplicate email was sent."
              : "Dispatch saved. The shipping email is queued for delivery.";
        await renderAdminOrderDetail(updated, notificationMessage, notification.delivered ? "success" : "warning");
      } catch (error) {
        if (message) {
          message.textContent = error instanceof Error ? error.message : "Could not save dispatch.";
          message.dataset.tone = "error";
        }
      } finally {
        submit.disabled = false;
      }
    });
  };
  document.querySelectorAll("[data-admin-order-view]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (!orderDialog) return;
      const content = orderDialog.querySelector("[data-admin-order-content]");
      const title = orderDialog.querySelector("#admin-order-dialog-title");
      const orderId = button.getAttribute("data-admin-order-view");
      orderDialog.dataset.activeOrderId = orderId;
      title.textContent = "Loading order";
      content.textContent = "Loading delivery details...";
      orderDialog.showModal();
      try {
        const order = await adminStore.orderDetail(orderId);
        if (!orderDialog.open || orderDialog.dataset.activeOrderId !== orderId) return;
        title.textContent = order.reference || order.id;
        await renderAdminOrderDetail(order);
      } catch (error) {
        if (orderDialog.open && orderDialog.dataset.activeOrderId === orderId) content.textContent = error instanceof Error ? error.message : "Could not load order details.";
      }
    });
  });
  document.querySelector("[data-login-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const message = form.querySelector("[data-login-message]");
    const data = Object.fromEntries(new FormData(form).entries());
    message.textContent = "Checking login...";
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspace: form.dataset.workspace,
          username: data.username,
          password: data.password
        })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Login failed");
      state.auth = { loaded: true, authenticated: true, workspace: payload.workspace, username: payload.username };
      history.pushState({}, "", form.dataset.next || (payload.workspace === "finance" ? "/finance" : "/admin"));
      await render();
      adminStore.refresh().catch(() => {});
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : "Login failed";
    }
  });

  document.querySelectorAll("[data-auth-logout]").forEach((button) => {
    button.addEventListener("click", async () => {
      await fetch("/api/auth/logout", { method: "POST" });
      state.auth = { loaded: true, authenticated: false, workspace: null, username: null };
      history.pushState({}, "", "/");
      render();
    });
  });

  document.querySelectorAll("[data-related-artist-link]").forEach((link) => {
    link.addEventListener("click", (event) => {
      const href = link.getAttribute("href");
      if (!href) return;
      event.preventDefault();
      event.stopPropagation();
      navigateInternal(href);
    });
  });

  document.querySelectorAll("[data-link]").forEach((link) => {
    link.addEventListener("click", (event) => {
      const href = link.getAttribute("href");
      if (!href || href.startsWith("http") || href.startsWith("mailto:")) return;
      event.preventDefault();
      if (link.hasAttribute("data-cart-checkout")) setCartOpen(false);
      navigateInternal(href);
    });
  });

  document.querySelector("[data-nav-toggle]")?.addEventListener("click", (event) => {
    const header = document.querySelector(".site-header");
    const isOpen = header?.classList.toggle("is-open") || false;
    event.currentTarget.setAttribute("aria-expanded", String(isOpen));
    event.currentTarget.setAttribute("aria-label", isOpen ? "Close navigation" : "Open navigation");
  });

  document.querySelector("[data-cart-open]")?.addEventListener("click", () => {
    setCartOpen(true);
  });

  document.querySelector("[data-search-open]")?.addEventListener("click", () => {
    setSearchOpen(true);
  });

  document.querySelectorAll("[data-search-close]").forEach((button) => {
    button.addEventListener("click", () => {
      setSearchOpen(false);
    });
  });

  bindSearch();

  document.querySelectorAll("[data-cart-close]").forEach((button) => {
    button.addEventListener("click", () => {
      setCartOpen(false);
    });
  });

  document.querySelectorAll("[data-record-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      state.recordsFilter = button.dataset.recordFilter;
      render({ preserveScroll: true });
    });
  });

  document.querySelectorAll("[data-record-letter]").forEach((button) => {
    button.addEventListener("click", () => {
      const artistInitialFilter = validRecordArtistInitial(button.dataset.recordLetter);
      const url = new URL(location.href);
      if (artistInitialFilter) url.searchParams.set("letter", artistInitialFilter);
      else url.searchParams.delete("letter");
      navigateInternal(`${url.pathname}${url.search}${url.hash}`, { preserveScroll: true });
    });
  });

  document.querySelector("[data-record-sort]")?.addEventListener("change", (event) => {
    state.recordsSort = event.currentTarget.value;
    render({ preserveScroll: true });
  });

  document.querySelectorAll("[data-home-collection]").forEach((button) => {
    button.addEventListener("click", () => {
      state.homeCollectionFilter = button.dataset.homeCollection;
      render();
    });
  });

  document.querySelectorAll("[data-apparel-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      state.apparelFilter = button.dataset.apparelFilter;
      render();
    });
  });

  document.querySelectorAll("[data-apparel-collection]").forEach((button) => {
    button.addEventListener("click", () => {
      const collection = button.dataset.apparelCollection;
      state.apparelCollection = state.apparelCollection === collection ? "" : collection;
      render({ preserveScroll: true });
    });
  });

  document.querySelectorAll("[data-size-option]").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedSizes[button.dataset.sizeOption] = button.dataset.sizeValue;
      render();
    });
  });

  document.querySelectorAll("[data-product-zoom]").forEach((button) => {
    button.addEventListener("click", () => {
      state.zoomedProductId = state.zoomedProductId === button.dataset.productZoom ? null : button.dataset.productZoom;
      render();
    });
  });

  document.querySelectorAll("[data-add-cart]").forEach(bindAddToCartButton);

  document.querySelectorAll("[data-cart-quantity-step]").forEach((button) => {
    button.addEventListener("click", () => {
      const id = button.dataset.cartQuantityStep;
      const input = document.querySelector(`[data-cart-quantity="${CSS.escape(id)}"]`);
      const max = Math.max(1, Number(input?.max || 1));
      const nextQuantity = Math.min(max, Math.max(1, cartItemQuantity(id) + Number(button.dataset.delta || 0)));
      setCartItemQuantity(id, nextQuantity);
      render();
    });
  });

  document.querySelectorAll("[data-cart-quantity]").forEach((input) => {
    input.addEventListener("change", () => {
      const max = Math.max(1, Number(input.max || 1));
      const nextQuantity = Math.min(max, Math.max(1, Math.floor(Number(input.value) || 1)));
      setCartItemQuantity(input.dataset.cartQuantity, nextQuantity);
      render();
    });
  });

  document.querySelectorAll("[data-remove-cart]").forEach((button) => {
    button.addEventListener("click", () => {
      setCartItemQuantity(button.dataset.removeCart, 0);
      render();
    });
  });

  document.querySelector("[data-checkout-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (form.dataset.submitting === "true") return;
    const formData = new FormData(form);
    const shippingQuoteToken = state.checkoutShippingQuote?.quoteToken || "";
    const customer = {
      name: formData.get("name"),
      email: formData.get("email"),
      whatsapp: formData.get("whatsapp"),
      notes: formData.get("notes")
    };
    const shippingMethod = String(formData.get("shippingMethod") || "");
    const selectedRegion = indonesiaRegionByCode.get(String(formData.get("shippingCity") || ""));
    const shippingAddress = shippingMethod === "Store Pickup" ? {} : {
      recipient: formData.get("shippingRecipient"),
      phone: formData.get("shippingPhone"),
      address1: formData.get("shippingAddress1"),
      address2: formData.get("shippingAddress2"),
      district: formData.get("shippingDistrict"),
      city: selectedRegion?.city || "",
      province: selectedRegion?.province || "",
      regionCode: selectedRegion?.code || "",
      postalCode: formData.get("shippingPostalCode"),
      country: formData.get("shippingCountry")
    };
    const button = form.querySelector('button[type="submit"]');
    form.dataset.submitting = "true";
    button.disabled = true;
    state.checkoutMessage = "Preparing your order...";
    state.checkoutTone = "";
    setFormMessage(form, state.checkoutMessage);
    try {
      const { rows } = await cartSummary();
      const orderId = getCheckoutOrderToken();
      const response = await fetch("/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: rows.map((row) => ({ id: row.productId, size: row.size, quantity: row.quantity })),
          customer,
          shippingMethod,
          shippingOption: formData.get("shippingOption"),
          shippingQuoteToken,
          shippingAddress,
          orderId,
          orderAccessToken: state.checkoutOrderAccessToken,
          marketingAttribution: checkoutMarketingAttribution()
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Checkout failed.");
      if (payload.customerAccessToken) rememberCheckoutOrderAccessToken(payload.customerAccessToken);
      // The event is emitted only after the server created or resumed an order.
      // Clicking "Request delivery quote" alone is never counted as checkout.
      trackAnalytics("checkout_started");
      const expiresAt = payload.order.paymentExpiresAt
        ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(payload.order.paymentExpiresAt))
        : "the end of the reservation window";
      if (payload.requiresShippingQuote && payload.statusUrl) {
        state.cart = [];
        clearCheckoutSession();
        persistCart();
        window.location.assign(payload.statusUrl);
        return;
      }
      if (payload.payment?.redirectUrl) {
        state.checkoutMessage = `Your order is reserved until ${expiresAt}. Opening secure payment...`;
        state.checkoutTone = "success";
        replaceCheckoutHistoryWithOrderStatus(payload.statusUrl);
        await render({ preserveScroll: true });
        window.location.assign(payload.payment.redirectUrl);
        return;
      }
      if (payload.order.paymentStatus === "Paid") {
        state.cart = [];
        clearCheckoutSession();
        persistCart();
        state.checkoutMessage = `Payment for order ${payload.order.id} is confirmed.`;
      } else if (payload.payment?.error) {
        state.checkoutMessage = `Order ${payload.order.id} is reserved until ${expiresAt}. ${payload.payment.error}`;
      } else {
        state.checkoutMessage = `Order ${payload.order.id} is reserved until ${expiresAt}. Online payment will open here as soon as Midtrans is activated.`;
      }
      state.checkoutTone = "success";
      await adminStore.refresh();
      await render({ preserveScroll: true });
    } catch (error) {
      state.checkoutMessage = error instanceof Error ? error.message : "Checkout failed.";
      state.checkoutTone = "error";
      delete form.dataset.submitting;
      setFormMessage(form, state.checkoutMessage, "error");
      form.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });

  const shippingMethod = document.querySelector("[data-checkout-shipping-method]");
  const checkoutForm = document.querySelector("[data-checkout-form]");
  const checkoutCity = document.querySelector("[data-checkout-city]");
  const checkoutCitySearch = document.querySelector("[data-checkout-city-search]");
  const checkoutCityResults = document.querySelector("[data-checkout-city-results]");
  const checkoutShippingRetry = document.querySelector("[data-checkout-shipping-retry]");
  const checkoutProvince = document.querySelector("[data-checkout-province]");
  const checkoutService = document.querySelector("[data-checkout-shipping-option]");
  const checkoutServiceField = document.querySelector("[data-checkout-service-field]");
  const checkoutManualContact = document.querySelector("[data-checkout-manual-contact]");
  const checkoutQuote = document.querySelector("[data-checkout-shipping-quote]");
  const checkoutDeliveryTotal = document.querySelector("[data-checkout-delivery-total]");
  const checkoutGrandTotal = document.querySelector("[data-checkout-grand-total]");
  const checkoutMobileDeliveryTotal = document.querySelector("[data-checkout-mobile-delivery-total]");
  const checkoutMobileGrandTotal = document.querySelector("[data-checkout-mobile-grand-total]");
  const checkoutSummary = document.querySelector("[data-checkout-summary]");
  if (checkoutSummary && window.matchMedia("(max-width: 960px)").matches) checkoutSummary.open = false;
  let checkoutQuoteRequest = 0;
  let checkoutQuoteTimer;
  let checkoutQuoteExpiryTimer;
  const showCheckoutQuote = (message, tone = "") => {
    if (!checkoutQuote) return;
    checkoutQuote.dataset.tone = tone;
    const messageNode = checkoutQuote.querySelector("span");
    if (messageNode) messageNode.textContent = message;
  };
  const setCheckoutTotals = (delivery, grandTotal) => {
    if (checkoutDeliveryTotal) checkoutDeliveryTotal.textContent = delivery;
    if (checkoutGrandTotal) checkoutGrandTotal.textContent = grandTotal;
    if (checkoutMobileDeliveryTotal) checkoutMobileDeliveryTotal.textContent = delivery;
    if (checkoutMobileGrandTotal) checkoutMobileGrandTotal.textContent = grandTotal;
  };
  const syncCheckoutSubmitAvailability = () => {
    const submit = checkoutForm?.querySelector("[data-checkout-submit]");
    if (!submit) return;
    const method = shippingMethod?.value || "";
    const quoteIsCurrent = Boolean(
      state.checkoutShippingQuote?.quoteToken
      && new Date(state.checkoutShippingQuote.expiresAt).getTime() > Date.now()
      && checkoutService?.value
    );
    const deliveryIsReady = ["Store Pickup", "GoSend Manual"].includes(method) || (method === "JNE" && quoteIsCurrent);
    submit.disabled = checkoutForm.dataset.submitting === "true" || !checkoutForm.checkValidity() || !deliveryIsReady;
  };
  const applyCheckoutShippingOption = (merchandiseTotal) => {
    const option = state.checkoutShippingQuote?.options?.find((item) => item.key === checkoutService?.value) || state.checkoutShippingQuote?.options?.[0];
    if (!option) return;
    setCheckoutTotals(money.format(option.shippingTotal), money.format(merchandiseTotal + option.shippingTotal));
    showCheckoutQuote(`${state.checkoutShippingQuote.packages.length} package${state.checkoutShippingQuote.packages.length === 1 ? "" : "s"} / ${state.checkoutShippingQuote.totalChargeableWeightKg} kg chargeable / ${checkoutShippingServiceLabel(option)}${option.eta ? ` / ${option.eta}` : ""}.`, "success");
  };
  const requestCheckoutShippingQuote = async () => {
    if (!checkoutCity || shippingMethod?.value !== "JNE" || !checkoutCity.value) return;
    const requestId = ++checkoutQuoteRequest;
    const destinationCode = checkoutCity.value;
    state.checkoutShippingQuote = null;
    if (checkoutShippingRetry) checkoutShippingRetry.hidden = true;
    const submit = document.querySelector("[data-checkout-submit]");
    if (submit) submit.disabled = true;
    if (checkoutMobileDeliveryTotal) checkoutMobileDeliveryTotal.textContent = "Calculating...";
    showCheckoutQuote("Calculating shipping...");
    if (checkoutServiceField) checkoutServiceField.hidden = true;
    try {
      const { rows, total } = await cartSummary();
      if (requestId !== checkoutQuoteRequest || !checkoutForm.isConnected) return;
      const requestOptions = {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          destinationCode,
          items: rows.map((row) => ({ id: row.productId, size: row.size, quantity: row.quantity }))
        })
      };
      let response = await fetch("/api/checkout?commerceAction=shipping-quote", requestOptions);
      if ([502, 503, 504].includes(response.status)) {
        await new Promise((resolve) => setTimeout(resolve, 650));
        if (requestId !== checkoutQuoteRequest) return;
        response = await fetch("/api/checkout?commerceAction=shipping-quote", requestOptions);
      }
      const payload = await response.json().catch(() => ({}));
      if (requestId !== checkoutQuoteRequest || !checkoutForm.isConnected) return;
      if (!response.ok) throw new Error(checkoutQuoteError(response.status, payload.error));
      state.checkoutShippingQuote = payload;
      clearTimeout(checkoutQuoteExpiryTimer);
      const expiresIn = Math.max(0, new Date(payload.expiresAt).getTime() - Date.now());
      checkoutQuoteExpiryTimer = setTimeout(() => {
        if (!checkoutForm.isConnected || state.checkoutShippingQuote?.quoteToken !== payload.quoteToken) return;
        state.checkoutShippingQuote = null;
        if (submit) submit.disabled = true;
        if (checkoutServiceField) checkoutServiceField.hidden = true;
        showCheckoutQuote("This shipping quote expired. Recalculating shipping...");
        syncCheckoutSubmitAvailability();
        requestCheckoutShippingQuote();
      }, expiresIn + 250);
      if (!payload.options?.length) {
        if (checkoutService) checkoutService.innerHTML = "";
        if (checkoutServiceField) checkoutServiceField.hidden = true;
        setCheckoutTotals("Unavailable", money.format(total));
        if (submit) submit.disabled = true;
        showCheckoutQuote("Shipping is currently unavailable for this destination.", "error");
        if (checkoutShippingRetry) checkoutShippingRetry.hidden = false;
        return;
      }
      if (checkoutService) {
        checkoutService.innerHTML = "";
        payload.options.forEach((option) => {
          const node = document.createElement("option");
          node.value = option.key;
          node.textContent = `${checkoutShippingServiceLabel(option)} / ${money.format(option.shippingTotal)}${option.eta ? ` / ${option.eta}` : ""}`;
          checkoutService.append(node);
        });
      }
      if (checkoutServiceField) checkoutServiceField.hidden = false;
      applyCheckoutShippingOption(total);
      syncCheckoutSubmitAvailability();
    } catch (error) {
      if (requestId !== checkoutQuoteRequest || !checkoutForm.isConnected) return;
      state.checkoutShippingQuote = null;
      if (checkoutServiceField) checkoutServiceField.hidden = true;
      if (submit) submit.disabled = true;
      const { total } = await cartSummary();
      if (requestId !== checkoutQuoteRequest || !checkoutForm.isConnected) return;
      setCheckoutTotals("Unavailable", money.format(total));
      showCheckoutQuote(error instanceof Error && !(error instanceof TypeError) ? error.message : checkoutQuoteError(0), "error");
      if (checkoutShippingRetry) checkoutShippingRetry.hidden = false;
      syncCheckoutSubmitAvailability();
    }
  };
  const scheduleCheckoutShippingQuote = () => {
    clearTimeout(checkoutQuoteTimer);
    checkoutQuoteTimer = setTimeout(requestCheckoutShippingQuote, 180);
  };
  const syncCheckoutProvince = () => {
    ++checkoutQuoteRequest;
    clearTimeout(checkoutQuoteTimer);
    clearTimeout(checkoutQuoteExpiryTimer);
    const region = indonesiaRegionByCode.get(checkoutCity?.value || "");
    if (checkoutProvince) checkoutProvince.value = region?.province || "";
    state.checkoutShippingQuote = null;
    if (checkoutService) checkoutService.innerHTML = "";
    if (checkoutServiceField) checkoutServiceField.hidden = true;
    if (checkoutShippingRetry) checkoutShippingRetry.hidden = true;
    if (shippingMethod?.value === "JNE") {
      setCheckoutTotals("Pending", "Pending");
      showCheckoutQuote(region ? "Calculating shipping..." : "Select a city or regency to calculate shipping.");
    }
    syncCheckoutSubmitAvailability();
    scheduleCheckoutShippingQuote();
  };
  checkoutCitySearch?.addEventListener("input", () => {
    const selected = checkoutCity.value;
    const matches = searchCheckoutDestinations(checkoutCitySearch.value);
    checkoutCity.innerHTML = `<option value="" selected disabled>${matches.length ? "Select city or regency" : "No matching cities"}</option>${checkoutCityOptions(matches)}`;
    checkoutCity.value = matches.some((region) => region.code === selected) ? selected : "";
    if (checkoutCityResults) checkoutCityResults.textContent = `${matches.length} cities / regencies`;
    if (checkoutCity.value !== selected) syncCheckoutProvince();
  });

  document.querySelectorAll("[data-publishing-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      state.publishingFilter = button.dataset.publishingFilter;
      render({ preserveScroll: true });
    });
  });
  const syncCheckoutAddressRequirements = () => {
    const pickup = shippingMethod?.value === "Store Pickup";
    const manual = shippingMethod?.value === "GoSend Manual";
    const submit = document.querySelector("[data-checkout-submit]");
    if (submit) submit.textContent = manual ? "Request delivery quote" : "Continue to payment";
    document.querySelectorAll("[data-checkout-courier-field], [data-checkout-delivery-only]").forEach((field) => { field.hidden = pickup; });
    const quoteTitle = checkoutQuote?.querySelector("strong");
    if (quoteTitle) quoteTitle.textContent = pickup ? "Store Pickup" : "Shipping quote";
    document.querySelectorAll("[data-checkout-address-field]").forEach((field) => {
      field.hidden = pickup;
      field.querySelectorAll("input, select").forEach((input) => {
        input.disabled = pickup;
        if (input.name && input.name !== "shippingAddress2" && input.name !== "shippingCountry") input.required = !pickup;
      });
    });
    if (checkoutServiceField) checkoutServiceField.hidden = shippingMethod?.value !== "JNE" || !state.checkoutShippingQuote?.options?.length;
    if (checkoutManualContact) checkoutManualContact.hidden = !manual;
    if (pickup) {
      cartSummary().then(({ total }) => { if (shippingMethod.value === "Store Pickup") setCheckoutTotals(money.format(0), money.format(total)); });
      showCheckoutQuote(`Pay online. No delivery charge. ${NIXP_ADDRESS}. ${PICKUP_INSTRUCTIONS}`, "success");
    } else if (manual) {
      cartSummary().then(({ total }) => { if (shippingMethod.value === "GoSend Manual") setCheckoutTotals("Manual quote", `${money.format(total)} + delivery`); });
      showCheckoutQuote("GoSend delivery is confirmed manually for eligible Jakarta addresses before payment.", "manual");
    } else {
      if (!checkoutCity?.value) showCheckoutQuote("Enter your delivery address to view shipping options.");
      scheduleCheckoutShippingQuote();
    }
    syncCheckoutSubmitAvailability();
  };
  shippingMethod?.addEventListener("change", () => {
    syncCheckoutProvince();
    syncCheckoutAddressRequirements();
  });
  let lastCourier = "JNE";
  document.querySelector("[data-checkout-fulfillment]")?.addEventListener("change", (event) => {
    if (event.currentTarget.value === "pickup") {
      lastCourier = shippingMethod.value;
      shippingMethod.value = "Store Pickup";
    } else {
      shippingMethod.value = lastCourier;
    }
    shippingMethod.dispatchEvent(new Event("change", { bubbles: true }));
  });
  checkoutShippingRetry?.addEventListener("click", requestCheckoutShippingQuote);
  checkoutCity?.addEventListener("change", syncCheckoutProvince);
  checkoutService?.addEventListener("change", async () => applyCheckoutShippingOption((await cartSummary()).total));
  checkoutForm?.addEventListener("input", syncCheckoutSubmitAvailability);
  checkoutForm?.addEventListener("change", syncCheckoutSubmitAvailability);
  syncCheckoutProvince();
  syncCheckoutAddressRequirements();

  document.querySelector("[data-order-status-refresh]")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const notice = document.querySelector("[data-order-status-message]");
    button.disabled = true;
    if (notice) {
      notice.textContent = "Checking payment directly with Midtrans...";
      notice.dataset.tone = "";
    }
    try {
      const response = await fetch("/api/order-status", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "refresh-payment-status" })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Payment status could not be checked.");
      state.orderStatusNotice = customerPaymentRefreshMessage(payload.refresh);
      state.orderStatusNoticeTone = payload.refresh?.checked ? "success" : "";
      await render({ preserveScroll: true });
    } catch (error) {
      state.orderStatusNotice = error instanceof Error ? error.message : "Payment status could not be checked.";
      state.orderStatusNoticeTone = "error";
      if (notice) {
        notice.textContent = state.orderStatusNotice;
        notice.dataset.tone = "error";
      }
      button.disabled = false;
    }
  });
  document.querySelector("[data-copy-payment-code]")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const code = String(button.dataset.copyPaymentCode || "");
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      button.textContent = "Copied";
    } catch {
      button.textContent = code;
    }
  });
  document.querySelector("[data-order-return-cart]")?.addEventListener("click", () => {
    clearCheckoutSession();
    navigateInternal("/cart");
  });
  document.querySelector("[data-order-pay]")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const notice = document.querySelector("[data-order-status-message]");
    button.disabled = true;
    if (notice) notice.textContent = "Opening secure payment...";
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const response = await fetch("/api/order-status", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "start-payment" })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Payment could not be started.");
        if (payload.payment?.redirectUrl) {
          window.location.assign(payload.payment.redirectUrl);
          return;
        }
        if (payload.payment?.reason === "payment-session-preparing" && attempt === 0) {
          if (notice) notice.textContent = "Secure payment is being prepared. Retrying...";
          await new Promise((resolve) => setTimeout(resolve, Math.max(1, Number(payload.payment.retryAfterSeconds || 3)) * 1000));
          continue;
        }
        if (payload.payment?.reason === "midtrans-not-configured") throw new Error("Online payment is not activated yet. NIXP has been notified of your quote.");
        await render({ preserveScroll: true });
        return;
      }
    } catch (error) {
      if (notice) {
        notice.textContent = error instanceof Error ? error.message : "Payment could not be started.";
        notice.dataset.tone = "error";
      }
      button.disabled = false;
    }
  });

  bindAdminListControls();
  bindAdminProductForm();

  document.querySelector("[data-admin-deploy-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button");
    button.disabled = true;
    setFormMessage(form, "Deploying...");
    try {
      const result = await adminStore.deployStore();
      const sha = result.github?.commitSha ? ` Commit ${result.github.commitSha.slice(0, 7)}.` : "";
      const tone = result.github?.skipped ? "warning" : "success";
      setFormMessage(form, `${result.message || "Deploy started."}${sha}`, tone);
    } catch (error) {
      setFormMessage(form, error instanceof Error ? error.message : "Deploy failed.", "error");
    } finally {
      button.disabled = false;
    }
  });

  document.querySelector("[data-admin-email-retry-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button");
    button.disabled = true;
    setFormMessage(form, "Retrying failed email messages...");
    try {
      const result = await adminStore.retryFailedEmails();
      const delivered = Number(result.drain?.delivered || 0);
      const requeued = Number(result.retry?.requeued || 0);
      setFormMessage(form, requeued ? `Retried ${requeued} message${requeued === 1 ? "" : "s"}; ${delivered} delivered.` : "No failed email messages are waiting for retry.", delivered === requeued ? "success" : "warning");
      await render({ preserveScroll: true });
    } catch (error) {
      setFormMessage(form, error instanceof Error ? error.message : "Failed email messages could not be retried.", "error");
      button.disabled = false;
    }
  });

  document.querySelector("[data-admin-complete-drafts-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button");
    button.disabled = true;
    state.adminCompletionNotice = "";
    state.adminCompletionNoticeTone = "";
    setFormMessage(form, "Preparing draft completion...");
    try {
      const result = await adminStore.completeDraftProducts({
        onProgress: ({ index, total, product }) => {
          setFormMessage(form, `Researching ${index} of ${total}: ${product.artist} / ${product.title}...`);
        }
      });
      const unresolved = result.items
        .filter((item) => !item.published)
        .map((item) => `${item.sku}: ${(item.issues || []).join(", ") || "verified source still required"}`);
      const sha = result.github?.commitSha ? ` Commit ${result.github.commitSha.slice(0, 7)}.` : "";
      state.adminCompletionNotice = result.processed
        ? `${result.published} of ${result.processed} products published.${result.remaining ? ` ${result.remaining} kept Draft: ${unresolved.join("; ")}.` : ""}${sha}`
        : "No Finance record drafts need completion.";
      state.adminCompletionNoticeTone = result.remaining || result.failed ? "warning" : "success";
      await render({ preserveScroll: true });
    } catch (error) {
      state.adminCompletionNotice = error instanceof Error ? error.message : "Draft completion failed.";
      state.adminCompletionNoticeTone = "error";
      setFormMessage(form, state.adminCompletionNotice, "error");
      button.disabled = false;
    }
  });

  document.querySelector("[data-admin-home-slider-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button");
    button.disabled = true;
    setFormMessage(form, "Saving slider...");
    try {
      await adminStore.saveHomeSlider(Object.fromEntries(new FormData(form).entries()));
      setFormMessage(form, "Publishing slider update...");
      const result = await adminStore.deployCurrentCatalog({ message: "Update NIXP home slider from Admin Editor" });
      setFormMessage(
        form,
        result.deployment?.confirmed
          ? "Slider saved and confirmed live on the public site."
          : "Slider saved and committed. Vercel is still publishing it; do not save it again.",
        result.deployment?.confirmed ? "success" : "warning"
      );
      await render({ preserveScroll: true });
    } catch (error) {
      setFormMessage(form, error instanceof Error ? error.message : "Could not save slider.", "error");
      button.disabled = false;
    }
  });

  document.querySelector("[data-admin-shipping-quote-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button");
    const notice = form.querySelector("[data-admin-quote-message]");
    const data = Object.fromEntries(new FormData(form).entries());
    button.disabled = true;
    if (notice) notice.textContent = "Sending delivery quote...";
    try {
      const response = await fetch("/api/admin/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "issue-shipping-quote", ...data })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Delivery quote could not be issued.");
      form.reset();
      form.elements.courier.value = "JNE";
      if (notice) notice.textContent = "Quote sent. Stock is reserved for the one-hour payment window.";
      await adminStore.refresh();
      await render({ preserveScroll: true });
    } catch (error) {
      if (notice) notice.textContent = error instanceof Error ? error.message : "Delivery quote could not be issued.";
    } finally {
      button.disabled = false;
    }
  });

  document.querySelector("[data-admin-shipping-preview-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button");
    const notice = form.querySelector("[data-admin-shipping-preview-message]");
    const email = String(new FormData(form).get("email") || "").trim();
    button.disabled = true;
    if (notice) notice.textContent = "Sending shipping email preview...";
    try {
      const response = await fetch("/api/admin/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "send-shipping-preview", email })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Shipping preview could not be sent.");
      if (notice) {
        notice.textContent = payload.notification?.delivered ? "Preview sent. Check the inbox and spam folder." : "Preview queued for delivery. Check the inbox shortly.";
        notice.dataset.tone = "success";
      }
    } catch (error) {
      if (notice) {
        notice.textContent = error instanceof Error ? error.message : "Shipping preview could not be sent.";
        notice.dataset.tone = "error";
      }
    } finally {
      button.disabled = false;
    }
  });

  document.querySelector("[data-admin-shipping-settings-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await submitAdminShippingForm(event.currentTarget, "save-settings", "Shipping calculator settings saved.");
  });

  document.querySelectorAll("[data-admin-shipping-action]").forEach((button) => {
    button.addEventListener("click", async () => {
      const notice = document.querySelector("[data-admin-shipping-action-message]");
      button.disabled = true;
      if (notice) notice.textContent = "Running shipping operation...";
      try {
        const response = await fetch("/api/admin/shipping", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: button.dataset.adminShippingAction })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Shipping operation failed.");
        if (notice) notice.textContent = "Shipping operation completed.";
        await render({ preserveScroll: true });
      } catch (error) {
        if (notice) notice.textContent = error instanceof Error ? error.message : "Shipping operation failed.";
        button.disabled = false;
      }
    });
  });

  document.querySelector("[data-admin-shipping-rate-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await submitAdminShippingForm(event.currentTarget, "save-rate", "Destination rate added.");
  });

  document.querySelectorAll("[data-shipping-rate-id]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const response = await fetch("/api/admin/shipping", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "set-rate-active", id: button.dataset.shippingRateId, active: button.dataset.shippingRateActive === "true" })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Rate could not be updated.");
        await render({ preserveScroll: true });
      } catch (error) {
        button.disabled = false;
        window.alert(error instanceof Error ? error.message : "Rate could not be updated.");
      }
    });
  });

  document.querySelector("[data-admin-media-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submitButton = form.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    setFormMessage(form, "Updating images...");
    try {
      const data = Object.fromEntries(new FormData(form).entries());
      const product = await catalogService.getProduct(data.productId, { includeDrafts: true });
      if (!product) throw new Error("Product was not found.");
      const baseGallery = productImages({
        ...product,
        image: data.image?.trim() || product.image
      });
      const gallery = await uploadGallerySlots(form, { ...product, images: baseGallery });
      const result = await adminStore.saveProductAndPublish({
        ...product,
        image: gallery[0] || product.image,
        images: gallery
      });
      setFormMessage(
        form,
        result.publicConfirmed
          ? "Images updated and confirmed live on the public site."
          : result.deploymentError
            ? `Images saved safely in Admin, but public deployment is pending: ${result.deploymentError}`
            : "Images saved. Public deployment is still pending.",
        result.publicConfirmed ? "success" : "warning"
      );
      await render({ preserveScroll: true });
    } catch (error) {
      setFormMessage(form, error instanceof Error ? error.message : "Could not update images.", "error");
      submitButton.disabled = false;
    }
  });

  document.querySelector("[data-admin-artist-form]")?.addEventListener("submit", (event) => {
    event.preventDefault();
    adminStore.saveArtist(Object.fromEntries(new FormData(event.currentTarget).entries()));
    event.currentTarget.reset();
    render();
  });

  document.querySelector("[data-admin-collection-form]")?.addEventListener("submit", (event) => {
    event.preventDefault();
    adminStore.saveCollection(Object.fromEntries(new FormData(event.currentTarget).entries()));
    event.currentTarget.reset();
    render();
  });

  document.querySelectorAll("[data-admin-status]").forEach((selectEl) => {
    selectEl.addEventListener("change", async () => {
      if (selectEl.dataset.adminStatus === "request") {
        adminStore.updateRequestStatus(selectEl.dataset.id, selectEl.value);
      }
      if (selectEl.dataset.adminStatus === "order") {
        adminStore.updateOrderStatus(selectEl.dataset.id, selectEl.value);
      }
      if (selectEl.dataset.adminStatus === "offer") {
        selectEl.disabled = true;
        try {
          await adminStore.updateOfferStatus(selectEl.dataset.id, selectEl.value);
        } catch (error) {
          window.alert(error instanceof Error ? error.message : "Offer status could not be updated.");
        }
      }
      await render({ preserveScroll: true });
    });
  });

  document.querySelector("[data-request-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const button = formElement.querySelector('button[type="submit"]');
    button.disabled = true;
    state.requestNotice = "Submitting request...";
    state.requestNoticeTone = "";
    await render({ preserveScroll: true });
    try {
      const response = await fetch("/api/catalog?action=request-item", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(formElement).entries()))
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Request could not be submitted.");
      state.requests = [payload.request, ...state.requests.filter((item) => item.id !== payload.request.id)];
      state.requestNotice = payload.notification?.delivered
        ? "Request submitted. NIXP has been notified."
        : "Request submitted successfully.";
      state.requestNoticeTone = "success";
      trackAnalytics("request_item_submitted");
      await render({ preserveScroll: true });
    } catch (error) {
      state.requestNotice = error instanceof Error ? error.message : "Request could not be submitted.";
      state.requestNoticeTone = "error";
      await render({ preserveScroll: true });
    }
  });

  document.querySelectorAll("[data-whole-rupiah-offer], [name='minimumAcceptableOffer']").forEach((input) => {
    input.addEventListener("keydown", (event) => {
      if (event.key === "," || event.key === ".") event.preventDefault();
    });
    input.addEventListener("input", () => {
      input.value = input.value.replace(/\D/g, "");
    });
    input.addEventListener("paste", (event) => {
      event.preventDefault();
      input.value = (event.clipboardData?.getData("text") || "").replace(/\D/g, "");
    });
  });

  const offerForm = document.querySelector("[data-offer-form]");
  const offerInput = offerForm?.querySelector("[data-minimum-acceptable-offer]");
  const offerSubmit = offerForm?.querySelector("[data-offer-submit]");
  const offerMessage = offerForm?.querySelector("[data-offer-message]");
  const minimumOffer = Number(offerInput?.dataset.minimumAcceptableOffer || 0);
  const refreshOfferValidity = () => {
    if (!offerInput || !offerSubmit) return;
    const value = String(offerInput.value || "").trim();
    const isWholeAmount = /^\d+$/.test(value);
    const amount = Number(value);
    const meetsMinimum = Number.isSafeInteger(amount) && amount >= minimumOffer;
    offerSubmit.disabled = !isWholeAmount || !meetsMinimum;
    if (!offerMessage) return;
    if (!value) {
      offerMessage.textContent = "";
      offerMessage.dataset.tone = "";
    } else if (!isWholeAmount) {
      offerMessage.textContent = "Enter a whole-number offer in rupiah without commas or periods.";
      offerMessage.dataset.tone = "error";
    } else if (!meetsMinimum) {
      offerMessage.textContent = `Offer must be at least ${money.format(minimumOffer)}.`;
      offerMessage.dataset.tone = "error";
    } else {
      offerMessage.textContent = "";
      offerMessage.dataset.tone = "";
    }
  };
  offerInput?.addEventListener("input", refreshOfferValidity);
  refreshOfferValidity();

  offerForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const message = form.querySelector("[data-offer-message]");
    const data = Object.fromEntries(new FormData(form).entries());
    data.productId = form.dataset.productId;
    if (!/^\d+$/.test(String(data.offerAmount || "").trim())) {
      message.textContent = "Enter a whole-number offer in rupiah without commas or periods.";
      message.dataset.tone = "error";
      return;
    }
    if (Number(data.offerAmount) < minimumOffer) {
      refreshOfferValidity();
      return;
    }
    button.disabled = true;
    message.textContent = "Submitting offer...";
    message.dataset.tone = "";
    try {
      const response = await fetch("/api/catalog?action=make-offer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Offer could not be submitted.");
      form.reset();
      message.textContent = "Offer submitted. NIXP will contact you by email after review.";
      message.dataset.tone = "success";
      trackAnalytics("offer_submitted");
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : "Offer could not be submitted.";
      message.dataset.tone = "error";
      button.disabled = false;
    }
  });
}

function bindAdminProductForm() {
  document.querySelector("[data-admin-new-product]")?.addEventListener("click", () => {
    state.adminEditingProductId = null;
    state.adminNotice = "";
    state.adminNoticeTone = "";
    render({ preserveScroll: true });
  });

  document.querySelector("[data-admin-product-form] select[name='category']")?.addEventListener("change", (event) => {
    const form = event.currentTarget.closest("[data-admin-product-form]");
    const isProductCategory = event.currentTarget.value === "Apparel" || event.currentTarget.value === "Objects";
    const isRecord = event.currentTarget.value === "Records";
    const isApparel = event.currentTarget.value === "Apparel";
    form.querySelector("[data-admin-record-fields]").hidden = isProductCategory;
    form.querySelector("[data-admin-product-fields]").hidden = !isProductCategory;
    form.querySelector("[data-admin-object-fields]").hidden = event.currentTarget.value !== "Objects";
    form.querySelector("[data-admin-apparel-field]").hidden = event.currentTarget.value !== "Apparel";
    form.querySelector("[data-admin-edition-field]").hidden = !isRecord;
    form.querySelector("[data-admin-vinyl-size-field]").hidden = !isVinylRecord({ category: event.currentTarget.value, format: form.elements.format.value });
    syncAdminConditionFields(form);
    form.querySelector("[data-admin-apparel-condition-fields]").hidden = !isApparel;
    form.querySelector("[data-admin-used-condition-fields]").hidden =
      !needsRecordConditionDetails({ category: isRecord ? "Records" : "", condition: form.elements.condition.value });
    form.querySelectorAll("[data-admin-record-editorial-field]").forEach((field) => {
      field.hidden = !isRecord;
    });
    if (isProductCategory) {
      form.elements.artist.value ||= event.currentTarget.value === "Objects" ? "NIXP Objects" : "NIXP Apparel";
      form.elements.format.value = event.currentTarget.value.replace(/s$/, "");
      form.elements.displayFormat.value = "";
    }
  });

  document.querySelector("[data-admin-vinyl-backfill]")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    state.adminNotice = "Applying verified legacy vinyl sizes...";
    state.adminNoticeTone = "";
    render({ preserveScroll: true });
    try {
      const response = await fetch("/api/admin/store?commerceAction=vinyl-size-backfill", {
        method: "POST",
        headers: { accept: "application/json" }
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Legacy vinyl sizes could not be saved.");
      state.adminNotice = result.message || "Legacy vinyl sizes saved.";
      state.adminNoticeTone = "success";
      await catalogService.refresh({ includeDrafts: true });
    } catch (error) {
      state.adminNotice = error instanceof Error ? error.message : "Legacy vinyl sizes could not be saved.";
      state.adminNoticeTone = "error";
    }
    render({ preserveScroll: true });
  });

  document.querySelector("[data-admin-product-form] input[name='format']")?.addEventListener("input", (event) => {
    const form = event.currentTarget.closest("[data-admin-product-form]");
    const visible = isVinylRecord({ category: form.elements.category.value, format: event.currentTarget.value });
    form.querySelector("[data-admin-vinyl-size-field]").hidden = !visible;
    if (!visible) form.elements.vinylSize.value = "";
  });

  document.querySelector("[data-admin-product-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submitButton = form.querySelector('button[type="submit"]');
    const wasEditing = Boolean(state.adminEditingProductId);
    submitButton.disabled = true;
    setFormMessage(form, "Saving product...");
    try {
      const data = Object.fromEntries(new FormData(form).entries());
      data.apparelMeasurements = Object.fromEntries(
        APPAREL_MEASUREMENT_FIELDS.map(([key]) => {
          const fieldName = `apparelMeasurement${key[0].toUpperCase()}${key.slice(1)}`;
          return [key, String(data[fieldName] || "").trim()];
        }).filter(([, value]) => value)
      );
      const existing = state.adminEditingProductId
        ? await catalogService.getProduct(state.adminEditingProductId, { includeDrafts: true })
        : {};
      if (wasEditing && (!existing || Number(existing.editRevision || 1) !== Number(data.expectedEditRevision))) {
        throw new Error("This product changed since you opened it. Refresh the editor and review the latest version before saving.");
      }
      const baseGallery = productImages({
        ...existing,
        image: data.image?.trim() || existing?.image
      });
      const gallery = await uploadGallerySlots(form, { ...data, images: baseGallery });
      if (gallery.length) {
        data.images = gallery;
        data.image = gallery[0];
      }
      setFormMessage(form, "Publishing saved product...");
      const result = await adminStore.saveProductAndPublish(data);
      state.adminEditingProductId = wasEditing ? result.product.id : null;
      const sha = result.deployment?.github?.commitSha ? ` / commit ${result.deployment.github.commitSha.slice(0, 7)}` : "";
      const financeSyncNote = result.financeSync?.synced === false
        ? ` Finance inventory sync is ${result.financeSync.pending ? "pending and will retry automatically" : "not complete yet"}${result.financeSync.message ? `: ${result.financeSync.message}` : "."}`
        : "";
      if (result.savedOnly) {
        state.adminNotice = wasEditing
          ? `Product updated in the protected Admin catalog. It remains private or draft, so nothing was sent to the public site.${financeSyncNote}`
          : `Product saved in the protected Admin catalog. Ready for a new product.${financeSyncNote}`;
        state.adminNoticeTone = result.financeSync?.synced === false ? "warning" : "success";
      } else if (result.publicConfirmed) {
        state.adminNotice = result.publicAction === "unpublish"
          ? `Product saved and confirmed removed from the public site${sha}.${financeSyncNote}`
          : `${wasEditing ? "Product updated" : "Product saved"} and confirmed live on the public site${sha}.${financeSyncNote}`;
        state.adminNoticeTone = result.financeSync?.synced === false ? "warning" : "success";
      } else if (result.deploymentError) {
        state.adminNotice = `Product saved safely in Admin, but public deployment is pending: ${result.deploymentError}${financeSyncNote}`;
        state.adminNoticeTone = "warning";
      } else {
        state.adminNotice = `Product saved and committed${sha}. Vercel is still publishing it; do not save it again.${financeSyncNote}`;
        state.adminNoticeTone = "warning";
      }
      await render({ preserveScroll: true });
    } catch (error) {
      state.adminNotice = error instanceof Error ? error.message : "Could not save product.";
      state.adminNoticeTone = "error";
      setFormMessage(form, state.adminNotice, "error");
      submitButton.disabled = false;
    }
  });

  const listingModeSelect = document.querySelector("[data-admin-product-form] select[name='listingMode']");
  const syncOfferOnlyFields = (select) => {
    const form = select.closest("[data-admin-product-form]");
    const offerOnly = select.value === "Private Collection / Offer Only";
    const offerField = form.querySelector("[data-admin-offer-field]");
    const priceField = form.elements.price;
    if (offerField) offerField.hidden = !offerOnly;
    if (priceField) {
      priceField.disabled = offerOnly || select.value === "Price Request";
      if (priceField.disabled) priceField.value = "";
    }
  };
  listingModeSelect?.addEventListener("change", (event) => syncOfferOnlyFields(event.currentTarget));
  if (listingModeSelect) syncOfferOnlyFields(listingModeSelect);

  document.querySelector("[data-admin-product-form] select[name='condition']")?.addEventListener("change", (event) => {
    const form = event.currentTarget.closest("[data-admin-product-form]");
    const isRecord = form.elements.category.value === "Records";
    form.querySelector("[data-admin-used-condition-fields]").hidden =
      !needsRecordConditionDetails({ category: isRecord ? "Records" : "", condition: event.currentTarget.value });
  });
}

let adminEditRequest = 0;
async function refreshAdminProductForm() {
  const current = document.querySelector("[data-admin-product-form]");
  if (!current) return false;
  const request = ++adminEditRequest;
  const markup = await adminProductsPage({ embedded: true, formOnly: true });
  if (request !== adminEditRequest || !current.isConnected) return false;
  const wrapper = document.createElement("div");
  wrapper.innerHTML = markup;
  const next = wrapper.querySelector("[data-admin-product-form]");
  if (!next) return false;
  current.replaceWith(next);
  bindAdminProductForm();
  bindDeferredProductCardInteractions(next);
  return true;
}

function bindAdminListControls(root = document) {
  root.querySelectorAll("[data-admin-edit-product]").forEach((button) => {
    button.addEventListener("click", async () => {
      const focusDescription = button.dataset.focusDescription === "true";
      const currentForm = document.querySelector("[data-admin-product-form]");
      if (currentForm?.querySelector('button[type="submit"]')?.disabled) return;
      state.adminEditingProductId = button.dataset.adminEditProduct;
      if (!focusDescription) window.scrollTo({ top: 0, behavior: "auto" });
      if (!await refreshAdminProductForm()) return;
      if (focusDescription) {
        const description = document.querySelector('[data-admin-product-form] textarea[name="description"]');
        description?.scrollIntoView({ block: "center", behavior: "auto" });
        description?.focus({ preventScroll: true });
      }
    });
  });

  root.querySelectorAll("[data-admin-product-status]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.dataset.adminProductStatus;
      const requestedStatus = button.dataset.status;
      const publishing = requestedStatus === "Published";
      button.disabled = true;
      button.textContent = publishing ? "Publishing..." : "Unpublishing...";
      state.adminProductPublishNotices[id] = {
        tone: "",
        busy: true,
        action: requestedStatus,
        message: publishing
          ? "Publishing to Supabase, GitHub, and the public catalog..."
          : "Removing from the public catalog..."
      };
      await refreshAdminList("products");
      try {
        const product = adminStore.getProduct(id, { includeDrafts: true });
        const result = await adminStore.publishProduct(id, requestedStatus);
        const sha = result.github?.commitSha ? result.github.commitSha.slice(0, 7) : "";
        if (result.blocked) {
          state.adminProductPublishNotices[id] = {
            tone: "error",
            busy: false,
            message: result.error || "Not published. Complete the required product information first."
          };
        } else if (result.github?.skipped) {
          state.adminProductPublishNotices[id] = {
            tone: "warning",
            busy: false,
            message: `${requestedStatus} in Admin, but not deployed to GitHub. Use Deploy after the GitHub token is fixed.`
          };
        } else if (result.publicConfirmed) {
          state.adminProductPublishNotices[id] = {
            tone: "success",
            busy: false,
            message: `${requestedStatus === "Published" ? "Published live" : "Unpublished live"}${sha ? ` / commit ${sha}` : ""}. No separate Deploy needed.`
          };
        } else {
          state.adminProductPublishNotices[id] = {
            tone: "warning",
            busy: false,
            message: `${requestedStatus} and deployment triggered${sha ? ` / commit ${sha}` : ""}. Public confirmation is still pending; do not click Deploy again.`
          };
        }
      } catch (error) {
        state.adminProductPublishNotices[id] = {
          tone: "error",
          busy: false,
          message: error instanceof Error ? error.message : "Publish failed. Product was not confirmed live."
        };
      }
      await refreshAdminList("products");
    });
  });

  root.querySelectorAll("[data-admin-complete-product]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.dataset.adminCompleteProduct;
      const existingProduct = adminStore.getSnapshot().products.find((item) => item.id === id);
      const wasPublished = existingProduct?.publishStatus === "Published" && existingProduct?.visibility === "Public";
      state.adminProductPublishNotices[id] = {
        tone: "",
        busy: true,
        action: "Research",
        message: "Checking exact release metadata, artwork, editorial sources, related artists, and shipping profile..."
      };
      await refreshAdminList("products");
      try {
        const result = await adminStore.completeProduct(id);
        if (result.item?.researchReady) {
          const reviewPending = result.item.reviewResearch && result.item.reviewResearch.status !== "verified";
          state.adminProductPublishNotices[id] = {
            tone: reviewPending ? "warning" : "success",
            busy: false,
            message: reviewPending
              ? `Catalog data saved. ${result.item.reviewResearch.status === "source-unavailable" ? "Review sources could not be reached." : "No matching review article was found in the searched sources."} The review field remains incomplete; existing copy is preserved.`
              : wasPublished
              ? "Research refreshed verified release data. Review it, then Deploy when you are ready to update the public listing."
              : "Research saved verified release data. Review it, then use Publish when you are ready."
          };
        } else {
          state.adminProductPublishNotices[id] = {
            tone: "warning",
            busy: false,
            message: `Research saved no publishable result yet: ${(result.item?.issues || ["the required catalogue data"]).join(", ")}.`
          };
        }
      } catch (error) {
        state.adminProductPublishNotices[id] = {
          tone: "error",
          busy: false,
          message: error instanceof Error ? error.message : "Internet catalog completion failed."
        };
      }
      await refreshAdminList("products");
    });
  });

  root.querySelectorAll("[data-admin-search]").forEach((input) => {
    input.addEventListener("input", async () => {
      const scope = input.dataset.adminSearch;
      state.adminSearch[scope] = input.value;
      await refreshAdminList(scope);
      const nextInput = document.querySelector(`[data-admin-search="${scope}"]`);
      nextInput?.focus();
      nextInput?.setSelectionRange(nextInput.value.length, nextInput.value.length);
    });
  });

  root.querySelectorAll("[data-admin-sort]").forEach((selectEl) => {
    selectEl.addEventListener("change", async () => {
      const scope = selectEl.dataset.adminSort;
      state.adminSort[scope] = selectEl.value;
      await refreshAdminList(scope);
    });
  });

  root.querySelectorAll("[data-admin-sort-button]").forEach((button) => {
    button.addEventListener("click", async () => {
      const scope = button.dataset.scope;
      const key = button.dataset.adminSortButton;
      const current = state.adminSort[scope];
      state.adminSort[scope] = current === key ? `${key}:desc` : key;
      await refreshAdminList(scope);
    });
  });
}

async function refreshAdminList(scope) {
  if (scope !== "products") {
    await render({ preserveScroll: true });
    return;
  }

  const panel = document.querySelector("[data-admin-products-catalog]");
  if (!panel) {
    await render({ preserveScroll: true });
    return;
  }

  const products = await catalogService.listAllProducts();
  const wrapper = document.createElement("div");
  wrapper.innerHTML = adminProductsCatalogMarkup(products).trim();
  const nextPanel = wrapper.firstElementChild;
  if (!nextPanel) return;
  panel.replaceWith(nextPanel);
  bindAdminListControls(nextPanel);
}

function setCartOpen(isOpen) {
  state.cartOpen = isOpen;
  document.querySelector("[data-cart-overlay]")?.classList.toggle("is-open", isOpen);
}

function bindHomeSlider(root) {
  if (!root) return null;
  const viewport = root.querySelector("[data-home-slider-viewport]");
  const track = root.querySelector("[data-home-slider-track]");
  const controlRail = root.querySelector("[data-home-slider-control]");
  const controlThumb = root.querySelector("[data-home-slider-thumb]");
  const previousButton = root.querySelector("[data-home-slider-previous]");
  const nextButton = root.querySelector("[data-home-slider-next]");
  if (!viewport || !track) return;

  let frameId = 0;
  let lastFrame = performance.now();
  let pausedUntil = 0;
  let mouseDragging = false;
  let touchActive = false;
  let controlActive = false;
  let controlPointerId = null;
  let controlValue = 0;
  let pointerId = null;
  let pointerStartX = 0;
  let pointerStartScroll = 0;
  let didDrag = false;
  let suppressClickUntil = 0;
  let pendingProductHref = "";
  let pendingProductX = 0;
  let pendingProductY = 0;
  let hovering = false;
  let touchResetTimer = 0;
  let autoScrollLeft = viewport.scrollLeft;
  let applyingAutoScroll = false;
  const supportsHoverPause =
    typeof window.matchMedia !== "function" ||
    (window.matchMedia("(hover: hover) and (pointer: fine)").matches && !window.matchMedia("(max-width: 860px)").matches);

  const loopWidth = () => {
    const gap = Number.parseFloat(getComputedStyle(track).columnGap || getComputedStyle(track).gap || "0") || 0;
    return track.scrollWidth / 2 + gap / 2;
  };
  const pause = (delay = 0) => {
    pausedUntil = Math.max(pausedUntil, performance.now() + delay);
  };
  const applyAutoScroll = () => {
    applyingAutoScroll = true;
    viewport.scrollLeft = autoScrollLeft;
    requestAnimationFrame(() => {
      applyingAutoScroll = false;
    });
  };
  const normalizeLoopPosition = (syncFromViewport = false) => {
    const width = loopWidth();
    if (!width) return;
    if (syncFromViewport) autoScrollLeft = viewport.scrollLeft;
    if (autoScrollLeft >= width) autoScrollLeft -= width;
    if (autoScrollLeft < 0) autoScrollLeft += width;
    applyAutoScroll();
  };
  const renderControl = () => {
    if (!controlRail || !controlThumb) return;
    const travel = Math.max(controlRail.clientWidth - controlThumb.offsetWidth, 0);
    controlThumb.style.transform = `translateX(${(controlValue / 1000) * travel}px)`;
    controlRail.setAttribute("aria-valuenow", String(controlValue));
  };
  const tick = (now) => {
    const elapsed = Math.min(now - lastFrame, 80);
    lastFrame = now;
    const width = loopWidth();
    if (!mouseDragging && !touchActive && !controlActive && !hovering && now >= pausedUntil && width > 0) {
      // Keep the existing 95 second loop speed while using native scroll for swipe support.
      autoScrollLeft += (width / 95_000) * elapsed;
      normalizeLoopPosition();
    }
    frameId = requestAnimationFrame(tick);
  };
  const onPointerDown = (event) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    mouseDragging = true;
    didDrag = false;
    pointerId = event.pointerId;
    pointerStartX = event.clientX;
    pointerStartScroll = viewport.scrollLeft;
    pause();
    viewport.classList.add("is-dragging");
    viewport.setPointerCapture?.(pointerId);
  };
  const onProductPointerDown = (event) => {
    const productLink = event.target?.closest?.("a[data-product-link]");
    pendingProductHref = productLink?.getAttribute("href") || "";
    pendingProductX = event.clientX;
    pendingProductY = event.clientY;
    if (pendingProductHref) pause(1_200);
  };
  const onPointerMove = (event) => {
    if (!mouseDragging || event.pointerId !== pointerId) return;
    const distance = event.clientX - pointerStartX;
    if (Math.abs(distance) > 12) didDrag = true;
    autoScrollLeft = pointerStartScroll - distance;
    normalizeLoopPosition();
  };
  const stopDrag = (event) => {
    if (!mouseDragging || (event && event.pointerId !== pointerId)) return;
    mouseDragging = false;
    pointerId = null;
    viewport.classList.remove("is-dragging");
    if (didDrag) suppressClickUntil = performance.now() + 350;
    pause(1_500);
  };
  const onProductPointerUp = (event) => {
    if (!pendingProductHref || controlActive) return;
    const moved =
      Math.abs(event.clientX - pendingProductX) > 10 ||
      Math.abs(event.clientY - pendingProductY) > 10;
    const href = pendingProductHref;
    pendingProductHref = "";
    if (moved || didDrag) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClickUntil = performance.now() + 500;
    navigateInternal(href);
  };
  const preventClickAfterDrag = (event) => {
    const productLink = event.target?.closest?.("a[data-product-link]");
    if (productLink && (!didDrag || performance.now() > suppressClickUntil)) {
      event.preventDefault();
      event.stopPropagation();
      didDrag = false;
      suppressClickUntil = 0;
      navigateInternal(productLink.getAttribute("href"));
      return;
    }
    if (!didDrag || performance.now() > suppressClickUntil) {
      didDrag = false;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    didDrag = false;
    suppressClickUntil = 0;
  };
  const onScroll = () => {
    if (!applyingAutoScroll) normalizeLoopPosition(true);
  };
  const onTouchStart = () => {
    touchActive = true;
    window.clearTimeout(touchResetTimer);
    touchResetTimer = window.setTimeout(() => {
      touchActive = false;
    }, 1_200);
  };
  const onTouchEnd = () => {
    touchActive = false;
    window.clearTimeout(touchResetTimer);
    pause(1_500);
  };
  const setControlPosition = (clientX) => {
    const width = loopWidth();
    if (!width || !controlRail || !controlThumb) return;
    const rect = controlRail.getBoundingClientRect();
    const travel = Math.max(rect.width - controlThumb.offsetWidth, 1);
    const ratio = Math.min(Math.max((clientX - rect.left - controlThumb.offsetWidth / 2) / travel, 0), 1);
    controlValue = Math.round(ratio * 1000);
    renderControl();
    autoScrollLeft = ratio * width;
    normalizeLoopPosition();
    pause(1_500);
  };
  const onControlPointerDown = (event) => {
    if (event.button !== 0 || !controlRail) return;
    controlActive = true;
    controlPointerId = event.pointerId;
    controlRail.setPointerCapture?.(controlPointerId);
    setControlPosition(event.clientX);
  };
  const onControlPointerMove = (event) => {
    if (!controlActive || event.pointerId !== controlPointerId) return;
    setControlPosition(event.clientX);
  };
  const onControlPointerEnd = (event) => {
    if (!controlActive || (event && event.pointerId !== controlPointerId)) return;
    controlActive = false;
    controlPointerId = null;
    pause(1_500);
  };
  const nudgeSlider = (direction) => {
    const width = loopWidth();
    autoScrollLeft = viewport.scrollLeft + direction * viewport.clientWidth * 0.82;
    if (width && autoScrollLeft >= width) autoScrollLeft -= width;
    if (width && autoScrollLeft < 0) autoScrollLeft += width;
    viewport.scrollTo({ left: autoScrollLeft, behavior: "smooth" });
    pause(2_000);
  };
  const onControlKeyDown = (event) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      nudgeSlider(-1);
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      nudgeSlider(1);
    }
  };
  const onPreviousButtonClick = () => nudgeSlider(-1);
  const onNextButtonClick = () => nudgeSlider(1);
  const onMouseEnter = () => {
    if (!supportsHoverPause) return;
    hovering = true;
  };
  const onMouseLeave = () => {
    if (!supportsHoverPause) return;
    hovering = false;
  };

  viewport.addEventListener("pointerdown", onPointerDown);
  viewport.addEventListener("pointerdown", onProductPointerDown, true);
  viewport.addEventListener("pointermove", onPointerMove);
  viewport.addEventListener("pointerup", stopDrag);
  viewport.addEventListener("pointerup", onProductPointerUp, true);
  viewport.addEventListener("pointercancel", stopDrag);
  viewport.addEventListener("click", preventClickAfterDrag, true);
  viewport.addEventListener("mouseenter", onMouseEnter);
  viewport.addEventListener("mouseleave", onMouseLeave);
  viewport.addEventListener("scroll", onScroll, { passive: true });
  viewport.addEventListener("touchstart", onTouchStart, { passive: true });
  viewport.addEventListener("touchend", onTouchEnd, { passive: true });
  viewport.addEventListener("touchcancel", onTouchEnd, { passive: true });
  controlRail?.addEventListener("pointerdown", onControlPointerDown);
  controlRail?.addEventListener("pointermove", onControlPointerMove);
  controlRail?.addEventListener("pointerup", onControlPointerEnd);
  controlRail?.addEventListener("pointercancel", onControlPointerEnd);
  controlRail?.addEventListener("keydown", onControlKeyDown);
  previousButton?.addEventListener("click", onPreviousButtonClick);
  nextButton?.addEventListener("click", onNextButtonClick);
  renderControl();
  frameId = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(frameId);
    window.clearTimeout(touchResetTimer);
    viewport.removeEventListener("pointerdown", onPointerDown);
    viewport.removeEventListener("pointerdown", onProductPointerDown, true);
    viewport.removeEventListener("pointermove", onPointerMove);
    viewport.removeEventListener("pointerup", stopDrag);
    viewport.removeEventListener("pointerup", onProductPointerUp, true);
    viewport.removeEventListener("pointercancel", stopDrag);
    viewport.removeEventListener("click", preventClickAfterDrag, true);
    viewport.removeEventListener("mouseenter", onMouseEnter);
    viewport.removeEventListener("mouseleave", onMouseLeave);
    viewport.removeEventListener("scroll", onScroll);
    viewport.removeEventListener("touchstart", onTouchStart);
    viewport.removeEventListener("touchend", onTouchEnd);
    viewport.removeEventListener("touchcancel", onTouchEnd);
    controlRail?.removeEventListener("pointerdown", onControlPointerDown);
    controlRail?.removeEventListener("pointermove", onControlPointerMove);
    controlRail?.removeEventListener("pointerup", onControlPointerEnd);
    controlRail?.removeEventListener("pointercancel", onControlPointerEnd);
    controlRail?.removeEventListener("keydown", onControlKeyDown);
    previousButton?.removeEventListener("click", onPreviousButtonClick);
    nextButton?.removeEventListener("click", onNextButtonClick);
  };
}

function setSearchOpen(isOpen) {
  state.searchOpen = isOpen;
  document.querySelector("[data-search-overlay]")?.classList.toggle("is-open", isOpen);
  if (isOpen) setTimeout(() => document.querySelector("[data-search-input]")?.focus(), 0);
}

function bindSearch() {
  const input = document.querySelector("[data-search-input]");
  const results = document.querySelector("[data-search-results]");
  const dataEl = document.querySelector("[data-search-data]");
  if (!input || !results || !dataEl) return;

  const suggestions = JSON.parse(dataEl.textContent || "[]");
  const renderSearch = () => {
    const query = input.value.trim().toLowerCase();
    if (query.length < 3) {
      results.innerHTML = "";
      return;
    }

    const matches = suggestions
      .filter((item) => `${item.title} ${item.meta} ${item.type}`.toLowerCase().includes(query))
      .slice(0, 8);

    results.innerHTML = matches
      .map(
        (item) => `
          <a class="search-result" href="${item.href}" data-link>
            <span>${item.type}</span>
            <strong>${item.title}</strong>
            <em>${item.meta}</em>
          </a>
        `
      )
      .join("");

    results.querySelectorAll("[data-link]").forEach((link) => {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        setSearchOpen(false);
        navigateInternal(link.getAttribute("href"));
      });
    });
  };

  input.addEventListener("input", renderSearch);
  if (state.searchOpen) setTimeout(() => input.focus(), 0);
}

window.addEventListener("popstate", render);
window.addEventListener("pageshow", (event) => {
  // Safari may restore a complete old catalog page from its back/forward
  // cache without requesting the current release. Revalidate it once so a
  // Draft or unpublished product can never remain purchasable in that view.
  if (event.persisted) window.location.reload();
});
window.addEventListener("nixp:private-store-refreshed", () => {
  if (!normalizePath(location.pathname).startsWith("/admin")) return;
  if (document.activeElement?.matches("input, textarea, select, [contenteditable='true']")) return;
  render({ preserveScroll: true });
});
window.addEventListener("nixp:public-commerce-refreshed", applyPublicCommerceStateToDom);
window.addEventListener("focus", refreshVisiblePublicCommerce);
document.addEventListener("visibilitychange", refreshVisiblePublicCommerce);
window.setInterval(refreshVisiblePublicCommerce, PUBLIC_COMMERCE_REFRESH_MS);

function publicDocumentHasServerMarkup() {
  return !workspaceForPath(normalizePath(location.pathname)) &&
    !workspaceForHost() &&
    Boolean(document.querySelector("#app")?.children.length);
}

function publicDocumentNeedsClientRender() {
  const path = normalizePath(location.pathname);
  // A build-time cart is always empty, and order status needs the secure
  // fragment token from this browser. Neither can use static route markup.
  if (path === "/cart" || path === "/order-status") return true;
  // The static Records page cannot represent a query-specific artist letter.
  // Render only this explicit view so default public pages retain their stable
  // server markup and do not transition between catalogue snapshots on refresh.
  return path === "/records" &&
    Boolean(validRecordArtistInitial(new URLSearchParams(location.search).get("letter")));
}

async function hydratePublicServerMarkup() {
  // Static/public server markup already represents the deployed editorial
  // revision. Replacing it with a second client render resets the home slider
  // and exposes a visible old/new catalogue transition on refresh.
  syncPublicCartCount();
  const [drawerMarkup, searchMarkup] = await Promise.all([cartDrawer(), searchOverlay()]);
  const existingApp = document.querySelector("#app");
  if (!existingApp) return;
  existingApp.insertAdjacentHTML("beforeend", `${drawerMarkup}${searchMarkup}`);
  bindEvents();
  setupAdminOrdersLiveRefresh(normalizePath(location.pathname));
}

const shouldHydratePublicMarkup = publicDocumentHasServerMarkup() && !publicDocumentNeedsClientRender();
if (shouldHydratePublicMarkup) syncPublicCartCount();
initializeAnalytics();
adminStore
  .initialize()
  .then(() => shouldHydratePublicMarkup ? hydratePublicServerMarkup() : render())
  .catch((error) => {
    console.warn("Catalog refresh failed; keeping the server-rendered public revision.", error);
    if (shouldHydratePublicMarkup) {
      return hydratePublicServerMarkup();
    }
    return render();
  });

  document.querySelector("[data-admin-payment-reconcile-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button");
    button.disabled = true;
    setFormMessage(form, "Checking pending payments with Midtrans...");
    try {
      const result = await adminStore.reconcilePayments();
      const checked = Number(result.reconciliation?.checked || 0);
      const changed = Number(result.reconciliation?.changed || 0);
      const failed = Number(result.reconciliation?.failed || 0);
      setFormMessage(form, `Checked ${checked} pending payment${checked === 1 ? "" : "s"}; ${changed} updated; ${failed} failed.`, failed ? "warning" : "success");
      await render({ preserveScroll: true });
    } catch (error) {
      setFormMessage(form, error instanceof Error ? error.message : "Payment reconciliation failed.", "error");
      button.disabled = false;
    }
  });
