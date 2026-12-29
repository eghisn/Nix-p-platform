import { artistCreditNames, productArtistCreditNames, artistIdentityKey, canonicalLabelName } from "../data/catalogIdentity.js";
import { publicProductPath } from "../data/publicUrls.js";
import { productCardImageAttributes } from "../data/productThumbnails.js";
import { apparelCardHeading, isPosterProduct, productDisplayHeading } from "../data/productDisplay.js";
import { recordDisplayFormat } from "../data/vinylSize.js";
import { isPriceRequest } from "../data/priceRequest.js";

const leftPublicLinks = [
  ["Records", "/records"],
  ["Objects", "/objects"],
  ["Apparel", "/apparel"],
  ["Publishing", "/publishing"],
  ["Artists", "/artists"],
  ["Labels", "/labels"]
];

const rightPublicLinks = [
  ["Store", "/store"],
  ["Blog", "/blog"],
  ["Request Item", "/request-item"]
];

const adminLinks = [
  ["Dashboard", "/admin"],
  ["Editor", "/admin/editor"],
  ["Products", "/admin/products"],
  ["Requests", "/admin/requests"],
  ["Orders", "/admin/orders"],
  ["Shipping", "/admin/shipping"],
  ["Preview", "/admin/preview"]
];

const financeLinks = [
  ["Cashflow", "/finance"],
  ["Reports", "/finance/cashflow"]
];

const idr = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0
});

export function shell(content, path, cartCount = 0, cartDrawer = "", searchOverlay = "") {
  const isAdmin = path.startsWith("/admin") && !path.startsWith("/admin/preview");
  const isFinance = path.startsWith("/finance");
  const loginWorkspace =
    path === "/login" && typeof location !== "undefined"
      ? new URLSearchParams(location.search).get("workspace")
      : "";
  const isPrivate = isAdmin || isFinance || path === "/login";
  const isFinanceShell = isFinance || loginWorkspace === "finance";
  const privateLinks = isFinanceShell ? financeLinks : adminLinks;
  const logoHref = isFinanceShell ? "/finance" : isAdmin ? "/admin" : "/";
  const publicFooter = isPrivate
    ? ""
    : `<footer class="site-footer${path === "/" ? " site-footer-home" : ""}">
      <nav class="footer-left">
        <a href="/store" data-link>Store</a>
        <a href="/about" data-link>About</a>
        <a href="/contact" data-link>Contact</a>
        <a href="/shipping-returns" data-link>Shipping &amp; Returns</a>
        <a href="/international-order" data-link>International Order</a>
        <a href="/terms-of-use" data-link>Terms of Use</a>
        <a href="/privacy" data-link>Privacy</a>
      </nav>
      <nav class="footer-right" aria-label="Social links">
        <a href="https://www.instagram.com/nixp.archive/?hl=en" aria-label="Instagram" data-social-link="instagram">
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <rect x="4" y="4" width="16" height="16" rx="4"></rect>
            <circle cx="12" cy="12" r="3.5"></circle>
            <path d="M16.6 7.4h.01"></path>
          </svg>
        </a>
        <a href="https://www.youtube.com/@nixp" aria-label="YouTube" data-social-link="youtube">
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M5.5 7.5C6 6.8 7 6.6 12 6.6s6 .2 6.5.9c.5.7.7 1.6.7 4.5s-.2 3.8-.7 4.5c-.5.7-1.5.9-6.5.9s-6-.2-6.5-.9c-.5-.7-.7-1.6-.7-4.5s.2-3.8.7-4.5Z"></path>
            <path d="M10.6 9.4v5.2l4.5-2.6-4.5-2.6Z"></path>
          </svg>
        </a>
        <a href="https://www.tiktok.com/@nixparchive" aria-label="TikTok" data-social-link="tiktok">
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M14 4v10.2a4 4 0 1 1-3.4-4"></path>
            <path d="M14 4c.6 3 2.4 4.8 5.2 5.1"></path>
          </svg>
        </a>
      </nav>
    </footer>`;

  return `
    <header class="site-header">
      <button class="nav-toggle" type="button" aria-label="Open navigation" aria-expanded="false" data-nav-toggle>
        <span class="nav-toggle-mark" aria-hidden="true"><i></i><i></i><i></i></span>
      </button>
      <nav class="site-nav site-nav-left" data-nav-left>
        ${
          isPrivate
            ? privateLinks.map(([label, href]) => navLink(label, href, path)).join("")
            : leftPublicLinks.map(([label, href]) => navLink(label, href, path)).join("")
        }
      </nav>
      <a class="brand" href="${logoHref}" data-link aria-label="NIXP home">
        <img src="/public/nixp-logo.png" alt="NIXP" />
      </a>
      <nav class="site-nav site-nav-right" data-nav-right>
        ${
          isPrivate
            ? `<a href="/" data-link>Public site</a>`
            : `${rightPublicLinks.map(([label, href]) => navLink(label, href, path)).join("")}
              <button class="cart-trigger" type="button" data-cart-open>Cart <span data-cart-count>${cartCount}</span></button>
              <button class="search-trigger" type="button" aria-label="Search" data-search-open>
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <circle cx="10.5" cy="10.5" r="6.5"></circle>
                  <path d="M15.5 15.5L21 21"></path>
                </svg>
              </button>`
        }
      </nav>
    </header>
    <main>${content}</main>
    ${cartDrawer}
    ${searchOverlay}
    ${publicFooter}
    ${isPrivate ? "" : `<aside class="cookie-consent" data-cookie-consent hidden aria-label="Cookie consent">
      <p>We use essential cookies to keep NIXP working. Optional analytics help us understand visits and improve the site.</p>
      <div class="cookie-consent-actions">
        <button class="button button-dark" type="button" data-cookie-consent-choice="analytics">Accept cookies</button>
        <button class="button" type="button" data-cookie-consent-choice="essential">Reject optional</button>
      </div>
      <a href="/privacy" data-link>Privacy &amp; cookies</a>
    </aside>`}
  `;
}

function navLink(label, href, path) {
  const active = href === "/" ? path === "/" : path === href;
  return `<a href="${href}" data-link ${active ? `aria-current="page"` : ""}>${label}</a>`;
}

export function pageHero({ eyebrow, title, text, actionHref, actionLabel }) {
  return `
    <section class="admin-hero">
      <p class="eyebrow">${eyebrow}</p>
      <h1>${title}</h1>
      <p>${text}</p>
      ${actionHref ? `<a class="button button-dark" href="${actionHref}" data-link>${actionLabel}</a>` : ""}
    </section>
  `;
}

export function productGrid(products, options = {}) {
  if (!products.length) {
    return `<p class="empty-state">No products match this view yet.</p>`;
  }
  const availableArtistNames =
    options.availableArtistNames ||
    inventoryArtistMap(products);

  return `
    <div class="product-grid">
      ${products
        .map((product, index) =>
          productCard(product, {
            ...options,
            availableArtistNames,
            deferCard: options.deferCards === true && index >= Number(options.eagerCardCount ?? 8)
          })
        )
        .join("")}
    </div>
  `;
}

export function productCard(product, { hrefFor, availableArtistNames, deferCard = false } = {}) {
  const displayHeading = product.category === "Apparel" && product.artist ? apparelCardHeading(product) : productDisplayHeading(product);
  const cardFormat = product.category === "Apparel" && String(product.sku || "").trim().toUpperCase() === "NXP-2023-APP-0001"
    ? "Crewneck Sweatshirt"
    : recordDisplayFormat(product);
  const meta = isPosterProduct(product) ? cardFormat : product.condition ? `${cardFormat}/${product.condition}` : product.year;
  const artClass = product.category === "Apparel" ? "product-art product-art-apparel" : "product-art";
  const href = hrefFor ? hrefFor(product) : publicProductPath(product);
  const soldOut = !isPriceRequest(product) && productQuantity(product) <= 0;
  const isOfferOnly = product.open_to_offers === true;
  const priceReady = Number.isInteger(Number(product.price)) && Number(product.price) > 0;
  const unavailable = !isOfferOnly && !priceReady;
  const labelLink =
    product.category === "Records" && product.label
      ? `<a class="record-label-link" href="/records?label=${encodeURIComponent(canonicalLabelName(product.label))}" data-link>${canonicalLabelName(product.label)}</a>`
      : "";
  const artistMarkup = product.category === "Apparel" && product.artist
    ? escapeHtml(displayHeading.eyebrow)
    : productArtistMarkup(product, availableArtistNames);
  const imageMarkup = productCardImageMarkup(product);
  const deferredDetails = `${recordArtistTags(product, availableArtistNames)}
    ${isPriceRequest(product) ? `<a class="button button-outline" href="${href}" data-link>Enquire</a>` : isOfferOnly
      ? `<a class="button button-outline" href="/make-an-offer?product=${encodeURIComponent(product.id)}" data-link data-offer-product="${escapeHtml(product.id)}" ${soldOut ? "aria-disabled=\"true\" tabindex=\"-1\"" : ""}>${soldOut ? "Sold out" : "Make an Offer"}</a>`
      : `<button class="button button-outline" type="button" data-add-cart="${escapeHtml(product.id)}" ${soldOut || unavailable ? "disabled" : ""}>${soldOut ? "Sold out" : unavailable ? "Unavailable" : "Add to cart"}</button>`}`;

  return `
    <article class="product-card ${soldOut ? "is-sold-out" : ""}" ${deferCard ? "data-deferred-product-card" : ""}>
      <a class="product-link" href="${href}" data-link data-product-link data-product-id="${escapeHtml(product.id)}" aria-label="View ${product.title}">
        <figure class="${artClass} ${soldOut ? "is-sold-out" : ""}">
          ${deferCard ? deferredTemplate(imageMarkup, "deferred-product-media") : imageMarkup}
          ${soldOut ? `<span class="sold-out-label">Sold out</span>` : ""}
        </figure>
      </a>
      <div class="product-meta">
        <p class="product-artist">${artistMarkup}</p>
        <h2><a href="${href}" data-link data-product-link data-product-id="${escapeHtml(product.id)}">${escapeHtml(displayHeading.heading)}</a></h2>
        ${labelLink}
        <div class="row-between">
          <span>${meta}</span>
          <strong>${isPriceRequest(product) ? "Price on request" : isOfferOnly ? "Offer only" : priceReady ? idr.format(product.price) : "Price pending"}</strong>
        </div>
        ${deferCard ? deferredTemplate(deferredDetails, "deferred-product-details") : deferredDetails}
      </div>
    </article>
  `;
}

function productCardImageMarkup(product) {
  const image = productCardImageAttributes(product);
  const srcset = image.srcset ? ` srcset="${escapeHtml(image.srcset)}"` : "";
  const fallback = image.fallback ? ` data-image-fallback="${escapeHtml(image.fallback)}"` : "";
  return `<img src="${escapeHtml(image.src)}"${srcset} sizes="(max-width: 720px) 100vw, (max-width: 1120px) 50vw, 25vw" width="1080" height="1080" alt="${escapeHtml(product.title)}" loading="lazy" decoding="async"${fallback} />`;
}

function deferredTemplate(markup, className) {
  return `<span class="${className}" data-deferred-product-content><template>${markup}</template></span>`;
}

function productArtistMarkup(product, availableArtistNames) {
  const artist = String(product.artist || "").trim();
  if (!artist || product.category !== "Records") return escapeHtml(artist);
  const credits = artistCreditNames(artist);
  if (credits.length <= 1) {
    const inventoryArtist = resolveInventoryArtist(artist, availableArtistNames);
    return inventoryArtist
      ? `<a class="product-artist-link" href="/artists/${artistSlug(inventoryArtist)}" data-link data-product-artist-link>${escapeHtml(artist)}</a>`
      : escapeHtml(artist);
  }
  return credits
    .map((credit) => {
      const inventoryArtist = resolveInventoryArtist(credit, availableArtistNames);
      return inventoryArtist
        ? `<a class="product-artist-link" href="/artists/${artistSlug(inventoryArtist)}" data-link data-product-artist-link>${escapeHtml(credit)}</a>`
        : escapeHtml(credit);
    })
    .join(artistCreditSeparator(artist));
}

function artistCreditSeparator(artist) {
  if (artist.includes(",")) return ", ";
  if (/\s+with\s+/i.test(artist)) return " with ";
  if (/\s+and\s+/i.test(artist)) return " and ";
  return " &amp; ";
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

function recordArtistTags(product, availableArtistNames = new Set()) {
  if (product.category !== "Records" || !Array.isArray(product.relatedArtists) || !product.relatedArtists.length) return "";
  return `
    <div class="related-artist-tags related-artist-tags-card" aria-label="Related artists">
      ${product.relatedArtists
        .map((artist) => String(artist || "").trim())
        .filter(Boolean)
        .slice(0, 3)
        .map((artist) => {
          const inventoryArtist = resolveInventoryArtist(artist, availableArtistNames);
          return inventoryArtist
            ? `<a href="/artists/${artistSlug(inventoryArtist)}" data-link data-related-artist-link>${escapeHtml(artist)}</a>`
            : `<span>${escapeHtml(artist)}</span>`
        })
        .join("")}
    </div>
  `;
}

function inventoryArtistMap(products) {
  const artists = new Map();
  for (const product of products || []) {
    if (product.category && product.category !== "Records") continue;
    if (!String(product.artist || "").trim()) continue;
    for (const credit of productArtistCreditNames(product)) artists.set(artistIdentityKey(credit), credit);
  }
  return artists;
}

function resolveInventoryArtist(artist, availableArtistNames) {
  if (!availableArtistNames) return "";
  const keys = artistCreditNames(artist).map(artistIdentityKey);
  if (typeof availableArtistNames.get === "function") {
    return keys.map((key) => availableArtistNames.get(key)).find(Boolean) || "";
  }
  if (typeof availableArtistNames.has === "function") {
    return keys.find((key) => availableArtistNames.has(key)) ? artist : "";
  }
  return "";
}

export function artistDirectoryMarkup(artists) {
  const groups = new Map();
  for (const artist of artists) {
    const initial = Array.from(artist.normalize("NFD").replace(/\p{Mark}/gu, "").toUpperCase())[0] || "#";
    if (!groups.has(initial)) groups.set(initial, []);
    groups.get(initial).push(artist);
  }
  return `<section class="artist-directory" aria-labelledby="artist-directory-title">
    <div class="artist-directory-head"><h1 id="artist-directory-title">Artists</h1><span>${artists.length} ${artists.length === 1 ? "artist" : "artists"}</span></div>
    <div class="artist-directory-grid">${Array.from(groups, ([initial, names]) => `
      <section><h2>${escapeHtml(initial)}</h2><ul>${names.map(name =>
        `<li><a class="artist-directory-link" href="/artists/${artistSlug(name)}" data-link>${escapeHtml(name)}</a></li>`
      ).join("")}</ul></section>`).join("")}</div>
  </section>`;
}

function artistSlug(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}


function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function table(headers, rows) {
  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>${headers.map((header) => `<th>${header}</th>`).join("")}</tr>
        </thead>
        <tbody>
          ${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}
        </tbody>
      </table>
    </div>
  `;
}
