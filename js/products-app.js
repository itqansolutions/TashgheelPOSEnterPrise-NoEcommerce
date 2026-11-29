// products-app.js
// API_URL is defined in auth.js

document.addEventListener("DOMContentLoaded", () => {
  loadProducts();
  loadCategories();
  loadOpeningStores();

  // Opening quantity only makes sense while the product tracks stock
  const trackToggle = document.getElementById("product-track-stock");
  if (trackToggle) {
      trackToggle.addEventListener("change", (e) => {
          const group = document.getElementById("opening-stock-group");
          if (group) group.style.display = e.target.checked ? "" : "none";
      });
  }

  document.getElementById("product-form").addEventListener("submit", handleAddProduct);
  document.getElementById("edit-product-form").addEventListener("submit", handleUpdateProduct);
  document.getElementById("category-form-modal").addEventListener("submit", handleAddCategory);
  
  // Search listener
  const searchInput = document.getElementById("product-search");
  if (searchInput) {
      searchInput.addEventListener("input", filterProducts);
  }

  // Variants Toggle
  const variantsToggle = document.getElementById("product-has-variants");
  if (variantsToggle) {
      variantsToggle.addEventListener("change", (e) => {
          const section = document.getElementById("variants-section");
          if (section) {
              section.classList.remove("hidden");
              section.style.display = e.target.checked ? "block" : "none";
          }
          // Opening quantity is entered per simple product; variant products take stock per variant
          const group = document.getElementById("opening-stock-group");
          if (group) group.style.display = e.target.checked ? "none" : "";
      });
  }

  // Expose functions globally
  window.openCategoryModal = openCategoryModal;
  window.closeCategoryModal = closeCategoryModal;
  window.deleteCategory = deleteCategory;
  window.deleteProduct = deleteProduct;
  window.editProduct = editProduct;
  window.generateVariants = generateVariants;
});

// --- SEARCH ---
function filterProducts() {
    const term = document.getElementById("product-search").value.toLowerCase();
    const rows = document.querySelectorAll("#product-table-body tr");
    rows.forEach(row => {
        const text = row.textContent.toLowerCase();
        row.style.display = text.includes(term) ? "" : "none";
    });
}

// --- VARIANTS ---
function generateVariants() {
    const optName = document.getElementById("variant-opt-name").value.trim() || "Option";
    const valuesStr = document.getElementById("variant-opt-values").value.trim();
    if (!valuesStr) return alert("Enter variant values (e.g. Red, Blue)");
    
    const values = valuesStr.split(",").map(v => v.trim()).filter(v => v);
    const tbody = document.getElementById("variants-table-body");
    
    // Default base values
    const basePrice = document.getElementById("product-price").value || "0";
    const baseCost = document.getElementById("product-cost").value || "0";

    values.forEach(val => {
        const tr = document.createElement("tr");
        tr.className = "variant-row";
        tr.innerHTML = `
            <td class="px-4 py-2 font-bold text-brand-dark">
               <input type="hidden" class="v-opt-name" value="${optName}">
               <input type="hidden" class="v-opt-value" value="${val}">
               ${val}
            </td>
            <td class="px-4 py-2"><input type="text" class="v-sku premium-input !py-1 !text-xs" placeholder="SKU/Barcode"></td>
            <td class="px-4 py-2"><input type="number" step="0.01" class="v-cost premium-input !py-1 !text-xs" value="${baseCost}" style="width:90px" placeholder="Cost"></td>
            <td class="px-4 py-2"><input type="number" min="0" step="any" class="v-stock premium-input !py-1 !text-xs" value="0" style="width:70px" placeholder="0"></td>
            <td class="px-4 py-2"><input type="number" step="0.01" class="v-price premium-input !py-1 !text-xs text-brand-green font-bold" value="${basePrice}" style="width:90px" placeholder="Price"></td>
            <td class="px-4 py-2"><input type="text" class="v-image premium-input !py-1 !text-xs" placeholder="Image URL"></td>
            <td class="px-4 py-2 text-center"><button type="button" onclick="this.closest('tr').remove()" class="text-red-500 hover:text-red-700 font-bold px-2 py-1 rounded hover:bg-red-50">✕</button></td>
        `;
        tbody.appendChild(tr);
    });
    
    document.getElementById("variant-opt-values").value = "";
}

// --- PRODUCTS ---

async function loadProducts() {
  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/products`, {
      headers: { 'x-auth-token': token }
    });
    if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
            alert("Session expired or access denied");
            window.location.href = "index.html";
        }
        return;
    }
    const products = await response.json();
    window.allProducts = products;

    renderProductTable(products);
  } catch (error) {
    console.error('Error loading products:', error);
  }
}

async function loadOpeningStores() {
  const selects = ["product-opening-store", "variant-opening-store"]
      .map(id => document.getElementById(id))
      .filter(Boolean);
  if (selects.length === 0) return;
  try {
      const stores = (window.StoreContext && window.StoreContext.loadStores)
          ? await window.StoreContext.loadStores()
          : await (await fetch(`${API_URL}/stores`, { headers: { 'x-auth-token': localStorage.getItem('token') } })).json();
      const active = (window.StoreContext && window.StoreContext.getActiveStoreId && window.StoreContext.getActiveStoreId()) || null;
      selects.forEach(select => {
          select.innerHTML = "";
          (Array.isArray(stores) ? stores : []).forEach(s => {
              const opt = document.createElement("option");
              opt.value = s.id;
              opt.textContent = s.name;
              if (active && String(s.id) === String(active)) opt.selected = true;
              select.appendChild(opt);
          });
      });
  } catch (err) {
      console.error('Failed to load stores for opening stock:', err);
  }
}

function escapeAttr(str) {
    if (!str) return '';
    return String(str).replace(/'/g, "\\'").replace(/"/g, '&quot;');
}

function renderProductTable(products) {
    const tbody = document.getElementById("product-table-body");
    tbody.innerHTML = "";

    products.forEach((p) => {
      const row = document.createElement("tr");
      
      const vsList = Array.isArray(p.variantStocks) ? p.variantStocks : [];
      let totalStock = 0;
      if (vsList.length > 0) {
          totalStock = vsList.reduce((sum, vs) => sum + Number(vs.quantity || 0), 0);
      } else {
          totalStock = Number(p.stock || 0);
      }

      const hasVarBadge = p.hasVariants 
          ? `<span class="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 ml-1">🏷️ ${(p.variants || []).length} Variants</span>`
          : '';

      row.innerHTML = `
        <td>
            <div style="font-weight:bold;">${p.name} ${hasVarBadge}</div>
            <div style="font-size:0.8em; color:#666;">${p.code || '-'}</div>
        </td>
        <td>${p.barcode || "-"}</td>
        <td>${p.category || "-"}</td>
        <td class="text-brand-green font-bold">${p.price?.toFixed(2) || "0.00"}</td>
        <td class="font-bold font-mono text-base ${totalStock <= 0 ? 'text-rose-600' : 'text-slate-800'}">${p.trackStock === false ? '∞' : totalStock}</td>
        <td class="flex items-center gap-1.5 flex-wrap">
          <button class="btn btn-primary btn-sm" onclick="openProductMatrixModal('${p.id}', '${escapeAttr(p.name)}')" title="عرض مصفوفة المخزون بالمخازن">
            🏢 المخزون / Matrix
          </button>
          <button class="btn btn-secondary btn-sm" onclick="editProduct('${p.id}')">✏️</button>
          <button class="btn btn-danger btn-sm" onclick="deleteProduct('${p.id}')">🗑️</button>
        </td>
      `;
      tbody.appendChild(row);
    });
}


async function handleAddProduct(e) {
  e.preventDefault();

  const name = document.getElementById("product-name").value.trim();
  const category = document.getElementById("product-category").value;
  const barcode = document.getElementById("product-barcode").value.trim();
  const price = parseFloat(document.getElementById("product-price").value);
  const cost = parseFloat(document.getElementById("product-cost")?.value) || 0;
  const trackStock = document.getElementById("product-track-stock").checked;
  const hasVariants = document.getElementById("product-has-variants") ? document.getElementById("product-has-variants").checked : false;
  const imageUrl = document.getElementById("product-image-url").value.trim();

  if (!name || isNaN(price)) return alert("Please fill required fields");

  let variants = [];
  if (hasVariants) {
      const rows = document.querySelectorAll(".variant-row");
      rows.forEach(row => {
          variants.push({
              id: crypto.randomUUID(), // Local generate ID
              sku: row.querySelector('.v-sku').value.trim(),
              barcode: row.querySelector('.v-sku').value.trim(),
              price: parseFloat(row.querySelector('.v-price')?.value) || price,
              cost: parseFloat(row.querySelector('.v-cost')?.value) || 0,
              stock: parseFloat(row.querySelector('.v-stock')?.value) || 0,
              imageUrl: row.querySelector('.v-image')?.value.trim() || '',
              attributes: {
                  [row.querySelector('.v-opt-name').value]: row.querySelector('.v-opt-value').value
              }
          });
      });
  }

  const product = {
    name,
    category,
    barcode,
    price,
    cost,
    trackStock,
    imageUrl,
    hasVariants,
    variants,
    openingStock: trackStock ? (parseFloat(document.getElementById("product-stock")?.value) || 0) : 0,
    storeId: (hasVariants
      ? document.getElementById("variant-opening-store")?.value
      : document.getElementById("product-opening-store")?.value) || null,
    active: true
  };

  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-auth-token': token
      },
      body: JSON.stringify(product)
    });

    if (response.ok) {
      alert('Product added successfully');
      e.target.reset();
      loadProducts();
    } else {
      const err = await response.json();
      alert('Failed: ' + err.msg);
    }
  } catch (error) {
    console.error('Error:', error);
  }
}

function editProduct(id) {
  const product = window.allProducts?.find(p => p.id === id);
  if (!product) return;

  document.getElementById("edit-product-id").value = product.id;
  document.getElementById("edit-product-name").value = product.name;
  document.getElementById("edit-product-barcode").value = product.barcode || "";
  document.getElementById("edit-product-price").value = product.price;
  const editCostEl = document.getElementById("edit-product-cost");
  if (editCostEl) editCostEl.value = product.cost || 0;
  document.getElementById("edit-product-track-stock").checked = product.trackStock !== false;
  document.getElementById("edit-product-image-url").value = product.imageUrl || "";

  // Category
  const editCat = document.getElementById("edit-product-category");
  const mainCat = document.getElementById("product-category");
  editCat.innerHTML = mainCat.innerHTML;
  editCat.value = product.category || "";

  document.getElementById("editProductModal").style.display = "flex";
}

function closeEditProductModal() {
  document.getElementById("editProductModal").style.display = "none";
}

async function handleUpdateProduct(e) {
  e.preventDefault();

  const id = document.getElementById("edit-product-id").value;
  const name = document.getElementById("edit-product-name").value.trim();
  const barcode = document.getElementById("edit-product-barcode").value.trim();
  const category = document.getElementById("edit-product-category").value;
  const price = parseFloat(document.getElementById("edit-product-price").value);
  const cost = parseFloat(document.getElementById("edit-product-cost")?.value);
  const trackStock = document.getElementById("edit-product-track-stock").checked;
  const imageUrl = document.getElementById("edit-product-image-url").value.trim();
 
  // We are not updating variants in edit right now, but we will pass the basic fields
  const updates = { name, barcode, category, price, ...(isNaN(cost) ? {} : { cost }), trackStock, imageUrl };

  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/products/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-auth-token': token
      },
      body: JSON.stringify(updates)
    });

    if (response.ok) {
      alert("Updated successfully");
      closeEditProductModal();
      loadProducts();
    }
  } catch (error) {
    console.error(error);
  }
}

async function deleteProduct(id) {
  if (!confirm("Delete this product?")) return;
  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/products/${id}`, {
      method: 'DELETE',
      headers: { 'x-auth-token': token }
    });
    if (response.ok) loadProducts();
  } catch (e) {
    console.error(e);
  }
}

// --- CATEGORIES ---

async function loadCategories() {
  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/categories`, {
      headers: { 'x-auth-token': token }
    });
    if (!response.ok) return;
    
    const categories = await response.json();
    const select = document.getElementById("product-category");
    const listBody = document.getElementById("category-list-body");

    select.innerHTML = '<option value="">-- Select Category --</option>';
    listBody.innerHTML = "";

    categories.forEach(cat => {
      const opt = document.createElement("option");
      opt.value = cat.name;
      opt.textContent = cat.name;
      select.appendChild(opt);

      const row = document.createElement("tr");
      row.innerHTML = `
                <td>${cat.name}</td>
                <td style="text-align:right;">
                    <button class="btn btn-danger btn-sm" onclick="deleteCategory('${cat.id}')">🗑️</button>
                </td>
            `;
      listBody.appendChild(row);
    });
  } catch (error) {
    console.error(error);
  }
}

function openCategoryModal() {
  document.getElementById("categoryModal").style.display = "flex";
}

function closeCategoryModal() {
  document.getElementById("categoryModal").style.display = "none";
}

async function handleAddCategory(e) {
  e.preventDefault();
  const input = document.getElementById("new-category-modal");
  const name = input.value.trim();
  if (!name) return;

  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/categories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ name })
    });

    if (response.ok) {
      input.value = "";
      loadCategories();
    }
  } catch (error) {
    console.error(error);
  }
}

async function deleteCategory(id) {
  if (!confirm('Delete category?')) return;
  try {
    const token = localStorage.getItem('token');
    await fetch(`${API_URL}/categories/${id}`, {
      method: 'DELETE',
      headers: { 'x-auth-token': token }
    });
    loadCategories();
  } catch (error) {
    console.error(error);
  }
}

// ─────────────────────────────────────────────────────────────
// PHASE 2A.6: Interactive Variant x Store Matrix & Ledger Drill-Down
// ─────────────────────────────────────────────────────────────

async function openProductMatrixModal(productId, productName) {
    const modal = document.getElementById("productInventoryMatrixModal");
    const container = document.getElementById("matrix-table-container");
    const nameEl = document.getElementById("matrix-modal-product-name");
    const drilldown = document.getElementById("matrix-drilldown-panel");

    if (nameEl) nameEl.textContent = productName;
    if (drilldown) drilldown.style.display = "none";
    if (container) {
        container.innerHTML = `<div class="text-center py-8 text-gray-500"><i class="fas fa-spinner fa-spin mr-2"></i> جاري تحميل مصفوفة المخزون...</div>`;
    }
    if (modal) modal.style.display = "flex";

    try {
        const token = localStorage.getItem('token');
        const res = await fetch(`${API_URL}/inventory/product-matrix/${encodeURIComponent(productId)}`, {
            headers: { 'x-auth-token': token }
        });

        if (!res.ok) {
            container.innerHTML = `<div class="text-center py-6 text-red-500">فشل في تحميل مصفوفة المخزون</div>`;
            return;
        }

        const data = await res.json();
        renderMatrixTable(data);
    } catch (err) {
        console.error("Matrix load error:", err);
        container.innerHTML = `<div class="text-center py-6 text-red-500">حدث خطأ في الاتصال</div>`;
    }
}

function renderMatrixTable(matrixData) {
    const container = document.getElementById("matrix-table-container");
    if (!container) return;

    const { stores = [], rows = [], storeTotals = {}, grandTotal = 0, product } = matrixData;

    let storeHeaders = stores.map(s => `
        <th class="px-4 py-2 text-center text-xs font-bold uppercase tracking-wider bg-slate-100 text-slate-700">
            ${s.isReconciling ? '🔒 ' : ''}${s.name}
            ${s.isReconciling ? '<span class="block text-[9px] text-amber-700 font-normal">قيد الجرد</span>' : ''}
        </th>
    `).join('');

    let tableRows = rows.map(r => {
        let storeCells = stores.map(s => {
            const qty = r.storeStocks[s.id] || 0;
            const isZero = qty === 0;
            const isNeg = qty < 0;
            const btnColor = isNeg ? 'text-red-700 bg-red-50 hover:bg-red-100' : isZero ? 'text-gray-400 bg-gray-50 hover:bg-gray-100' : 'text-blue-700 bg-blue-50 hover:bg-blue-100 font-bold';

            return `
                <td class="px-4 py-2 text-center">
                    <button type="button"
                            class="px-2.5 py-1 text-xs rounded border border-gray-200 transition-colors ${btnColor}"
                            onclick="openDrilldown('${product.id}', '${s.id}', '${r.variantId || ''}', '${escapeAttr(r.label)}', '${escapeAttr(s.name)}')"
                            title="عرض حركات دفتر الأستاذ">
                        ${qty}
                    </button>
                </td>
            `;
        }).join('');

        return `
            <tr class="hover:bg-gray-50 border-b border-gray-100">
                <td class="px-4 py-2 font-semibold text-slate-800 text-xs">
                    ${r.label}
                    <span class="block text-[10px] text-gray-400 font-mono">${r.barcode || '-'}</span>
                </td>
                ${storeCells}
                <td class="px-4 py-2 text-center font-bold font-mono text-sm bg-slate-50 text-slate-900 border-l border-gray-200">
                    ${r.totalQty}
                </td>
            </tr>
        `;
    }).join('');

    let totalCells = stores.map(s => `
        <td class="px-4 py-2 text-center font-bold font-mono text-sm text-slate-800 bg-slate-100">
            ${storeTotals[s.id] || 0}
        </td>
    `).join('');

    container.innerHTML = `
        <table class="w-full data-table text-xs border border-gray-200 rounded-lg overflow-hidden shadow-sm">
            <thead>
                <tr class="border-b border-gray-200">
                    <th class="px-4 py-2 text-left text-xs font-bold uppercase tracking-wider bg-slate-100 text-slate-700">Variant / خيار</th>
                    ${storeHeaders}
                    <th class="px-4 py-2 text-center text-xs font-bold uppercase tracking-wider bg-slate-200 text-slate-800 border-l border-gray-300">Total / الإجمالي</th>
                </tr>
            </thead>
            <tbody>
                ${tableRows}
            </tbody>
            <tfoot>
                <tr class="border-t-2 border-gray-300 font-bold bg-slate-100">
                    <td class="px-4 py-2 text-left uppercase text-xs font-bold text-slate-700">Store Totals</td>
                    ${totalCells}
                    <td class="px-4 py-2 text-center font-black font-mono text-base text-brand-purple bg-purple-50 border-l border-gray-300">
                        ${grandTotal}
                    </td>
                </tr>
            </tfoot>
        </table>
    `;
}

async function openDrilldown(productId, storeId, variantId, variantLabel, storeName) {
    const drilldown = document.getElementById("matrix-drilldown-panel");
    const titleEl = document.getElementById("drilldown-title");
    const subtitleEl = document.getElementById("drilldown-subtitle");
    const tbody = document.getElementById("drilldown-table-body");

    if (titleEl) titleEl.textContent = `📋 Ledger Movements: ${variantLabel} @ ${storeName}`;
    if (subtitleEl) subtitleEl.textContent = "جاري تحميل سجل الحركات...";
    if (tbody) tbody.innerHTML = `<tr><td colspan="5" class="text-center py-4 text-gray-500"><i class="fas fa-spinner fa-spin mr-1"></i> Loading...</td></tr>`;
    if (drilldown) drilldown.style.display = "block";

    try {
        const token = localStorage.getItem('token');
        const varParam = variantId ? `&variantId=${encodeURIComponent(variantId)}` : '';
        const res = await fetch(`${API_URL}/inventory/variant-movements?storeId=${encodeURIComponent(storeId)}&productId=${encodeURIComponent(productId)}${varParam}&limit=15`, {
            headers: { 'x-auth-token': token }
        });

        if (!res.ok) {
            tbody.innerHTML = `<tr><td colspan="5" class="text-center py-3 text-red-500">فشل في تحميل الحركات</td></tr>`;
            return;
        }

        const data = await res.json();
        if (subtitleEl) {
            subtitleEl.textContent = `الرصيد الفعلي الحالي: ${data.currentStock} قطعة (آخر ${data.movements?.length || 0} حركات)`;
        }

        const movements = Array.isArray(data.movements) ? data.movements : [];
        if (movements.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" class="text-center py-4 text-gray-400">لا توجد حركات مسجلة لهذا العنصر في هذا الفرع</td></tr>`;
            return;
        }

        tbody.innerHTML = movements.map(m => {
            const sign = m.quantityDelta > 0 ? `+${m.quantityDelta}` : `${m.quantityDelta}`;
            const color = m.quantityDelta > 0 ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold';
            const dateStr = new Date(m.createdAt).toLocaleString(appLocale(), { dateStyle: 'short', timeStyle: 'short' });

            return `
                <tr>
                    <td><span class="px-2 py-0.5 rounded font-mono text-[10px] bg-gray-100 font-bold">${m.type}</span></td>
                    <td class="${color}">${sign}</td>
                    <td class="font-mono text-gray-600">${m.quantityBefore} → ${m.quantityAfter}</td>
                    <td class="text-gray-500">${dateStr}</td>
                    <td class="text-gray-600">${m.notes || m.referenceId || '-'}</td>
                </tr>
            `;
        }).join('');
    } catch (err) {
        console.error("Drilldown error:", err);
        tbody.innerHTML = `<tr><td colspan="5" class="text-center py-3 text-red-500">خطأ في الاتصال</td></tr>`;
    }
}

function closeDrilldownPanel() {
    const drilldown = document.getElementById("matrix-drilldown-panel");
    if (drilldown) drilldown.style.display = "none";
}

function closeProductMatrixModal() {
    const modal = document.getElementById("productInventoryMatrixModal");
    if (modal) modal.style.display = "none";
    closeDrilldownPanel();
}

