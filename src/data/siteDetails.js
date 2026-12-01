export const NIXP_ADDRESS = "Aesthetic Pleasure Gallery, Wijaya Grand Centre, Jl. Darmawangsa Raya Blok G9, 2nd Floor, South Jakarta 12160";
export const PICKUP_INSTRUCTIONS = "Please wait for NIXP to confirm your order is ready before visiting.";

export function pickupWhatsAppUrl(reference) {
  return "https://wa.me/6282122876289?text=" + encodeURIComponent(`Hi NIXP, when can I collect my store pickup order ${reference}?`);
}
