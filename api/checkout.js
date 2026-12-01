import { waitUntil } from "@vercel/functions";
import { timingSafeEqual } from "node:crypto";
import { json } from "./_lib/auth.js";
import { consumeCommerceRateLimit, expirePendingOrders, getOrderRecord, normalizeShippingAddress, requestClientAddress } from "./_lib/commerce.js";
import { createMidtransPaymentSession, handleMidtransToken, handleMidtransWebhook, reconcilePendingMidtransPayments, refreshCustomerMidtransPayment } from "./_lib/commerceHandlers.js";
import { drainNotificationOutbox, sendCommerceOperationalAlert, sendCustomerOrderConfirmation, sendCustomerShippingQuoteNotification, sendCustomerShippingQuoteRequest, sendOrderNotification } from "./_lib/emailNotifications.js";
import { isSupabaseConfigured, supabaseFetch } from "./_lib/supabase.js";
import { calculateRuleShippingQuote, validateRuleShippingQuote } from "./_lib/shippingQuotes.js";
import { runShippingMaintenance } from "./_lib/nixpShippingEngine.js";
import { hasActionableMidtransInstructions, hasUsableMidtransRedirect, safeMidtransPaymentInstructions } from "./_lib/paymentState.js";
import { processFinanceCatalogSyncJobs, readFinanceState, syncFinanceInventoryToCatalog } from "./_lib/financeState.js";
import { processAdminFinanceSyncJobs } from "./_lib/adminFinanceSyncJobs.js";
import { reconcileCatalogPublicationState } from "./_lib/catalogPublicationReconciliation.js";
import { indonesiaRegencies } from "../src/data/indonesiaRegencies.js";
import { recordSystemEvent } from "./_lib/observability.js";
import { attachOrderMarketingAttribution } from "./_lib/orderMarketingAttribution.js";
import { metaPurchaseSummary } from "./_lib/metaPurchase.js";

const ORDER_ACCESS_COOKIE_NAME = "nixp_order_access";
const CHECKOUT_ACCESS_COOKIE_NAME = "nixp_checkout_access";
const ORDER_ACCESS_MAX_AGE_SECONDS = 60 * 60 * 24 * 14;

export default async function handler(req, res) {
  const action = new URL(req.url || "/", "https://nix-p.com").searchParams.get("commerceAction");
  if (action === "midtrans-token") return handleMidtransToken(req, res);
  if (action === "midtrans-webhook") return handleMidtransWebhook(req, res);
  if (action === "order-status") return handleCustomerOrderStatus(req, res);
  if (action === "maintenance") return handleCommerceMaintenance(req, res);
  if (action === "shipping-quote") return handleRuleShippingQuote(req, res);
  if (action === "shipping-destinations") return handleShippingDestinationSearch(req, res);
  if (req.method !== "POST") return json(res, 405, { ok: false, error: "Method not allowed" });
  if (!isSupabaseConfigured({ requireServiceRole: true })) {
    return json(res, 503, { ok: false, error: "Checkout is not configured." });
  }

  try {
    if (!isCheckoutOrigin(req)) return json(res, 403, { ok: false, error: "Checkout origin is not allowed." });
    const body = parseBody(req.body);
    if (containsClientPrice(body)) {
      return json(res, 400, { ok: false, error: "Checkout prices must be verified by the server." });
    }
    const items = normalizeItems(body.items);
    if (!items.length) return json(res, 400, { ok: false, error: "Cart is empty." });

    const orderId = normalizeOrderId(body.orderId);
    const customer = normalizeCustomer(body.customer);
    const shippingMethod = normalizeShippingMethod(body.shippingMethod);
    const shippingAddress = shippingMethod === "Store Pickup" ? {} : normalizeShippingAddress(body.shippingAddress);
    validateCheckoutDetails(customer, shippingMethod, shippingAddress);
    const existingOrder = await getOrderRecord(orderId);
    const existingOrderAuthorized = existingOrder && hasCheckoutOrderAccess(req, body.orderAccessToken, existingOrder);
    if (existingOrder && !existingOrderAuthorized) {
      return json(res, 409, { ok: false, error: "This checkout session already belongs to an order. Open the secure order link from your NIXP email to continue." });
    }
    if (!existingOrder && !(await consumeCommerceRateLimit("checkout-submit", `${requestClientAddress(req)}:${customer.email.toLowerCase()}`, { limit: 8, windowSeconds: 900 }))) {
      return json(res, 429, { ok: false, error: "Too many checkout attempts. Please wait a few minutes and try again." });
    }
    const ruleQuote = shippingMethod === "JNE"
      ? await validateRuleShippingQuote({ quoteToken: cleanText(body.shippingQuoteToken, 160), items, destinationCode: shippingAddress.regionCode, optionKey: cleanText(body.shippingOption, 180) })
      : null;
    const manualShippingQuote = shippingMethod === "GoSend Manual";
    const usesShippingQuoteFlow = shippingMethod === "JNE" || manualShippingQuote;
    let order = await supabaseFetch(usesShippingQuoteFlow ? "rpc/create_shipping_quote_request" : "rpc/create_checkout_order", {
      method: "POST",
      service: true,
      body: {
        p_order_id: orderId,
        p_customer: customer,
        p_items: items,
        p_shipping_address: shippingAddress,
        p_shipping_method: shippingMethod
      }
    });
    // A JNE order is created before the quoted delivery price is committed.
    // Persist an HttpOnly recovery credential immediately so a temporary
    // failure in that second step can be safely resumed from this browser.
    if (order.customerAccessToken) setCheckoutAccessCookie(req, res, orderId, order.customerAccessToken);
    let orderBeforeQuote = await getOrderRecord(orderId);
    if (ruleQuote?.selectedOption && orderBeforeQuote?.order_status === "Draft" && orderBeforeQuote?.shipping_status === "Awaiting Quote") {
      const option = ruleQuote.selectedOption;
      const packages = ruleQuote.packaging.packages.map((pkg) => {
        const rate = option.packageRates.find((entry) => entry.packageNumber === pkg.packageNumber);
        return { ...pkg, rateId: rate?.rateId || null, shippingAmount: rate?.amount || 0 };
      });
      order = await supabaseFetch("rpc/issue_rule_based_shipping_quote", {
        method: "POST",
        service: true,
        body: {
          p_order_id: orderId,
          p_amount: option.shippingTotal,
          p_courier: option.courier,
          p_service: option.service,
          p_eta: option.eta || null,
          p_packages: packages,
          p_rate_ids: option.packageRates.map((entry) => entry.rateId),
          p_calculator_version: ruleQuote.packaging.calculatorVersion
        }
      });
    }
    const currentOrder = await getOrderRecord(orderId);
    await attachOrderMarketingAttribution(orderId, body.marketingAttribution).catch((error) => {
      // Never let optional, consented measurement interrupt an order.
      recordSystemEvent({ level: "warning", source: "checkout-marketing-attribution", req, error, details: { orderId } }).catch(() => undefined);
    });
    const emailResult = (label) => (error) => ({ delivered: false, label, error: error instanceof Error ? error.message : "Notification delivery failed." });
    const customerAccessToken = order.customerAccessToken || currentOrder?.customer_access_token || "";
    if (customerAccessToken) setCheckoutAccessCookie(req, res, orderId, customerAccessToken);
    const statusUrl = customerAccessToken ? customerOrderStatusUrl(orderId, customerAccessToken) : "";
    // All messages use idempotency keys. Retrying after a partial checkout
    // failure therefore repairs a missed message without sending duplicates.
    const notificationCustomer = currentOrder?.customer || customer;
    const [internal, customerConfirmation] = await Promise.all([
      sendOrderNotification(currentOrder || order, notificationCustomer).catch(emailResult("internal")),
      (manualShippingQuote
        ? sendCustomerShippingQuoteRequest(currentOrder || order, notificationCustomer, statusUrl)
        : shippingMethod === "JNE"
          ? sendCustomerShippingQuoteNotification(currentOrder || order, statusUrl)
          : sendCustomerOrderConfirmation(currentOrder || order, notificationCustomer, { shippingMethod, shippingAddress, statusUrl })
      ).catch(emailResult("customer"))
    ]);
    const notification = { internal, customer: customerConfirmation };
    if (!internal.delivered) console.warn("Internal order notification not delivered", { orderId: order.id, reason: internal.reason || internal.error || "unknown" });
    if (!customerConfirmation.delivered) console.warn("Customer order confirmation not delivered", { orderId: order.id, reason: customerConfirmation.reason || customerConfirmation.error || "unknown" });

    let payment = { available: false, reason: "midtrans-not-configured" };
    if (!manualShippingQuote && ((currentOrder || order).payment_status === "Pending" || order.paymentStatus === "Pending")) {
      try {
        payment = await createMidtransPaymentSession(orderId);
      } catch (paymentError) {
        payment = { available: false, error: paymentError instanceof Error ? paymentError.message : "Unable to start the payment session." };
      }
    }

    return json(res, 200, {
      ok: true,
      notification,
      payment,
      requiresShippingQuote: manualShippingQuote,
      shippingQuote: ruleQuote?.selectedOption || null,
      customerAccessToken,
      statusUrl,
      order: {
        id: order.id,
        status: order.status,
        paymentStatus: order.paymentStatus || currentOrder?.payment_status || null,
        fulfillmentStatus: order.fulfillmentStatus || currentOrder?.fulfillment_status || null,
        shippingStatus: order.shippingStatus || currentOrder?.shipping_status || null,
        paymentExpiresAt: order.paymentExpiresAt || currentOrder?.payment_expires_at || null,
        merchandiseTotal: order.merchandiseTotal || currentOrder?.merchandise_total || order.total,
        shippingTotal: order.shippingTotal || currentOrder?.shipping_total || 0,
        total: order.total,
        items: order.items
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Checkout failed.";
    const status = message.startsWith("OUT_OF_STOCK") || message.startsWith("ITEM_UNAVAILABLE") || message.startsWith("SIZE_")
      ? 409
      : Number(error?.statusCode || 500);
    if (status >= 500) {
      await recordAndAlertCommerceFailure({ source: "checkout-api", alertSource: "Customer checkout", req, error, details: { action: action || "checkout", status } });
    } else {
      await recordSystemEvent({ level: status === 429 ? "warning" : "info", source: "checkout-api", req, error, details: { action: action || "checkout", status } });
    }
    return json(res, status, { ok: false, error: friendlyError(message) });
  }
}

async function handleRuleShippingQuote(req, res) {
  if (req.method !== "POST") return json(res, 405, { ok: false, error: "Method not allowed" });
  if (!isSupabaseConfigured({ requireServiceRole: true })) return json(res, 503, { ok: false, error: "Shipping quotes are not configured." });
  try {
    if (!isCheckoutOrigin(req)) return json(res, 403, { ok: false, error: "Checkout origin is not allowed." });
    const body = parseBody(req.body);
    if (!(await consumeCommerceRateLimit("shipping-quote", requestClientAddress(req), { limit: 90, windowSeconds: 900 }))) {
      return json(res, 429, { ok: false, error: "Too many shipping quote requests. Please wait a moment and try again." });
    }
    const quote = await calculateRuleShippingQuote({ items: normalizeItems(body.items), destinationCode: body.destinationCode });
    return json(res, 200, {
      ok: true,
      destination: quote.destination,
      calculatorVersion: quote.packaging.calculatorVersion,
      totalChargeableWeightKg: quote.packaging.totalChargeableWeightKg,
      packages: quote.packaging.packages,
      options: quote.options,
      quoteToken: quote.quoteToken,
      expiresAt: quote.expiresAt,
      quotedAt: quote.quotedAt
    });
  } catch (error) {
    const status = Number(error?.statusCode || 500);
    if (status >= 500) {
      await recordAndAlertCommerceFailure({ source: "shipping-quote-api", alertSource: "Customer shipping quote", req, error, details: { status } });
    } else {
      await recordSystemEvent({ level: status === 429 ? "warning" : "info", source: "shipping-quote-api", req, error, details: { status } });
    }
    return json(res, status, { ok: false, error: friendlyError(error instanceof Error ? error.message : "Shipping quote failed.") });
  }
}

async function handleShippingDestinationSearch(req, res) {
  if (req.method !== "GET") return json(res, 405, { ok: false, error: "Method not allowed" });
  try {
    if (!isCheckoutOrigin(req)) return json(res, 403, { ok: false, error: "Checkout origin is not allowed." });
    if (!(await consumeCommerceRateLimit("shipping-destinations", requestClientAddress(req), { limit: 120, windowSeconds: 900 }))) return json(res, 429, { ok: false, error: "Too many destination searches." });
    const query = normalizeSearchText(new URL(req.url || "/", "https://www.nix-p.com").searchParams.get("q") || "");
    if (query.length < 3) return json(res, 200, { ok: true, destinations: [] });
    const rows = await supabaseFetch("jne_destinations?select=local_region_code,jne_destination_code,destination_name,province_name,city_or_regency_name,district_name,subdistrict_name,postal_code,normalized_search_text&active=eq.true&limit=1000", { service: true });
    const destinations = (rows || [])
      .filter((row) => normalizeSearchText(row.normalized_search_text || [row.destination_name, row.city_or_regency_name, row.province_name, row.district_name, row.subdistrict_name, row.postal_code].filter(Boolean).join(" ")).includes(query))
      .slice(0, 30)
      .map((row) => ({
        localRegionCode: row.local_region_code,
        jneDestinationCode: row.jne_destination_code,
        provinceName: row.province_name,
        cityName: row.city_or_regency_name || row.destination_name,
        districtName: row.district_name,
        subdistrictName: row.subdistrict_name,
        postalCode: row.postal_code,
        displayName: [row.city_or_regency_name || row.destination_name, row.province_name].filter(Boolean).join(", ")
      }));
    return json(res, 200, { ok: true, destinations });
  } catch (error) {
    return json(res, Number(error?.statusCode || 503), { ok: false, error: error instanceof Error ? error.message : "Destination search unavailable." });
  }
}

function normalizeSearchText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

async function handleCustomerOrderStatus(req, res) {
  if (!isSupabaseConfigured({ requireServiceRole: true })) return json(res, 503, { ok: false, error: "Order status is not configured." });
  const url = new URL(req.url || "/", "https://www.nix-p.com");
  const body = req.method === "POST" ? parseBody(req.body) : {};
  const suppliedOrderId = String(url.searchParams.get("order") || body.orderId || "").trim();
  const suppliedToken = String(url.searchParams.get("token") || body.token || "").trim();
  const cookieAccess = readOrderAccessCookie(req);
  const shouldExchange = body.action === "exchange-access-token";
  const orderId = shouldExchange || suppliedOrderId ? suppliedOrderId : cookieAccess?.orderId || "";
  const token = shouldExchange || suppliedToken ? suppliedToken : cookieAccess?.token || "";
  if (!/^order-[A-Za-z0-9_-]{8,96}$/.test(orderId) || !/^[a-f0-9]{32,96}$/i.test(token)) {
    return json(res, 400, { ok: false, error: "This order link is invalid." });
  }
  try {
    if (!(await consumeCommerceRateLimit("customer-order-status", `${requestClientAddress(req)}:${orderId}`, { limit: 60, windowSeconds: 900 }))) {
      return json(res, 429, { ok: false, error: "Please wait a moment before checking this order again." });
    }
    const order = await getOrderRecord(orderId);
    if (!order || !sameToken(token, order.customer_access_token)) return json(res, 404, { ok: false, error: "Order not found." });
    if (shouldExchange) {
      setOrderAccessCookie(req, res, orderId, token);
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST") {
      if (body.action === "refresh-payment-status") {
        if (!(await consumeCommerceRateLimit("customer-payment-refresh", `${requestClientAddress(req)}:${orderId}`, { limit: 12, windowSeconds: 900 }))) {
          return json(res, 429, { ok: false, error: "Please wait a moment before checking payment again." });
        }
        let refresh;
        try {
          refresh = await refreshCustomerMidtransPayment(orderId);
        } catch (error) {
          await recordAndAlertCommerceFailure({ level: "warning", source: "customer-payment-refresh", alertSource: "Customer payment refresh", req, error, details: { orderId } });
          return json(res, 503, { ok: false, error: "Payment provider is temporarily unavailable. Your order remains active; please try again shortly." });
        }
        const latestOrder = await getOrderRecord(orderId);
        const [quotes, payment] = await Promise.all([
          supabaseFetch(`shipping_quotes?select=courier,service,amount,eta,status,created_at,expires_at&order_id=eq.${encodeURIComponent(orderId)}&order=created_at.desc`, { service: true }),
          customerPaymentSummary(orderId, latestOrder || order)
        ]);
        return json(res, 200, { ok: true, refresh, order: customerOrderSummary(latestOrder || order), quotes: quotes || [], payment });
      }
      if (body.action !== "start-payment") return json(res, 400, { ok: false, error: "Unsupported order action." });
      if (suppliedOrderId && suppliedToken) setOrderAccessCookie(req, res, orderId, token);
      const payment = await createMidtransPaymentSession(orderId);
      return json(res, 200, { ok: true, payment, order: customerOrderSummary(order) });
    }
    if (req.method !== "GET") return json(res, 405, { ok: false, error: "Method not allowed." });
    // Compatibility for old email links. New links place credentials after #,
    // so browsers do not send them to Vercel, logs, analytics, or referrers.
    if (suppliedOrderId && suppliedToken) setOrderAccessCookie(req, res, orderId, token);
    let latestOrder = order;
    let [quotes, payment] = await Promise.all([
      supabaseFetch(`shipping_quotes?select=courier,service,amount,eta,status,created_at,expires_at&order_id=eq.${encodeURIComponent(orderId)}&order=created_at.desc`, { service: true }),
      customerPaymentSummary(orderId, order)
    ]);
    // Snap can return to the finish URL as soon as a QR or payment code is
    // generated. Fetch the provider state before this page renders so that
    // the customer does not lose the instructions while the webhook is pending.
    if (order.order_status === "Active" && order.payment_status === "Pending" && !hasActionableMidtransInstructions(payment.instructions)) {
      try {
        const refresh = await refreshCustomerMidtransPayment(orderId);
        if (refresh.checked) {
          latestOrder = await getOrderRecord(orderId) || order;
          payment = await customerPaymentSummary(orderId, latestOrder);
        }
      } catch (error) {
        // A transient provider error must not hide the secure order page or
        // its existing resume and assistance actions.
        console.warn("Order payment status could not be checked", { orderId, reason: error instanceof Error ? error.message : "unknown" });
      }
    }
    return json(res, 200, { ok: true, order: customerOrderSummary(latestOrder), quotes: quotes || [], payment });
  } catch (error) {
    return json(res, Number(error?.statusCode || 500), { ok: false, error: error instanceof Error ? error.message : "Order status is unavailable." });
  }
}

async function handleCommerceMaintenance(req, res) {
  if (req.method !== "GET") return json(res, 405, { ok: false, error: "Method not allowed." });
  if (!isSupabaseConfigured({ requireServiceRole: true })) return json(res, 503, { ok: false, error: "Commerce maintenance is not configured." });
  if (!validCronSecret(req.headers.authorization, process.env.CRON_SECRET)) return json(res, 401, { ok: false, error: "Unauthorized." });
  try {
    // Verify provider state before releasing expired reservations. A payment
    // completed near the deadline must be recorded before stock can be freed.
    const paymentReconciliation = await reconcilePendingMidtransPayments({ limit: 20, source: "scheduled-maintenance" });
    const maintenance = await expirePendingOrders();
    const outbox = await drainNotificationOutbox(50);
    // The five-minute Pro cron is deliberately limited to customer-facing
    // commerce recovery. It must not trigger catalog research or broad data
    // synchronization repeatedly throughout the day.
    if (String(req.headers["x-vercel-cron-schedule"] || "") === "*/5 * * * *") {
      return json(res, 200, {
        ok: true,
        scope: "commerce-recovery",
        maintenance,
        outbox,
        paymentReconciliation,
        checkedAt: new Date().toISOString()
      });
    }
    // These jobs can all write catalog products. Run them in order so a
    // publication revision cannot invalidate an in-flight Finance sync.
    const [shippingResult, catalogResult] = await Promise.allSettled([
      runShippingMaintenance({ mode: "daily" }),
      (async () => {
        const financeSync = await processAdminFinanceSyncJobs({ limit: 10 });
        const financeState = await readFinanceState();
        await syncFinanceInventoryToCatalog(financeState, { enrich: false });
        const catalog = { inventoryStock: financeState.inventoryStock?.length || 0 };
        const financeCatalogSync = await processFinanceCatalogSyncJobs({ limit: 10 });
        const publication = await reconcileCatalogPublicationState();
        return { catalog, publication, financeSync, financeCatalogSync };
      })()
    ]);
    if (catalogResult.status === "rejected") throw catalogResult.reason;
    if (shippingResult.status === "rejected") throw shippingResult.reason;
    const shipping = shippingResult.value;
    const { catalog, publication, financeSync, financeCatalogSync } = catalogResult.value;
    return json(res, 200, {
      ok: true,
      scope: "daily-operations",
      maintenance,
      outbox,
      paymentReconciliation,
      shipping,
      catalog,
      research: { skipped: true, reason: "manual-only" },
      publication,
      financeSync,
      financeCatalogSync,
      checkedAt: new Date().toISOString()
    });
  } catch (error) {
    await recordAndAlertCommerceFailure({ source: "commerce-maintenance", alertSource: "Commerce maintenance", req, error });
    return json(res, 500, { ok: false, error: error instanceof Error ? error.message : "Commerce maintenance failed." });
  }
}

function recordAndAlertCommerceFailure({ level = "error", source, alertSource, req, error, details = {} }) {
  const message = error instanceof Error ? error.message : String(error || "Unknown commerce failure");
  const backgroundWork = Promise.allSettled([
    recordSystemEvent({ level, source, req, error, details }),
    sendCommerceOperationalAlert({
      source: alertSource || source,
      message,
      details,
      dedupeKey: `${message}-${new Date().toISOString().slice(0, 13)}`
    }, { queueOnly: true })
  ]).then(() => drainNotificationOutbox(8)).catch((drainError) => {
    console.warn("Commerce alert delivery deferred", drainError instanceof Error ? drainError.message : drainError);
  });
  try {
    waitUntil(backgroundWork);
  } catch (scheduleError) {
    console.warn("Commerce alert delivery could not be scheduled", scheduleError instanceof Error ? scheduleError.message : scheduleError);
  }
}

function sameToken(provided, stored) {
  const left = Buffer.from(String(provided || ""));
  const right = Buffer.from(String(stored || ""));
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function readOrderAccessCookie(req) {
  return readAccessCookie(req, ORDER_ACCESS_COOKIE_NAME);
}

function readCheckoutAccessCookie(req) {
  return readAccessCookie(req, CHECKOUT_ACCESS_COOKIE_NAME);
}

function readAccessCookie(req, name) {
  const value = String(req.headers.cookie || "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value.slice(name.length + 1), "base64url").toString("utf8"));
    const orderId = String(parsed?.orderId || "").trim();
    const token = String(parsed?.token || "").trim();
    return /^order-[A-Za-z0-9_-]{8,96}$/.test(orderId) && /^[a-f0-9]{32,96}$/i.test(token) ? { orderId, token } : null;
  } catch {
    return null;
  }
}

function setOrderAccessCookie(req, res, orderId, token) {
  setAccessCookie(req, res, ORDER_ACCESS_COOKIE_NAME, "/api/order-status", orderId, token);
}

function setCheckoutAccessCookie(req, res, orderId, token) {
  setAccessCookie(req, res, CHECKOUT_ACCESS_COOKIE_NAME, "/api/checkout", orderId, token);
  // Snap can return without the URL fragment. Keep the same HttpOnly access
  // credential available to the order-status endpoint on this device.
  setOrderAccessCookie(req, res, orderId, token);
}

function setAccessCookie(req, res, name, path, orderId, token) {
  const payload = Buffer.from(JSON.stringify({ orderId, token })).toString("base64url");
  const host = String(req.headers.host || "");
  const proto = String(req.headers["x-forwarded-proto"] || "");
  const secure = proto === "https" || (!host.includes("localhost") && !host.startsWith("127.0.0.1"));
  const cookie = `${name}=${payload}; Path=${path}; Max-Age=${ORDER_ACCESS_MAX_AGE_SECONDS}; HttpOnly; ${secure ? "Secure; " : ""}SameSite=Lax`;
  const existing = res.getHeader("Set-Cookie");
  const cookies = (Array.isArray(existing) ? existing : existing ? [existing] : [])
    .filter((entry) => !String(entry).startsWith(`${name}=`));
  res.setHeader("Set-Cookie", [...cookies, cookie]);
}

function hasCheckoutOrderAccess(req, providedToken, order) {
  if (sameToken(providedToken, order.customer_access_token)) return true;
  const cookieAccess = readCheckoutAccessCookie(req);
  return cookieAccess?.orderId === order.id && sameToken(cookieAccess.token, order.customer_access_token);
}

function validCronSecret(header, secret) {
  const expected = String(secret || "");
  const received = String(header || "").replace(/^Bearer\s+/i, "");
  if (!expected || !received) return false;
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function customerOrderSummary(order) {
  return {
    id: order.id,
    reference: order.public_reference,
    orderStatus: order.order_status,
    paymentStatus: order.payment_status,
    fulfillmentStatus: order.fulfillment_status,
    shippingStatus: order.shipping_status,
    shippingMethod: order.shipping_method,
    courier: order.courier,
    trackingNumber: order.tracking_number,
    merchandiseTotal: order.merchandise_total,
    shippingTotal: order.shipping_total,
    total: order.grand_total,
    paymentExpiresAt: order.payment_expires_at,
    createdAt: order.created_at,
    items: (order.items || []).map((item) => ({ artist: item.artist, title: item.title, size: item.size_label, quantity: item.quantity, lineTotal: item.line_total }))
  };
}

async function customerPaymentSummary(orderId, order) {
  const attempts = await supabaseFetch(`payment_attempts?select=status,payload&order_id=eq.${encodeURIComponent(orderId)}&provider=eq.Midtrans&limit=1`, { service: true });
  const attempt = Array.isArray(attempts) ? attempts[0] : null;
  let instructions = safeMidtransPaymentInstructions(attempt?.payload?.paymentInstructions || {});

  if (!instructions) {
    const receipts = await supabaseFetch(`webhook_receipts?select=payload,created_at&provider=eq.Midtrans&payload->>order_id=eq.${encodeURIComponent(orderId)}&order=created_at.desc&limit=1`, { service: true });
    instructions = safeMidtransPaymentInstructions(Array.isArray(receipts) ? receipts[0]?.payload : null);
  }

  const expired = order.order_status === "Active" && order.payment_status === "Pending"
    && new Date(order.payment_expires_at).getTime() <= Date.now();
  const canPay = order.order_status === "Active" && order.payment_status === "Pending" && !expired;
  const resumeAvailable = canPay && hasUsableMidtransRedirect(attempt?.payload?.redirectUrl, process.env.MIDTRANS_ENV);
  const actionableInstructions = hasActionableMidtransInstructions(instructions);
  const attemptStatus = attempt?.status || "Unavailable";
  return {
    provider: "Midtrans",
    attemptStatus,
    purchase: metaPurchaseSummary(order, attempt),
    resumeAvailable,
    resumeUrl: resumeAvailable ? attempt.payload.redirectUrl : null,
    startAvailable: canPay && !resumeAvailable && !actionableInstructions && ["Unavailable", "Creation Failed", "Pending"].includes(attemptStatus),
    assistanceRequired: !resumeAvailable && !actionableInstructions && attemptStatus === "Provider Pending",
    expired,
    instructions: canPay && actionableInstructions ? instructions : null
  };
}

function parseBody(body) {
  try {
    return typeof body === "string" ? JSON.parse(body || "{}") : body || {};
  } catch {
    const error = new Error("Invalid checkout payload.");
    error.statusCode = 400;
    throw error;
  }
}

function containsClientPrice(value) {
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, nested]) => {
    const normalized = key.toLowerCase();
    if (["price", "total", "linetotal", "subtotal", "amount"].includes(normalized)) return true;
    return containsClientPrice(nested);
  });
}

function normalizeItems(items) {
  const counts = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const id = typeof item === "string" ? item : String(item?.id || "");
    const size = typeof item === "string" ? "" : String(item?.size || "").trim();
    const quantity = typeof item === "string" ? 1 : Number(item?.quantity || 1);
    if (!id || !Number.isFinite(quantity) || quantity <= 0) continue;
    const key = `${id}::${size}`;
    counts.set(key, {
      id,
      size,
      quantity: (counts.get(key)?.quantity || 0) + Math.min(20, Math.floor(quantity))
    });
  }
  return [...counts.values()];
}

function normalizeOrderId(value) {
  const token = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{8,96}$/.test(token)) {
    const error = new Error("Invalid checkout session. Please try again.");
    error.statusCode = 400;
    throw error;
  }
  return `order-${token}`;
}

function normalizeCustomer(customer) {
  return {
    name: cleanText(customer?.name, 160),
    email: cleanText(customer?.email, 254),
    whatsapp: cleanText(customer?.whatsapp, 48),
    notes: cleanText(customer?.notes, 2000)
  };
}

function normalizeShippingMethod(value) {
  const method = cleanText(value, 80);
  if (!["JNE", "GoSend Manual", "Store Pickup"].includes(method)) {
    const error = new Error("Please choose a valid shipping method.");
    error.statusCode = 400;
    throw error;
  }
  return method;
}

function validateCheckoutDetails(customer, shippingMethod, address) {
  if (!customer.name) throwCheckoutError("Please enter your name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) throwCheckoutError("Please enter a valid email address.");
  if (!customer.whatsapp) throwCheckoutError("Please enter a WhatsApp number.");
  if (shippingMethod === "Store Pickup") return;
  if (address.country !== "Indonesia") throwCheckoutError("Online checkout is currently available for delivery within Indonesia only.");
  for (const [key, label] of [
    ["recipient", "recipient name"],
    ["phone", "recipient phone"],
    ["address1", "address"],
    ["district", "district"],
    ["city", "city or regency"],
    ["province", "province"]
  ]) {
    if (!address[key]) throwCheckoutError(`Please enter the ${label}.`);
  }
  const region = indonesiaRegencies.find((item) => item.code === address.regionCode);
  if (!region || region.city !== address.city || region.province !== address.province) {
    throwCheckoutError("Please select a valid Indonesian city or regency.");
  }
  if (!/^\d{5}$/.test(address.postalCode)) throwCheckoutError("Please enter a valid 5-digit Indonesian postal code.");
}

function throwCheckoutError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  throw error;
}

function cleanText(value, limit) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, limit);
}

function friendlyError(message) {
  if (message.startsWith("OUT_OF_STOCK")) return "One or more selected items are no longer available in that quantity.";
  if (message.startsWith("ITEM_UNAVAILABLE")) return "One or more cart items are no longer available.";
  if (message.startsWith("SIZE_REQUIRED")) return "Please select a size before submitting your order.";
  if (message.startsWith("SIZE_UNAVAILABLE")) return "The selected size is no longer available.";
  if (message === "CART_EMPTY") return "Cart is empty.";
  return message;
}

function isCheckoutOrigin(req) {
  const origin = String(req.headers?.origin || "").replace(/\/$/, "");
  if (!origin) return true;
  return [
    "https://nix-p.com",
    "https://www.nix-p.com",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "http://localhost:4174",
    "http://127.0.0.1:4174"
  ].includes(origin);
}

function customerOrderStatusUrl(orderId, token) {
  const base = String(process.env.NIXP_PUBLIC_SITE_URL || "https://www.nix-p.com").replace(/\/$/, "");
  return `${base}/order-status#order=${encodeURIComponent(orderId)}&token=${encodeURIComponent(token)}`;
}
