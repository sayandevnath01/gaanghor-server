// SSLCommerz payment gateway helper (Bangladesh).
// Docs: https://developer.sslcommerz.com
// The endpoints below are the standard ones; confirm them against your
// SSLCommerz merchant panel documentation before going live.

const isSandbox = process.env.SSLC_SANDBOX !== "false";
const HOST = isSandbox
  ? "https://sandbox.sslcommerz.com"
  : "https://securepay.sslcommerz.com";

const STORE_ID = process.env.SSLC_STORE_ID;
const STORE_PASSWD = process.env.SSLC_STORE_PASSWD;

/**
 * Create a payment session and return the gateway page URL to redirect the customer to.
 */
async function initPayment({ tranId, amount, customer, baseUrl, productName }) {
  const body = new URLSearchParams({
    store_id: STORE_ID,
    store_passwd: STORE_PASSWD,
    total_amount: String(amount),
    currency: "BDT",
    tran_id: tranId,
    success_url: `${baseUrl}/api/payment/success`,
    fail_url: `${baseUrl}/api/payment/fail`,
    cancel_url: `${baseUrl}/api/payment/cancel`,
    ipn_url: `${baseUrl}/api/payment/ipn`,

    cus_name: customer.name,
    cus_email: "customer@gaanghor.local", // SSLCommerz requires an email field
    cus_add1: customer.address,
    cus_city: customer.district,
    cus_country: "Bangladesh",
    cus_phone: customer.phone,

    shipping_method: "NO",
    ship_name: customer.name,
    ship_add1: customer.address,
    ship_city: customer.district,
    ship_country: "Bangladesh",

    product_name: productName,
    product_category: "Food",
    product_profile: "general",
  });

  const res = await fetch(`${HOST}/gwprocess/v4/api.php`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = await res.json();

  if (data.status !== "SUCCESS" || !data.GatewayPageURL) {
    throw new Error(`SSLCommerz init failed: ${data.failedreason || data.status || "unknown"}`);
  }
  return data.GatewayPageURL;
}

/**
 * Server-side validation of a payment. Never trust the browser callback alone.
 * Returns true only if the gateway confirms the transaction, with the same amount and tran_id.
 */
async function validatePayment({ valId, tranId, amount }) {
  if (!valId) return false;

  const params = new URLSearchParams({
    val_id: valId,
    store_id: STORE_ID,
    store_passwd: STORE_PASSWD,
    format: "json",
  });

  const res = await fetch(`${HOST}/validator/api/validationserverAPI.php?${params}`);
  const data = await res.json();

  const okStatus = data.status === "VALID" || data.status === "VALIDATED";
  const sameTran = data.tran_id === tranId;
  const sameAmount = Math.abs(Number(data.amount) - Number(amount)) < 0.5;

  return okStatus && sameTran && sameAmount;
}

module.exports = { initPayment, validatePayment };
