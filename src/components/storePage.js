import { NIXP_ADDRESS } from "../data/siteDetails.js";

export function storePageMarkup() {
  return `<section class="store-page" aria-labelledby="store-title">
    <div class="store-page-heading"><h1 id="store-title">Store</h1><span>NIXP / Jakarta</span></div>
    <div class="store-gallery">
      <img class="store-gallery-lead" src="/public/store/listening-room.webp" alt="NIXP listening room and record collection" width="2000" height="2500" fetchpriority="high" />
      <img src="/public/store/records.webp" alt="Records on display at NIXP" width="2000" height="2500" loading="lazy" />
      <img src="/public/store/display.webp" alt="Record display in the NIXP store" width="2000" height="2500" loading="lazy" />
      <img class="store-gallery-last" src="/public/store/stool.webp" alt="Stool at NIXP" width="2000" height="2500" loading="lazy" />
    </div>
    <div class="store-info">
      <h2>NIXP / Jakarta</h2>
      <div><address>${NIXP_ADDRESS}</address><p>Please contact us before visiting.</p>
      <a href="https://wa.me/6282122876289">WhatsApp</a></div>
    </div>
  </section>`;
}
