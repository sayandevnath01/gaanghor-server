// WhatsApp number for notifications (also shown in footer)
const WHATSAPP_NUMBER = "8801897077510";
const SHOP_NAME = "মালেরঘর";

let products = [];
let currentProduct = null;

const taka = n => "৳" + Number(n).toLocaleString("bn-BD");

const list = document.getElementById("productList");
const modalEl = document.getElementById("orderModal");
const orderModal = new bootstrap.Modal(modalEl);
const qtyInput = document.getElementById("custQty");
const form = document.getElementById("orderForm");
const alertBox = document.getElementById("formAlert");
const submitBtn = form.querySelector('button[type="submit"]');

function showAlert(msg) {
  alertBox.textContent = msg;
  alertBox.style.display = "block";
}

// ---------- Load products from API ----------
async function loadProducts() {
  try {
    const res = await fetch("/api/products");
    const data = await res.json();
    products = data.products || [];
    renderProducts();
  } catch (err) {
    list.innerHTML = `<p class="text-center text-danger">প্রোডাক্ট লোড করা যাচ্ছে না। পরে আবার চেষ্টা করুন।</p>`;
  }
}

function renderProducts() {
  list.innerHTML = products.map(p => `
    <div class="col-md-6 col-lg-4">
      <div class="card product-card">
        <div class="product-img">${p.icon || "🍯"}</div>
        <div class="card-body d-flex flex-column">
          <h5 class="fw-bold">${p.name}</h5>
          <p class="text-muted small flex-grow-1">${p.description || ""}</p>
          <div class="d-flex justify-content-between align-items-center mt-3">
            <span class="price">${taka(p.price)}</span>
            <button class="btn btn-honey btn-sm px-3 buy-btn" data-id="${p.id}">অর্ডার করুন</button>
          </div>
        </div>
      </div>
    </div>`).join("");
}

// ---------- Totals (display only; the server recalculates) ----------
function getDeliveryArea() {
  return document.querySelector('input[name="delivery"]:checked').value; // inside | outside
}
function getDeliveryCharge() {
  return getDeliveryArea() === "inside" ? 60 : 120;
}
function getQty() {
  return Math.max(1, parseInt(qtyInput.value, 10) || 1);
}
function updateTotals() {
  if (!currentProduct) return;
  const sub = currentProduct.price * getQty();
  const del = getDeliveryCharge();
  document.getElementById("subTotal").textContent = taka(sub);
  document.getElementById("deliveryShow").textContent = taka(del);
  document.getElementById("grandTotal").textContent = taka(sub + del);
}

// ---------- Open modal ----------
list.addEventListener("click", e => {
  const btn = e.target.closest(".buy-btn");
  if (!btn) return;
  currentProduct = products.find(p => p.id == btn.dataset.id);
  document.getElementById("modalTitle").textContent = currentProduct.name;
  qtyInput.value = 1;
  alertBox.style.display = "none";
  updateTotals();
  orderModal.show();
});

qtyInput.addEventListener("input", updateTotals);
document.querySelectorAll('input[name="delivery"]').forEach(r =>
  r.addEventListener("change", updateTotals)
);

// ---------- Submit order ----------
form.addEventListener("submit", async e => {
  e.preventDefault();
  alertBox.style.display = "none";

  const payload = {
    name: document.getElementById("custName").value.trim(),
    phone: document.getElementById("custPhone").value.trim(),
    district: document.getElementById("custDistrict").value,
    thana: document.getElementById("custThana").value.trim(),
    address: document.getElementById("custAddress").value.trim(),
    productId: currentProduct.id,
    quantity: getQty(),
    deliveryArea: getDeliveryArea(),
    paymentMethod: document.querySelector('input[name="payment"]:checked').value // cod | online
  };

  submitBtn.disabled = true;
  submitBtn.textContent = "অপেক্ষা করুন...";

  try {
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();

    if (!res.ok || !data.ok) {
      showAlert(data.error || "অর্ডার জমা দেওয়া যায়নি।");
      return;
    }

    // Online payment: send customer to the payment gateway
    if (data.redirectUrl) {
      window.location.href = data.redirectUrl;
      return;
    }

    // Cash on delivery: show confirmation and notify the shop on WhatsApp
    const msg =
`🛒 *নতুন অর্ডার - ${SHOP_NAME}*
অর্ডার আইডি: ${data.orderId}
পণ্য: ${currentProduct.name} × ${payload.quantity}
সর্বমোট: ${taka(data.total)} (ক্যাশ অন ডেলিভারি)
ক্রেতা: ${payload.name}, ${payload.phone}
ঠিকানা: ${payload.address}, ${payload.thana}, ${payload.district}`;

    window.open(`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(msg)}`, "_blank");
    orderModal.hide();
    form.reset();
    window.location.href = `/order-status.html?order=${encodeURIComponent(data.orderId)}&status=success`;
  } catch (err) {
    showAlert("নেটওয়ার্ক সমস্যা হয়েছে। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "অর্ডার নিশ্চিত করুন";
  }
});

// ---------- Floating WhatsApp ----------
document.getElementById("floatWa").href =
  `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent("আসসালামু আলাইকুম, আমি " + SHOP_NAME + " থেকে জানতে চাই...")}`;

loadProducts();
