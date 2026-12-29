export function isPriceRequest(product = {}) {
  return product.category === "Objects" && (product.listingMode || product.raw?.listingMode) === "Price Request";
}

export function priceRequestActions(product = {}) {
  const name = [product.artist, product.title].filter(Boolean).join(" - ");
  const message = `Hello NIXP, I would like to request the price for ${name}${product.sku ? ` (SKU: ${product.sku})` : ""}.`;
  const subject = `Price request: ${name}`;
  return `<a class="button button-dark" href="https://wa.me/6282122876289?text=${encodeURIComponent(message)}" target="_blank" rel="noopener noreferrer">WhatsApp</a><a class="button button-outline" href="mailto:contact@nix-p.com?subject=${encodeURIComponent(subject)}&amp;body=${encodeURIComponent(message)}">Email</a>`;
}
