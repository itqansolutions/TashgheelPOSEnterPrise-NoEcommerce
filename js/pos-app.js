
// POS JS with salesman support and fixed receipt printing (final version)
console.log("POS Script Starting...");
let allProducts = [];
let filteredProducts = [];
let cart = [];
let heldTransactions = JSON.parse(localStorage.getItem('heldTransactions')) || [];
let currentShift = null;
let isReadOnly = false;
let heldOrdersInterval = null;
let transactionStartTime = null;
window.cart = cart; // Debug access
// Ensure API_URL is available
// Ensure API_URL is available
if (typeof API_URL === 'undefined') {
  window.API_URL = '/api';
}

// Helper to print content via iframe (no new tab)
window.printContent = function (html) {
  const iframeId = 'print-iframe';
  let iframe = document.getElementById(iframeId);

  if (!iframe) {
    iframe = document.createElement('iframe');
    iframe.id = iframeId;
    iframe.style.position = 'absolute';
    iframe.style.top = '-9999px';
    iframe.style.left = '-9999px';
    iframe.style.width = '0px';
    iframe.style.height = '0px';
    iframe.style.border = 'none';
    document.body.appendChild(iframe);
  }

  const doc = iframe.contentWindow.document;
  doc.open();
  doc.write(html);
  doc.close();

  // Wait for content to load then print
  iframe.contentWindow.focus();
  setTimeout(() => {
    iframe.contentWindow.print();
  }, 500);
}

// ===================== INIT =====================
// SHIFT MANAGEMENT

async function checkOpenShift() {
  try {
    const token = localStorage.getItem('token');
    const shiftRes = await fetch(`${API_URL}/shifts/current`, {
      headers: { 'x-auth-token': token }
    });

    const shift = await shiftRes.json();

    // Load available stores for this user
    const user = JSON.parse(localStorage.getItem('currentUser'));
    const storesRes = await fetch(`${API_URL}/stores`, {
        headers: { 'x-auth-token': token }
    });
    const allStores = await storesRes.json();
    
    // Filter stores based on user permissions
    let allowedStores = [];
    if (Array.isArray(allStores)) {
        if (user.role === 'admin') {
            allowedStores = allStores;
        } else {
            allowedStores = allStores.filter(s => (user.allowedStores || []).includes(s.id));
        }
    }

    window.posAllowedStores = allowedStores;

    const storeSelect = document.getElementById('storeSelect');
    const posWarehouseSelector = document.getElementById('pos-warehouse-selector');
    
    if (storeSelect) {
        storeSelect.innerHTML = '';
        allowedStores.forEach(s => {
            const opt = document.createElement('option');
            opt.value = s.id;
            opt.textContent = s.isReconciling ? `🔒 ${s.name} (قيد الجرد)` : s.name;
            storeSelect.appendChild(opt);
        });
    }

    if (posWarehouseSelector) {
        posWarehouseSelector.innerHTML = '';
        allowedStores.forEach(s => {
            const opt = document.createElement('option');
            opt.value = s.id;
            opt.textContent = s.isReconciling ? `🔒 ${s.name} (قيد الجرد)` : s.name;
            posWarehouseSelector.appendChild(opt);
        });
        
        // Restore active store from StoreContext or localStorage
        const activeStore = (window.StoreContext ? window.StoreContext.getActiveStoreId() : null) || localStorage.getItem('pos_selected_store');
        if (activeStore && allowedStores.some(s => String(s.id) === String(activeStore))) {
            posWarehouseSelector.value = activeStore;
        } else if (allowedStores.length > 0) {
            posWarehouseSelector.value = allowedStores[0].id;
        }

        if (window.StoreContext) {
            window.StoreContext.setActiveStoreId(posWarehouseSelector.value, 'posInit');
            window.StoreContext.renderStatusBadge(document.getElementById('store-status-badge'));
        }

        posWarehouseSelector.addEventListener('change', () => {
            const selectedVal = posWarehouseSelector.value;
            if (window.StoreContext) {
                window.StoreContext.setActiveStoreId(selectedVal, 'posSelector');
                window.StoreContext.renderStatusBadge(document.getElementById('store-status-badge'));
            } else {
                localStorage.setItem('pos_selected_store', selectedVal);
            }
            checkReconciliationLock(selectedVal);
            loadProducts();
        });
        
        window.addEventListener('storeContextChanged', (e) => {
            if (e.detail.storeId && posWarehouseSelector.value !== e.detail.storeId) {
                posWarehouseSelector.value = e.detail.storeId;
                checkReconciliationLock(e.detail.storeId);
                if (window.StoreContext) {
                    window.StoreContext.renderStatusBadge(document.getElementById('store-status-badge'));
                }
                loadProducts();
            }
        });

        checkReconciliationLock(posWarehouseSelector.value);
    }

    // Get current user safely from storage, fallback to DOM if needed, but storage is source of truth
    let currentUser = 'User';
    try {
      const userObj = JSON.parse(localStorage.getItem('currentUser'));
      if (userObj && userObj.username) currentUser = userObj.username;
    } catch (e) {
      console.error("Error parsing user", e);
    }

    console.log(`Shift Check: Shift Cashier = '${shift?.cashier}', Current User = '${currentUser}'`);

    if (!shift) {
      // No open shift, show modal
      const modal = document.getElementById('openShiftModal');
      if (modal) modal.style.display = 'flex';
      else console.warn('openShiftModal not found');
      disablePOS();
    } else {
      localStorage.setItem('pos_selected_store', shift.storeId);
      // Shift exists. Check ownership.
      if (shift.cashier === currentUser) {
        // Same user.
        // Check if we already resumed this session
        if (sessionStorage.getItem('shiftResumed') === 'true') {
          console.log("Shift already resumed this session.");
          enablePOS();
          return;
        }

        // Offer to Resume.
        const resumeShiftTimeEl = document.getElementById('resumeShiftTime');
        const resumeShiftModalEl = document.getElementById('resumeShiftModal');
        if (resumeShiftTimeEl) {
          resumeShiftTimeEl.textContent = new Date(shift.startTime).toLocaleString(appLocale());
        }
        if (resumeShiftModalEl) {
          resumeShiftModalEl.style.display = 'flex';
        }
        disablePOS();
      } else {
        // Different user. Read Only Mode.
        console.log("Read Only Mode Activated");
        isReadOnly = true;
        enableReadOnlyMode(shift.cashier);
      }
    }
  } catch (error) {
    console.error('Error checking shift:', error);
    alert('Failed to check shift status: ' + error.message);
  }
}

function enableReadOnlyMode(ownerName) {
  const banner = document.getElementById('readOnlyBanner');
  const userSpan = document.getElementById('readOnlyUser');
  if (banner && userSpan) {
    userSpan.textContent = ownerName;
    banner.style.display = 'block';
  }

  // Enable search and navigation, but disable actions
  enablePOS(); // First enable everything
  isReadOnly = true;

  // Disable transaction buttons
  const buttonsToDisable = ['cashBtn', 'cardBtn', 'mobileBtn', 'creditBtn', 'holdBtn', 'clearCartBtn', 'closeShiftBtn', 'scanBtn'];
  buttonsToDisable.forEach(id => {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = true;
    // Also disable parent button if it's the span inside
    if (id === 'closeShiftBtn') {
      const closeBtn = btn.closest('button');
      if (closeBtn) closeBtn.disabled = true;
    }
  });

  // Disable adding to cart?
  // Maybe allow adding to see total but prevent checkout.
  // The requirement says "deny making any transaction". 
  // I will allow adding to cart to calculator totals, but checkout is blocked by disabled buttons + check in processSale.
}

function checkReconciliationLock(storeId) {
  const targetStoreId = storeId || document.getElementById('pos-warehouse-selector')?.value || localStorage.getItem('pos_selected_store');
  const store = (window.posAllowedStores || []).find(s => String(s.id) === String(targetStoreId));
  const banner = document.getElementById('posReconciliationBanner');
  const isLocked = Boolean(store && store.isReconciling === true);

  if (banner) {
    banner.style.display = isLocked ? 'flex' : 'none';
    const bannerText = document.getElementById('posReconciliationBannerText');
    if (bannerText && store) {
      const lang = localStorage.getItem('pos_language') || 'en';
      bannerText.textContent = lang === 'ar'
        ? `🔒 هذا الفرع (${store.name}) مغلق حالياً لإجراء الجرد الافتتاحي. تم إيقاف المبيعات لحين اعتماد الجرد.`
        : `🔒 This branch (${store.name}) is locked for Opening Reconciliation. Transactions are paused until approved.`;
    }
  }

  // Disable / Enable checkout buttons
  const buttonsToDisable = ['cashBtn', 'cardBtn', 'mobileBtn', 'creditBtn', 'holdBtn'];
  buttonsToDisable.forEach(id => {
    const btn = document.getElementById(id);
    if (btn) {
      if (isLocked) {
        btn.disabled = true;
        btn.title = "الفرع مغلق حالياً لإجراء الجرد الافتتاحي";
      } else if (!isReadOnly) {
        btn.disabled = false;
        btn.title = "";
      }
    }
  });

  return isLocked;
}
window.checkReconciliationLock = checkReconciliationLock;

async function quickUnlockReconciliationStore() {
  const targetStoreId = document.getElementById('pos-warehouse-selector')?.value || localStorage.getItem('pos_selected_store');
  const store = (window.posAllowedStores || []).find(s => String(s.id) === String(targetStoreId));
  const storeName = store ? store.name : "هذا الفرع";

  const lang = localStorage.getItem('pos_language') || 'en';
  const confirmMsg = lang === 'ar'
    ? `⚠️ هل أنت متأكد من رغبتك في إلغاء جلسة الجرد وفك قفل (${storeName}) فوراً؟\nسيتم السماح بحركات البيع دون أي تعديل في المخزون.`
    : `⚠️ Are you sure you want to cancel the reconciliation session and unlock (${storeName}) immediately?\nTransactions will be allowed without stock modification.`;

  if (!confirm(confirmMsg)) return;

  const token = localStorage.getItem('token');
  try {
    const res = await fetch(`${API_URL}/reconciliation/sessions?storeId=${encodeURIComponent(targetStoreId)}`, {
      headers: { 'x-auth-token': token }
    });
    if (!res.ok) throw new Error("Failed to fetch sessions");
    const sessions = await res.json();
    const active = Array.isArray(sessions) ? sessions.find(s => 
      s.status === 'IN_PROGRESS' || s.status === 'READY_FOR_REVIEW' || s.status === 'DRAFT' || s.status === 'SUBMITTED'
    ) : null;

    if (!active) {
      alert(lang === 'ar' ? 'لم يتم العثور على جلسة جرد نشطة لهذا المخزن.' : 'No active reconciliation session found for this store.');
      location.reload();
      return;
    }

    const cancelRes = await fetch(`${API_URL}/reconciliation/sessions/${active.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ reason: "Unshelved / Cancelled directly from POS" })
    });

    if (cancelRes.ok) {
      alert(lang === 'ar' ? `✅ تم إلغاء جلسة الجرد وفك قفل (${storeName}) بنجاح!` : `✅ Reconciliation session cancelled and (${storeName}) unlocked successfully!`);
      if (store) store.isReconciling = false;
      const banner = document.getElementById('posReconciliationBanner');
      if (banner) banner.style.display = 'none';
      checkReconciliationLock(targetStoreId);
      await loadProducts();
    } else {
      const err = await cancelRes.json();
      alert((lang === 'ar' ? 'فشل فك القفل: ' : 'Failed to unlock: ') + (err.msg || 'Error'));
    }
  } catch (err) {
    console.error("quickUnlockReconciliationStore error:", err);
    alert(lang === 'ar' ? 'حدث خطأ أثناء فك قفل الفرع' : 'An error occurred while unlocking the branch');
  }
}
window.quickUnlockReconciliationStore = quickUnlockReconciliationStore;

function resumeShift() {
  document.getElementById('resumeShiftModal').style.display = 'none';
  sessionStorage.setItem('shiftResumed', 'true');
  enablePOS();
}

function closeShiftFromResume() {
  document.getElementById('resumeShiftModal').style.display = 'none';
  closeShift(); // Opens the close modal logic
}

function disablePOS() {
  document.querySelectorAll('.btn').forEach(btn => {
    if (btn && !btn.closest('#openShiftModal') && !btn.closest('#resumeShiftModal') && !btn.closest('.sidebar-footer')) {
      btn.disabled = true;
    }
  });
  const search = document.getElementById('productSearch');
  if (search) search.disabled = true;
}

function enablePOS() {
  document.querySelectorAll('.btn').forEach(btn => { if (btn) btn.disabled = false; });
  const search = document.getElementById('productSearch');
  if (search) search.disabled = false;
  if (typeof updateCartSummary === 'function') updateCartSummary();
}

function enterWithoutShift() {
  document.getElementById('openShiftModal').style.display = 'none';
  const noShiftMsg = getTranslation('enter_no_shift') || 'No Active Shift';
  enableReadOnlyMode(noShiftMsg);
}

async function submitOpenShift() {
  const startCash = parseFloat(document.getElementById('startCashInput').value);
  const storeId = document.getElementById('storeSelect').value;
  
  if (isNaN(startCash)) return alert('Please enter valid start cash');
  if (!storeId) return alert('Please select a store');

  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/shifts/open`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-auth-token': token
      },
      body: JSON.stringify({ startCash, storeId })
    });

    if (response.ok) {
      document.getElementById('openShiftModal').style.display = 'none';
      sessionStorage.setItem('shiftResumed', 'true');
      enablePOS();
      alert('Shift opened successfully!');
    } else {
      const data = await response.json();
      alert('Failed to open shift: ' + (data.msg || 'Unknown error'));
    }
  } catch (error) {
    console.error('Error opening shift:', error);
    alert('Server error');
  }
}

window.closeShift = async function () {
  try {
    const token = localStorage.getItem('token');
    if (!token) { console.error("No token"); return; }

    // Check if API_URL is defined
    if (typeof API_URL === 'undefined') {
      alert('System Error: API_URL not defined. Reload page.');
      return;
    }

    if (heldTransactions.length > 0) {
      alert("Cannot close shift: You have held orders active. Please process or discard them first.");
      return;
    }

    const response = await fetch(`${API_URL}/shifts/summary`, {
      headers: { 'x-auth-token': token }
    });

    if (response.ok) {
      const data = await response.json();
      window.lastShiftSummary = data; // Store for printing


      const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val.toFixed(2);
      };

      setVal('summaryStartCash', data.startCash);
      setVal('summaryCashSales', data.cashSales);
      setVal('summaryCardSales', data.cardSales);
      setVal('summaryMobileSales', data.mobileSales);
      setVal('summaryReturns', data.totalRefunds);
      setVal('summaryExpenses', data.expensesTotal);
      setVal('summaryExpectedCash', data.expectedCash);

      const modal = document.getElementById('closeShiftModal');
      if (modal) modal.style.display = 'flex';
    } else {
      alert('Failed to load shift summary');
    }
  } catch (err) {
    console.error(err);
    alert('Error loading summary');
  }
};

window.submitCloseShift = async function () {
  const actualCash = parseFloat(document.getElementById('actualCashInput')?.value || 0);
  const actualCard = parseFloat(document.getElementById('actualCardInput')?.value || 0);
  const actualMobile = parseFloat(document.getElementById('actualMobileInput')?.value || 0);

  if (isNaN(actualCash)) return alert('Please enter actual cash amount');

  if (!confirm('Are you sure you want to close the shift?')) return;

  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/shifts/close`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-auth-token': token
      },
      body: JSON.stringify({ actualCash, actualCard, actualMobile })
    });

    if (response.ok) {
      // Generate and Print Report
      if (window.lastShiftSummary) {
        const summary = window.lastShiftSummary;
        const shopName = localStorage.getItem('shopName') || 'My Shop';
        const cashier = JSON.parse(localStorage.getItem('currentUser'))?.username || 'User';
        const now = new Date();

        // Prepare data for report
        const reportData = {
          shopName,
          startTime: new Date().toLocaleDateString(appLocale()) + " (Start)", // ideally we should get this from summary properties if available, or just print current "End"
          endTime: new Date().toLocaleString(appLocale()),
          cashier,
          startCash: summary.startCash,

          sysCash: summary.cashSales,
          sysCard: summary.cardSales,
          sysMobile: summary.mobileSales,

          actCash: actualCash,
          actCard: actualCard,
          actMobile: actualMobile,

          returns: summary.totalRefunds || 0,
          expenses: summary.expensesTotal || 0,

          expectedCash: summary.expectedCash,
          diffCash: actualCash - summary.expectedCash,

          // Optional: we can calc diff for card/mobile too if we want "expected card" = sysCard
          diffCard: actualCard - summary.cardSales,
          diffMobile: actualMobile - summary.mobileSales
        };

        const html = generateShiftReportHTML(reportData);
        window.printContent(html);

        // Wait for print to likely execute before reloading
        setTimeout(() => {
          alert('Shift closed successfully!');
          sessionStorage.removeItem('shiftResumed');
          location.reload();
        }, 1500);
      } else {
        // Fallback if summary missing
        alert('Shift closed successfully!');
        sessionStorage.removeItem('shiftResumed');
        location.reload();
      }

    } else {
      alert('Failed to close shift');
      location.reload(); // still reload to be safe? No, let user retry or see error.
    }
  } catch (error) {
    console.error('Error closing shift:', error);
    alert("Error closing shift");
  }
};

function generateShiftReportHTML(data) {
  const lang = localStorage.getItem('pos_language') || 'en';
  const t = (en, ar) => (lang === 'ar' ? ar : en);

  const style = `
    body { font-family: 'Courier New', monospace; font-size: 12px; width: 72mm; margin: 0; padding: 5px; direction: ${lang === 'ar' ? 'rtl' : 'ltr'}; }
    .header { text-align: center; margin-bottom: 10px; }
    .row { display: flex; justify-content: space-between; margin-bottom: 3px; }
    .line { border-top: 1px dashed #000; margin: 5px 0; }
    .bold { font-weight: bold; }
  `;

  return `
    <html>
      <head><style>${style}</style></head>
      <body>
        <div class="header">
          <h2 style="margin:0">${data.shopName}</h2>
          <h3 style="margin:5px 0">${t("SHIFT CLOSE REPORT", "تقرير إغلاق وردية")}</h3>
          <p style="margin:0">${data.endTime}</p>
          <p style="margin:0">${t("Cashier:", "الكاشير:")} ${data.cashier}</p>
        </div>
        
        <div class="line"></div>
        
        <table style="width:100%; border-collapse: collapse;">
          <tr>
            <td style="text-align:${lang === 'ar' ? 'right' : 'left'}">${t("Start Cash", "بداية الدرج")}</td>
            <td style="text-align:${lang === 'ar' ? 'left' : 'right'}">${data.startCash.toFixed(2)}</td>
          </tr>
        </table>
        
        <div class="line"></div>
        <div style="text-align:center;font-weight:bold;margin-bottom:5px;">${t("SYSTEM TOTALS", "إجماليات النظام")}</div>
        
        <table style="width:100%; border-collapse: collapse;">
          <tr><td style="text-align:${lang === 'ar' ? 'right' : 'left'}">${t("Cash Sales", "مبيعات الكاش")}</td><td style="text-align:${lang === 'ar' ? 'left' : 'right'}">${data.sysCash.toFixed(2)}</td></tr>
          <tr><td style="text-align:${lang === 'ar' ? 'right' : 'left'}">${t("Card Sales", "مبيعات البطاقة")}</td><td style="text-align:${lang === 'ar' ? 'left' : 'right'}">${data.sysCard.toFixed(2)}</td></tr>
          <tr><td style="text-align:${lang === 'ar' ? 'right' : 'left'}">${t("Mobile Sales", "مبيعات المحافظ")}</td><td style="text-align:${lang === 'ar' ? 'left' : 'right'}">${data.sysMobile.toFixed(2)}</td></tr>
          <tr><td style="text-align:${lang === 'ar' ? 'right' : 'left'}">${t("Returns", "المرتجعات")}</td><td style="text-align:${lang === 'ar' ? 'left' : 'right'}">(${data.returns.toFixed(2)})</td></tr>
          <tr><td style="text-align:${lang === 'ar' ? 'right' : 'left'}">${t("Expenses", "المصاريف")}</td><td style="text-align:${lang === 'ar' ? 'left' : 'right'}">(${data.expenses.toFixed(2)})</td></tr>
        </table>
        
        <div class="line"></div>
         <div style="text-align:center;font-weight:bold;margin-bottom:5px;">${t("ACTUAL TOTALS", "الإجماليات الفعلية")}</div>
         
         <table style="width:100%; border-collapse: collapse; font-weight: bold;">
          <tr><td style="text-align:${lang === 'ar' ? 'right' : 'left'}">${t("Act. Cash", "الكاش الفعلي")}</td><td style="text-align:${lang === 'ar' ? 'left' : 'right'}">${data.actCash.toFixed(2)}</td></tr>
          <tr><td style="text-align:${lang === 'ar' ? 'right' : 'left'}">${t("Act. Card", "البطاقة الفعلية")}</td><td style="text-align:${lang === 'ar' ? 'left' : 'right'}">${data.actCard.toFixed(2)}</td></tr>
          <tr><td style="text-align:${lang === 'ar' ? 'right' : 'left'}">${t("Act. Mobile", "المحافظ الفعلية")}</td><td style="text-align:${lang === 'ar' ? 'left' : 'right'}">${data.actMobile.toFixed(2)}</td></tr>
        </table>

        <div class="line"></div>
        <div style="text-align:center;font-weight:bold;margin-bottom:5px;">${t("DIFFERENCES", "الفروقات")}</div>
        
        <table style="width:100%; border-collapse: collapse;">
          <tr>
            <td style="text-align:${lang === 'ar' ? 'right' : 'left'}">${t("Cash Diff", "فرق الكاش")}</td>
            <td style="text-align:${lang === 'ar' ? 'left' : 'right'}; ${data.diffCash < 0 ? 'color:red' : 'color:black'}">${data.diffCash.toFixed(2)}</td>
          </tr>
           <tr>
            <td style="text-align:${lang === 'ar' ? 'right' : 'left'}">${t("Card Diff", "فرق البطاقة")}</td>
            <td style="text-align:${lang === 'ar' ? 'left' : 'right'}; ${data.diffCard < 0 ? 'color:red' : 'color:black'}">${data.diffCard.toFixed(2)}</td>
          </tr>
           <tr>
            <td style="text-align:${lang === 'ar' ? 'right' : 'left'}">${t("Mobile Diff", "فرق المحافظ")}</td>
            <td style="text-align:${lang === 'ar' ? 'left' : 'right'}; ${data.diffMobile < 0 ? 'color:red' : 'color:black'}">${data.diffMobile.toFixed(2)}</td>
          </tr>
         </table>

        <div class="line"></div>
        <p style="text-align:center;">${t("Signature", "التوقيع")}: ________________</p>
      </body>
    </html>
  `;
}

async function checkTrialStatus() {
  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/tenant/trial-status`, {
      headers: { 'x-auth-token': token }
    });
    if (response.ok) {
      const data = await response.json();
      if (data.isExpired) {
        const lang = localStorage.getItem('pos_language') || 'en';
        const t = (en, ar) => (lang === 'ar' ? ar : en);
        
        document.body.innerHTML = `
          <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100vh; background: linear-gradient(135deg, #f0f4f8, #d9e2ec); font-family: 'Inter', sans-serif;">
            <div style="background: rgba(255, 255, 255, 0.8); backdrop-filter: blur(12px); border: 1px solid rgba(255, 255, 255, 0.5); padding: 50px; border-radius: 24px; box-shadow: 0 20px 40px rgba(0,0,0,0.08); max-width: 500px; text-align: center;">
              <div style="width: 80px; height: 80px; background: #fee2e2; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 24px;">
                <i class="fas fa-exclamation-triangle" style="font-size: 32px; color: #ef4444;"></i>
              </div>
              <h1 style="color: #1e3a8a; font-size: 28px; font-weight: 800; margin-bottom: 16px;">${t("Trial Expired", "انتهت الفترة التجريبية")}</h1>
              <p style="color: #4b5563; font-size: 16px; line-height: 1.6; margin-bottom: 32px;">${t("Your trial period has ended. Please contact support to activate the full version.", "لقد انتهت الفترة التجريبية الخاصة بك. يرجى التواصل مع الدعم الفني لتفعيل النسخة الكاملة.")}</p>
              
              <div style="background: rgba(30, 58, 138, 0.03); border-radius: 16px; padding: 20px; margin-bottom: 32px; border: 1px solid rgba(30, 58, 138, 0.1);">
                <p style="color: #1e3a8a; font-weight: 600; margin-bottom: 8px; display: flex; align-items: center; justify-content: center; gap: 8px;">
                  <i class="fas fa-phone-alt"></i> +201126522373
                </p>
                <p style="color: #1e3a8a; font-weight: 600; margin: 0; display: flex; align-items: center; justify-content: center; gap: 8px;">
                  <i class="fas fa-envelope"></i> info@itqansolutions.org
                </p>
              </div>

              <button onclick="window.location.href='index.html'" style="background: linear-gradient(135deg, #1e3a8a, #2563eb); color: white; border: none; padding: 16px 32px; border-radius: 12px; font-weight: 700; font-size: 16px; cursor: pointer; transition: all 0.3s ease; width: 100%; box-shadow: 0 4px 12px rgba(37, 99, 235, 0.3);">
                ${t("Back to Login", "العودة لتسجيل الدخول")}
              </button>
            </div>
          </div>
        `;
      } else if (data.daysRemaining <= 3) {
        // Show warning banner
        const banner = document.createElement('div');
        const lang = localStorage.getItem('pos_language') || 'en';
        const t = (en, ar) => (lang === 'ar' ? ar : en);
        
        banner.style.cssText = `
          background: ${data.daysRemaining <= 1 ? 'linear-gradient(135deg, #ef4444, #dc2626)' : 'linear-gradient(135deg, #f59e0b, #d97706)'};
          color: white;
          text-align: center;
          padding: 12px 20px;
          font-weight: bold;
          position: sticky;
          top: 0;
          z-index: 9999;
          box-shadow: 0 4px 15px rgba(0,0,0,0.1);
          font-size: 0.85rem;
          backdrop-filter: blur(10px);
        `;
        banner.innerHTML = `
          <div style="display:flex; justify-content:center; align-items:center; gap: 10px;">
            <span>⚠️ ${t('Trial Version:', 'نسخة تجريبية:')} ${data.daysRemaining} ${t('days remaining.', 'أيام متبقية.')}</span>
            <a href="tel:+201126522373" style="background:rgba(255,255,255,0.2); padding: 4px 12px; border-radius: 20px; color:white; text-decoration:none; font-size: 0.75rem; transition: all 0.2s; border: 1px solid rgba(255,255,255,0.4);">
              ${t('Contact to Activate', 'تواصل للتفعيل')}
            </a>
          </div>
        `;
        document.body.prepend(banner);
      }
    }
  } catch (error) {
    console.error('Failed to check trial status:', error);
  }
}

function clearProductSearch() {
  const el = document.getElementById("productSearch");
  const clearBtn = document.getElementById("clearSearchBtn");
  if (el) {
    el.value = "";
    if (clearBtn) clearBtn.classList.add("hidden");
    handleSearch();
    el.focus();
  }
}
window.clearProductSearch = clearProductSearch;

// يربط السيرش مرة واحدة فقط مع حماية كاملة ضد الملء التلقائي (Autofill Defense)
function bindSearchOnce() {
  const el = document.getElementById("productSearch");
  const clearBtn = document.getElementById("clearSearchBtn");
  if (el && !el.dataset.bound) {
    // إزالة أي ملء تلقائي لاسم المستخدم (مثل admin) يضعه المتصفح بالخطأ
    const cleanIfAutofilled = () => {
      const val = (el.value || "").trim().toLowerCase();
      if (val === 'admin' || val === 'administrator' || val === 'user') {
        el.value = '';
        if (clearBtn) clearBtn.classList.add('hidden');
        handleSearch();
      }
    };
    cleanIfAutofilled();
    setTimeout(cleanIfAutofilled, 150);
    setTimeout(cleanIfAutofilled, 600);

    const onSearchChange = () => {
      if (clearBtn) {
        if (el.value.trim().length > 0) {
          clearBtn.classList.remove("hidden");
        } else {
          clearBtn.classList.add("hidden");
        }
      }
      handleSearch();
    };

    el.addEventListener("input", onSearchChange);
    el.addEventListener("search", onSearchChange); // handles native clear icon in type="search"
    el.addEventListener("focus", cleanIfAutofilled);

    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const code = el.value.trim();
        if (code) {
          const handled = searchProductByBarcode(code);
          if (handled) {
            el.value = "";
            if (clearBtn) clearBtn.classList.add("hidden");
            handleSearch();
          }
        }
      } else if (e.key === "Escape") {
        clearProductSearch();
      }
    });
    el.dataset.bound = "1";

    if (!window._posCtrlKBound) {
      window.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
          e.preventDefault();
          const searchInput = document.getElementById("productSearch");
          if (searchInput) {
            searchInput.removeAttribute("readonly");
            searchInput.focus();
            searchInput.select();
          }
        }
      });
      window._posCtrlKBound = true;
    }
  }
}

// يتأكد ان السيرش شغال أي وقت ومش متغطي
function ensureSearchClickable() {
  const el = document.getElementById("productSearch");
  if (el) {
    el.style.pointerEvents = "auto";
    el.style.position = "relative";
    el.style.zIndex = "1000";
    // يقفل أي مودال ممكن لسه مفتوح بالغلط
    ["discountModal", "auditModal"].forEach(id => {
      const m = document.getElementById(id);
      if (m && getComputedStyle(m).display !== "none") {
        m.style.display = "none";
      }
    });
    // ضمان الفوكس أول ما يفتح في كل البيئات
    el.addEventListener("mousedown", () => el.focus(), { once: true });
  }
}

// أيقونات وتصميم عصري للأصناف بدون صور بدلاً من المربعات الرمادية الباهتة
function getProductFallbackVisual(product) {
  const cat = (product.category || '').toLowerCase();
  const name = (product.name || '').toLowerCase();

  let icon = 'fa-box-open';
  let gradient = 'from-slate-50 to-indigo-50/50 text-indigo-600';

  if (cat.includes('drink') || cat.includes('beverage') || cat.includes('مشروب') || name.includes('pepsi') || name.includes('cola') || name.includes('juice') || name.includes('ماء') || name.includes('عصير')) {
    icon = 'fa-mug-hot';
    gradient = 'from-blue-50 to-indigo-100/60 text-blue-600';
  } else if (cat.includes('food') || cat.includes('اطعمة') || cat.includes('طعام') || cat.includes('وجب') || name.includes('burger') || name.includes('pizza') || name.includes('ساندوتش')) {
    icon = 'fa-utensils';
    gradient = 'from-amber-50 to-orange-100/60 text-amber-600';
  } else if (cat.includes('cloth') || cat.includes('ملابس') || cat.includes('fashion') || cat.includes('ازياء')) {
    icon = 'fa-tshirt';
    gradient = 'from-purple-50 to-pink-100/60 text-purple-600';
  } else if (cat.includes('elect') || cat.includes('إلكترون') || cat.includes('جهاز') || cat.includes('mobile') || cat.includes('phone')) {
    icon = 'fa-mobile-alt';
    gradient = 'from-emerald-50 to-teal-100/60 text-emerald-600';
  }

  return `
    <div class="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br ${gradient} p-2 select-none">
      <div class="w-11 h-11 rounded-2xl bg-white/90 shadow-sm flex items-center justify-center border border-white/60">
        <i class="fas ${icon} text-lg"></i>
      </div>
    </div>
  `;
}

// ===================== LOAD PRODUCTS =====================
async function loadProducts() {
  try {
    const token = localStorage.getItem('token');
    const selectedStoreId = document.getElementById('pos-warehouse-selector')?.value || localStorage.getItem('pos_selected_store');
    const storeParam = selectedStoreId ? `?storeId=${encodeURIComponent(selectedStoreId)}` : '';
    const response = await fetch(`${API_URL}/products${storeParam}`, {
      headers: { 'x-auth-token': token }
    });
    if (!response.ok) throw new Error('Failed to fetch products');

    const products = await response.json();
    allProducts = products.filter(p => p.active !== false); // Filter only active products
    filteredProducts = allProducts;
    renderProducts();
    bindSearchOnce();
    ensureSearchClickable();

    if (products.length === 0) {
      console.warn('No products found in database');
    }
  } catch (error) {
    console.error('Error loading products:', error);
    alert('Failed to load products. Ensure server is running at ' + API_URL);
    // Fallback to empty or show error
    allProducts = [];
    filteredProducts = [];
    renderProducts();
  }
}

function renderProducts() {
  const grid = document.getElementById("productGrid");
  if (!grid) return;
  grid.innerHTML = "";
  
  const lang = localStorage.getItem('pos_language') || 'en';
  const t = (en, ar) => (lang === 'ar' ? ar : en);
  const currencySymbol = (lang === 'ar' ? 'ج.م' : 'EGP');

  if (filteredProducts.length === 0) {
    grid.innerHTML = `<div class="col-span-full py-12 text-center text-gray-400 font-medium"><i class="fas fa-search text-3xl mb-2 block opacity-40"></i>${t('No products found', 'لا توجد أصناف مطابقة للبحث')}</div>`;
    return;
  }

  const selectedStoreId = (window.StoreContext ? window.StoreContext.getActiveStoreId() : null) || document.getElementById('pos-warehouse-selector')?.value || localStorage.getItem('pos_selected_store');

  filteredProducts.forEach((product) => {
    const hasVariants = product.hasVariants && Array.isArray(product.variants) && product.variants.length > 0;
    const variantStocksList = Array.isArray(product.variantStocks) ? product.variantStocks : [];

    let currentStock = 0;
    if (hasVariants) {
      if (selectedStoreId) {
        currentStock = variantStocksList
          .filter(vs => vs.storeId && String(vs.storeId) === String(selectedStoreId))
          .reduce((sum, vs) => sum + (Number(vs.quantity) || 0), 0);
      } else {
        currentStock = variantStocksList.reduce((sum, vs) => sum + (Number(vs.quantity) || 0), 0);
      }
    } else {
      let vs = null;
      if (selectedStoreId) {
        vs = variantStocksList.find(s => !s.variantId && s.storeId && String(s.storeId) === String(selectedStoreId));
      } else {
        vs = variantStocksList.find(s => !s.variantId);
      }
      // Authoritative SSOT: Strictly VariantStock quantity, ZERO silent fallback
      currentStock = vs ? (Number(vs.quantity) || 0) : 0;
    }

    let priceDisplay = `${product.price.toFixed(2)} ${currencySymbol}`;
    if (hasVariants) {
      const prices = product.variants.map(v => (v.price !== undefined && v.price !== null && !isNaN(parseFloat(v.price))) ? parseFloat(v.price) : product.price);
      const minP = Math.min(...prices);
      const maxP = Math.max(...prices);
      priceDisplay = minP === maxP ? `${minP.toFixed(2)} ${currencySymbol}` : `${minP.toFixed(2)} - ${maxP.toFixed(2)} ${currencySymbol}`;
    }

    const isOutOfStock = (product.trackStock !== false && currentStock <= 0);

    const div = document.createElement("div");
    div.className = "product-card";
    if (isOutOfStock) div.classList.add("out-of-stock");
    
    // Clicking anywhere on the card triggers add to cart or variant selector
    div.onclick = () => addToCart({ ...product, currentStock });
    
    let stockBadgeHtml = '';
    let stockClass = 'in-stock';
    if (product.trackStock === false) {
      stockBadgeHtml = `∞ ${t('In stock', 'متوفر')}`;
    } else if (currentStock <= 0) {
      stockBadgeHtml = `🔴 ${t('Out of stock', 'نفذ')}`;
      stockClass = 'out-stock';
    } else if (currentStock <= 10) {
      stockBadgeHtml = `🟡 ${currentStock} ${t('left', 'متبقي')}`;
      stockClass = 'low-stock';
    } else {
      stockBadgeHtml = `🟢 ${currentStock} ${t('in stock', 'متوفر')}`;
    }

    const fallbackVisual = getProductFallbackVisual(product);
    const imageHtml = (product.imageUrl && String(product.imageUrl).trim() !== '')
      ? `<img src="${product.imageUrl}" alt="" class="w-full h-full object-cover" onerror="this.classList.add('hidden'); if(this.nextElementSibling) this.nextElementSibling.classList.remove('hidden');"><div class="hidden w-full h-full">${fallbackVisual}</div>`
      : fallbackVisual;

    const variantPill = hasVariants 
      ? `<span class="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200/60 shadow-xs"><i class="fas fa-layer-group text-[8px]"></i> ${product.variants.length} ${t('options', 'خيارات')}</span>`
      : '';

    div.innerHTML = `
      <div class="image-wrapper">
        ${imageHtml}
        ${hasVariants ? `<div class="absolute top-1.5 right-1.5 z-10">${variantPill}</div>` : ''}
      </div>
      <div class="info">
        <div class="category-row">
          <span class="category">${product.category || (lang === 'ar' ? 'عام' : 'General')}</span>
        </div>
        <h4 class="title" title="${product.name}">${product.name}</h4>
        <div class="bottom-row">
          <div>
            <p class="price">${priceDisplay}</p>
            <span class="stock-badge ${stockClass}">${stockBadgeHtml}</span>
          </div>
          <button class="add-action-btn" title="${hasVariants ? t('Select Option', 'اختر خيار') : t('Add to Cart', 'إضافة للسلة')}">
            <i class="fas ${hasVariants ? 'fa-sliders-h' : 'fa-plus'}"></i>
          </button>
        </div>
      </div>
    `;
    grid.appendChild(div);
  });
}

function handleSearch() {
  const query = document.getElementById("productSearch")?.value?.trim().toLowerCase() || "";
  if (!query) {
    filteredProducts = allProducts;
  } else {
    filteredProducts = allProducts.filter(p => {
      const matchName = p.name && p.name.toLowerCase().includes(query);
      const matchCode = p.code && String(p.code).toLowerCase().includes(query);
      const matchBarcode = p.barcode && String(p.barcode).toLowerCase().includes(query);
      const matchVariants = p.hasVariants && Array.isArray(p.variants) && p.variants.some(v => 
        (v.barcode && String(v.barcode).toLowerCase().includes(query)) ||
        (v.sku && String(v.sku).toLowerCase().includes(query)) ||
        (v.attributes && Object.values(v.attributes).some(attr => String(attr).toLowerCase().includes(query)))
      );
      return matchName || matchCode || matchBarcode || matchVariants;
    });
  }
  renderProducts();
}

function searchProductByBarcode(barcode) {
  if (!barcode) return false;
  const cleanCode = String(barcode).trim();
  if (!cleanCode) return false;

  // 1. Tier 1: Exact Variant Barcode
  for (const product of allProducts) {
    if (product.hasVariants && Array.isArray(product.variants)) {
      const matchedVariant = product.variants.find(v => v.barcode && String(v.barcode).trim() === cleanCode);
      if (matchedVariant) {
        selectVariant(product.id, matchedVariant.id || matchedVariant.sku || matchedVariant.barcode);
        return true;
      }
    }
  }

  // 2. Tier 2: Exact Variant SKU
  for (const product of allProducts) {
    if (product.hasVariants && Array.isArray(product.variants)) {
      const matchedVariant = product.variants.find(v => v.sku && String(v.sku).trim().toLowerCase() === cleanCode.toLowerCase());
      if (matchedVariant) {
        selectVariant(product.id, matchedVariant.id || matchedVariant.sku || matchedVariant.barcode);
        return true;
      }
    }
  }

  // 3. Tier 3: Exact Product Barcode
  const productByBarcode = allProducts.find(p => p.barcode && String(p.barcode).trim() === cleanCode);
  if (productByBarcode) {
    addToCart(productByBarcode);
    return true;
  }

  // 4. Tier 4: Product Code / SKU
  const productByCode = allProducts.find(p => p.code && String(p.code).trim().toLowerCase() === cleanCode.toLowerCase());
  if (productByCode) {
    addToCart(productByCode);
    return true;
  }

  return false;
}

async function loadSalesmen() {
  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/salesmen`, {
      headers: { 'x-auth-token': token }
    });
    if (response.ok) {
      const salesmen = await response.json();
      const select = document.getElementById("salesmanSelect");
      if (!select) return;
      select.innerHTML = `<option value="">--</option>`;
      salesmen.forEach(s => {
        const opt = document.createElement("option");
        opt.value = s.name;
        opt.textContent = s.name;
        select.appendChild(opt);
      });
    }
  } catch (error) {
    console.error('Error loading salesmen:', error);
  }
}

async function loadCustomers() {
  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/customers`, {
      headers: { 'x-auth-token': token }
    });
    if (response.ok) {
      const customers = await response.json();
      const select = document.getElementById("customerSelect");
      if (!select) return;
      select.innerHTML = `<option value="">--</option>`;
      customers.forEach(c => {
        const opt = document.createElement("option");
        opt.value = c.id;
        opt.textContent = `${c.name} (Bal: ${c.balance.toFixed(2)})`;
        select.appendChild(opt);
      });
    }
  } catch (error) {
    console.error('Error loading customers:', error);
  }
}

// ===================== VARIANTS & CART LOGIC =====================
window.closeVariantModal = function() {
    document.getElementById('variantModal').style.display = 'none';
};

window.selectVariant = function(productId, variantIdentifier) {
    const product = allProducts.find(p => p.id === productId);
    if (!product) return;
    const variant = Array.isArray(product.variants)
      ? product.variants.find(v => v.id === variantIdentifier || v.sku === variantIdentifier || v.barcode === variantIdentifier)
      : null;
    if (!variant) return;

    closeVariantModal();

    const variantIdStr = variant.id || variant.sku || variant.barcode;
    const cartKey = `${product.id}_${variantIdStr}`;
    const variantTitle = variant.attributes ? Object.values(variant.attributes).join(' / ') : (variant.sku || 'Variant');

    const variantStocksList = Array.isArray(product.variantStocks) ? product.variantStocks : [];
    const selectedStoreId = (window.StoreContext ? window.StoreContext.getActiveStoreId() : null) || document.getElementById('pos-warehouse-selector')?.value || localStorage.getItem('pos_selected_store');
    const candidateIds = [variant.id, variant._id, variant.sku, variant.barcode].filter(Boolean).map(String);
    let vs = null;
    if (selectedStoreId) {
      vs = variantStocksList.find(s => candidateIds.includes(String(s.variantId)) && s.storeId && String(s.storeId) === String(selectedStoreId));
    } else {
      vs = variantStocksList.find(s => candidateIds.includes(String(s.variantId)));
    }
    const vStock = vs ? (Number(vs.quantity) || 0) : 0;

    const variantProduct = {
        ...product,
        cartKey: cartKey,
        _id: variant.id,
        id: product.id,
        productId: product.id,
        variantId: variant.id || null,
        variantTitle: variantTitle,
        variantAttributes: variant.attributes || null,
        sku: variant.sku || null,
        barcode: variant.barcode || product.barcode || null,
        code: variant.barcode || variant.sku || product.code,
        name: `${product.name} - ${variantTitle}`,
        price: (variant.price !== undefined && variant.price !== null && !isNaN(parseFloat(variant.price))) ? parseFloat(variant.price) : product.price,
        cost: (variant.cost !== undefined && variant.cost !== null && !isNaN(parseFloat(variant.cost))) ? parseFloat(variant.cost) : (product.cost || 0),
        stock: vStock,
        trackStock: product.trackStock
    };

    addToCartDirect(variantProduct);
};

function addToCart(product) {
  console.log('Adding to cart:', product);

  if (product.hasVariants && Array.isArray(product.variants) && product.variants.length > 0) {
      // Open Variant Modal
      const modal = document.getElementById('variantModal');
      const title = document.getElementById('variantModalTitle');
      const options = document.getElementById('variantOptions');
      
      const lang = localStorage.getItem('pos_language') || 'en';
      const t = (en, ar) => (lang === 'ar' ? ar : en);
      
      title.textContent = `${t('Select Option for', 'اختر خيار لـ')} ${product.name}`;
      options.innerHTML = '';
      
      product.variants.forEach(v => {
          const btn = document.createElement('button');
          btn.className = 'w-full text-left p-4 rounded-xl border border-gray-200 hover:border-brand-blue hover:bg-blue-50 transition-all font-bold';
          const attrText = v.attributes ? Object.values(v.attributes).join(' / ') : (v.sku || 'Option');
          const vPrice = (v.price !== undefined && v.price !== null && !isNaN(parseFloat(v.price))) ? parseFloat(v.price) : product.price;
          
          const variantStocksList = Array.isArray(product.variantStocks) ? product.variantStocks : [];
          const selectedStoreId = (window.StoreContext ? window.StoreContext.getActiveStoreId() : null) || document.getElementById('pos-warehouse-selector')?.value || localStorage.getItem('pos_selected_store');
          const candidateVIds = [v.id, v._id, v.sku, v.barcode].filter(Boolean).map(String);
          let vs = null;
          if (selectedStoreId) {
            vs = variantStocksList.find(s => candidateVIds.includes(String(s.variantId)) && s.storeId && String(s.storeId) === String(selectedStoreId));
          } else {
            vs = variantStocksList.find(s => candidateVIds.includes(String(s.variantId)));
          }
          const vStock = vs ? (Number(vs.quantity) || 0) : 0;

          btn.innerHTML = `
            <div class="flex justify-between items-center">
                <span>${attrText}</span>
                <span class="text-brand-blue">${vPrice.toFixed(2)}</span>
            </div>
            <div class="text-xs text-gray-500 font-normal mt-1">${t('Stock:', 'المخزون:')} ${vStock} | ${t('Barcode:', 'الباركود:')} ${v.barcode || v.sku || '-'}</div>
          `;
          btn.onclick = () => selectVariant(product.id, v.id || v.sku || v.barcode);
          options.appendChild(btn);
      });
      
      modal.style.display = 'flex';
      return;
  }

  // Standard product without variants
  const standardProduct = {
    ...product,
    cartKey: product.cartKey || String(product.id),
    productId: product.id,
    variantId: null,
    variantTitle: null,
    variantAttributes: null,
    stock: product.currentStock !== undefined ? product.currentStock : 0
  };
  addToCartDirect(standardProduct);
}

function addToCartDirect(product) {
  const itemKey = product.cartKey || (product.variantId ? `${product.productId || product.id}_${product.variantId}` : String(product.id));

  // Check stock (if tracked)
  if (product.trackStock !== false && product.stock <= 0) {
    const lang = localStorage.getItem('pos_language') || 'en';
    alert(lang === 'ar' ? 'المنتج غير متوفر في المخزون!' : 'Out of stock!');
    return;
  }

  const existingItem = cart.find(item => item.cartKey === itemKey);

  if (existingItem) {
    // Check stock for existing item (if tracked)
    if (product.trackStock !== false && existingItem.qty >= product.stock) {
      const lang = localStorage.getItem('pos_language') || 'en';
      alert(lang === 'ar' ? 'الكمية المطلوبة تتجاوز المخزون المتاح!' : 'Not enough stock!');
      return;
    }
    existingItem.qty++;
  } else {
    cart.push({
      ...product,
      cartKey: itemKey,
      basePrice: product.price,
      qty: 1,
      // Timer Properties
      accumulatedTime: 0, // In ms
      lastStartTime: null, // timestamp when started
      isRunning: false
    });
  }

  // Initialize start time if this is the first item
  if (!transactionStartTime) {
    transactionStartTime = Date.now();
    console.log('Transaction started at:', new Date(transactionStartTime).toLocaleTimeString(appLocale()));
  }

  console.log('Cart updated:', cart);
  updateCartSummary();
}

function updateCartSummary() {
  const cartItemsContainer = document.getElementById("cartItems");
  const cartCounter = document.getElementById("cartCounter");
  const cartSubtotal = document.getElementById("cartSubtotal");
  const cartTotal = document.getElementById("cartTotal");
  const cartEmptyText = document.getElementById("cartEmptyText");

  // Load Tax Settings
  const taxName = localStorage.getItem('taxName') || 'Tax';
  const taxRate = parseFloat(localStorage.getItem('taxRate') || 0);

  if (!cartItemsContainer) return;

  cartItemsContainer.innerHTML = "";
  let subtotal = 0;

  if (cart.length === 0) {
    cartEmptyText.style.display = "block";
    if (cartCounter) cartCounter.textContent = "0";
    if (cartSubtotal) cartSubtotal.textContent = "0.00 ج.م";
    if (cartTax) {
      cartTax.textContent = "0.00 ج.م";
      const taxLabel = document.getElementById('taxLabel');
      if (taxLabel) taxLabel.textContent = `${taxName} (${taxRate}%):`;
    }
    if (cartTotal) cartTotal.textContent = "0.00 ج.م";
    disableActionButtons(true);
    return;
  }

  cartEmptyText.style.display = "none";
  disableActionButtons(false);
  document.getElementById('splitBtn').disabled = false; // Enable Split Button logic

  const orderType = document.getElementById('orderTypeSelect')?.value || 'instore';

  cart.forEach((item, index) => {
    let activePrice = parseFloat(item.basePrice) || parseFloat(item.price) || 0;
    if (orderType === 'online' && parseFloat(item.priceOnline) > 0) activePrice = parseFloat(item.priceOnline);
    if (orderType === 'delivery' && parseFloat(item.priceDelivery) > 0) activePrice = parseFloat(item.priceDelivery);
    item.price = activePrice;

    subtotal += item.price * item.qty;
    const div = document.createElement("div");
    div.className = "cart-item bg-slate-50 hover:bg-blue-50/40 border border-slate-200/80 rounded-xl p-2 transition-colors flex justify-between items-center gap-2";
    const variantBadge = item.variantTitle 
      ? `<span class="variant-pill text-[9px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200/80 rounded px-1.5 py-0.2 ml-1 mr-1">${item.variantTitle}</span>` 
      : '';
    div.innerHTML = `
      <div class="flex-1 min-w-0">
        <div class="font-bold text-slate-800 text-xs truncate" title="${item.name}">${item.name}${variantBadge}</div>
        <div class="flex items-center gap-1.5 mt-0.5 text-[11px] text-gray-500">
           <span class="font-mono">${item.price.toFixed(2)} ×</span>
           <span onclick="editCartItemQty(${index})" class="px-1.5 py-0.2 rounded bg-white border border-gray-300 font-bold text-slate-800 cursor-pointer hover:border-brand-blue" title="Click to edit quantity">${item.qty.toFixed(2)}</span>
           
           <div class="timer-controls">
             <button class="timer-btn ${item.isRunning ? 'stop' : 'start'}" onclick="toggleItemTimer(${index})">
               ${item.isRunning ? '⏹' : '▶'}
             </button>
             <span class="timer-display" id="timer-${index}">
               ${formatDuration(item.accumulatedTime + (item.isRunning ? (Date.now() - item.lastStartTime) : 0))}
             </span>
           </div>
        </div>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <span class="font-black text-slate-900 font-mono text-xs">${(item.price * item.qty).toFixed(2)}</span>
        <button onclick="removeFromCart(${index})" class="w-6 h-6 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center transition-colors cursor-pointer text-[10px]" title="Remove item">
          <i class="fas fa-trash-alt"></i>
        </button>
      </div>
    `;
    cartItemsContainer.appendChild(div);
  });

  let discountAmount = 0;
  if (window.cartDiscount) {
    if (window.cartDiscount.type === 'percent') {
      discountAmount = subtotal * (window.cartDiscount.value / 100);
    } else if (window.cartDiscount.type === 'value') {
      discountAmount = window.cartDiscount.value;
    }
  }

  let discountedSubtotal = subtotal - discountAmount;
  if (discountedSubtotal < 0) discountedSubtotal = 0;

  // LOAD SETTINGS
  const taxLabel = document.getElementById('taxLabel');

  // Default applyTax to true if not set OR simply force it for the 'default checked' requirement
  // User requested "by default checked", implying on every session start/reload it should be checked.
  localStorage.setItem('applyTax', 'true');
  let applyTaxStored = 'true';

  // FIXED: Correct ID 'taxCheckbox' matched with HTML
  const applyTaxCheckbox = document.getElementById('taxCheckbox');
  let taxAmount = 0;

  if (taxLabel) {
    taxLabel.textContent = `${taxName} (${taxRate}%)`;
  }

  if (applyTaxCheckbox) {
    applyTaxCheckbox.checked = true; // Always check on load
    applyTaxCheckbox.addEventListener('change', (e) => {
      localStorage.setItem('applyTax', e.target.checked);
      updateCartSummary();
    });
  }

  if (applyTaxCheckbox && applyTaxCheckbox.checked && taxRate > 0) {
    taxAmount = discountedSubtotal * (taxRate / 100);
    localStorage.setItem('applyTax', 'true');
  } else if (applyTaxCheckbox && !applyTaxCheckbox.checked) {
    localStorage.setItem('applyTax', 'false');
  } else if (applyTaxCheckbox && applyTaxCheckbox.checked && taxRate === 0) {
    localStorage.setItem('applyTax', 'true');
  }

  const finalTotal = discountedSubtotal + taxAmount;

  if (cartCounter) cartCounter.textContent = cart.length;
  if (cartSubtotal) cartSubtotal.textContent = `${subtotal.toFixed(2)} ج.م`;

  const discountEl = document.getElementById("cartDiscount");
  if (discountEl) discountEl.textContent = `${discountAmount.toFixed(2)} ج.م`;

  if (cartTax) {
    cartTax.textContent = taxAmount.toFixed(2) + " ج.م";
    // Redundant label update removed, handled above
  }
  if (cartTotal) cartTotal.textContent = `${finalTotal.toFixed(2)} ج.م`;

  // Persist for processing
  window.currentTransactionTax = taxAmount;
  window.currentTransactionTotal = finalTotal;
}

function removeFromCart(index) {
  cart.splice(index, 1);
  updateCartSummary();
}

function clearCart() {
  cart = [];
  transactionStartTime = null; // Reset time
  window.currentHeldOrderId = null; // Clear held order tracking
  window.currentHeldOrderName = null;
  window.cartDiscount = null; // Clear discount when cart is cleared
  const taxCheckbox = document.getElementById('taxCheckbox');
  if (taxCheckbox) taxCheckbox.checked = false; // Reset tax checkbox
  localStorage.setItem('applyTax', 'false'); // Ensure tax is not applied by default
  updateCartSummary();
}

function editCartItemQty(index) {
  const item = cart[index];
  if (!item) return;

  const displayName = item.variantTitle ? `${item.name} (${item.variantTitle})` : item.name;
  const input = prompt(`Enter new quantity for ${displayName}:`, item.qty);
  if (input === null) return; // Cancelled

  const newQty = parseFloat(input);

  if (isNaN(newQty) || newQty <= 0) {
    alert("Invalid quantity!");
    return;
  }

  // Check stock if tracked
  if (item.trackStock !== false && item.stock !== undefined && newQty > item.stock) {
    alert(`Not enough stock! Available: ${item.stock}`);
    return;
  }

  item.qty = newQty;
  updateCartSummary();
}

function disableActionButtons(disabled) {
  ["cashBtn", "cardBtn", "mobileBtn", "holdBtn", "clearCartBtn"].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = disabled;
  });
}

// ===================== DISCOUNT LOGIC =====================
function openDiscountModal() {
  const modal = document.getElementById("discountModal");
  if (modal) {
    modal.style.display = "flex";
    // Reset fields
    document.getElementById("discountType").value = "none";
    document.getElementById("discountValue").value = "";
    const pwGroup = document.getElementById("discountPasswordGroup");
    if (pwGroup) pwGroup.style.display = "none";
    const pwInput = document.getElementById("discountManagerPassword");
    if (pwInput) pwInput.value = "";
  }
}

function closeDiscountModal() {
  const modal = document.getElementById("discountModal");
  if (modal) modal.style.display = "none";
}

async function saveDiscount() {
  const type = document.getElementById("discountType").value;
  const value = parseFloat(document.getElementById("discountValue").value) || 0;
  const lang = localStorage.getItem('pos_language') || 'en';

  if (type !== 'none' && value > 0) {
    const password = document.getElementById("discountManagerPassword").value;
    if (!password) {
      alert(lang === 'ar' ? "مطلوب كلمة مرور المدير لتطبيق الخصم!" : "Manager password is required to apply discount!");
      return;
    }

    try {
      const token = localStorage.getItem('token');
      const response = await fetch(`${API_URL}/verify-manager-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-auth-token': token
        },
        body: JSON.stringify({ password })
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        alert(errData.msg || (lang === 'ar' ? "كلمة مرور المدير غير صحيحة!" : "Incorrect manager password!"));
        return;
      }
    } catch (err) {
      console.error(err);
      alert(lang === 'ar' ? "خطأ في الاتصال بالخادم" : "Connection error");
      return;
    }
  }

  // Apply discount to the entire cart (simple implementation)
  // In a more complex system, we might apply per item or to subtotal
  // Here we will just store it globally or apply to subtotal for display

  // For this implementation, let's apply it as a global discount on the cart total
  // We need to store this discount state
  window.cartDiscount = { type, value };

  updateCartSummary();
  closeDiscountModal();
}

// ===================== SALE PROCESSING =====================
async function processSale(method) {
  if (isReadOnly) {
    alert("Read-Only Mode: Transactions are disabled.");
    return;
  }
  if (checkReconciliationLock()) {
    const lang = localStorage.getItem('pos_language') || 'en';
    const t = (en, ar) => (lang === 'ar' ? ar : en);
    alert(t(
      "This branch is locked for Opening Reconciliation. Transactions are not permitted.",
      "هذا الفرع مغلق حالياً لإجراء الجرد الافتتاحي. لا يمكن إتمام عمليات البيع لحين اعتماد الجرد."
    ));
    return;
  }
  if (cart.length === 0) return;

  // Fix: Define translation helper function
  const lang = localStorage.getItem('pos_language') || 'en';
  const t = (en, ar) => (lang === 'ar' ? ar : en);

  const salesmanSelect = document.getElementById("salesmanSelect");
  const salesmanName = salesmanSelect ? salesmanSelect.value : "";

  // Use the pre-calculated total and tax from updateCartSummary
  const finalTotal = window.currentTransactionTotal || 0;
  const taxAmount = window.currentTransactionTax || 0;

  // Recalculate subtotal and discount for saleData structure
  let subtotal = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
  let discountAmount = 0;
  if (window.cartDiscount) {
    if (window.cartDiscount.type === 'percent') {
      discountAmount = subtotal * (window.cartDiscount.value / 100);
    } else if (window.cartDiscount.type === 'value') {
      discountAmount = window.cartDiscount.value;
    }
  }

  // Determine tax settings for snapshot
  const currentTaxName = localStorage.getItem('taxName') || 'Tax';
  const currentTaxRate = parseFloat(localStorage.getItem('taxRate') || 0);

  const saleData = {
    items: cart.map(item => ({
      productId: item.productId || item.id,
      variantId: item.variantId || null,
      variantTitle: item.variantTitle || null,
      variantAttributes: item.variantAttributes || null,
      sku: item.sku || null,
      barcode: item.barcode || null,
      code: item.barcode || item.code || item.sku,
      name: item.name,
      qty: item.qty,
      price: item.price,
      cost: item.cost || 0,
      total: item.price * item.qty
    })),
    subtotal: subtotal,
    discount: window.cartDiscount,
    discountAmount: discountAmount,
    taxAmount: taxAmount,
    taxName: currentTaxName,
    taxRate: currentTaxRate,
    total: finalTotal,
    paymentMethod: method,
    orderType: document.getElementById('orderTypeSelect')?.value || 'instore',
    splitPayments: window.currentSplitPayments || [], // Send split details if any
    salesman: salesmanName,
    date: new Date()
  };

  if (method === 'credit') {
    const customerSelect = document.getElementById("customerSelect");
    if (!customerSelect || !customerSelect.value) {
      alert(t("Please select a customer for credit sale", "الرجاء اختيار عميل للبيع بالآجل"));
      return;
    }
    saleData.customerId = customerSelect.value;
  }

  showLoading();

  const payButton = document.getElementById('payButton');
  if (payButton) payButton.disabled = true;

  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/sales`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-auth-token': token
      },
      body: JSON.stringify(saleData)
    });

    if (response.ok) {
      const result = await response.json();

      // Fix: Use printReceipt instead of undefined generateReceiptHTML
      // Check if we have settings in result, pass them
      await printReceipt(result.sale, result.settings);

      clearCart();
      alert(t("Sale processed successfully!", "تمت العملية بنجاح!"));
    } else {
      if (response.status === 423) {
        checkReconciliationLock();
        const errData = await response.json().catch(() => ({}));
        alert(t(
          "This branch is locked for Opening Reconciliation: " + (errData.msg || "Operations are paused."),
          "هذا الفرع مغلق حالياً لإجراء الجرد الافتتاحي: " + (errData.msg || "تم إيقاف العمليات لحين الاعتماد.")
        ));
        return;
      }

      // Check for 401 Unauthorized (Session Expired)
      if (response.status === 401) {
        if (cart.length > 0) {
          // AUTO-HOLD LOGIC
          const autoHoldName = `Auto-Save ${new Date().toLocaleTimeString(appLocale())}`;
          const heldOrder = {
            id: Date.now(),
            name: autoHoldName,
            timestamp: Date.now(),
            startTime: transactionStartTime || Date.now(),
            cart: [...cart],
            salesman: document.getElementById('salesmanSelect')?.value || ''
          };

          // Get existing held orders
          let localHeld = [];
          try {
            localHeld = JSON.parse(localStorage.getItem('heldTransactions')) || [];
          } catch (e) { localHeld = []; }

          localHeld.push(heldOrder);
          localStorage.setItem('heldTransactions', JSON.stringify(localHeld));

          alert(t(
            "Session expired! Your order has been auto-saved as '" + autoHoldName + "'. check Held Orders after login.",
            "انتهت الجلسة! تم حفظ الطلب تلقائيًا باسم '" + autoHoldName + "'. تحقق من الطلبات المعلقة بعد تسجيل الدخول."
          ));
        } else {
          alert(t("Session expired. Please login again.", "انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى."));
        }

        window.location.href = 'index.html'; // Redirect to login
        return;
      }

      const errData = await response.json();
      alert(`${t("Failed to process sale", "فشل العملية")}: ${errData.msg || 'Error'}`);
    }
  } catch (error) {
    console.error('Error processing sale:', error);
    alert(t("Error processing sale", "حدث خطأ أثناء المعالجة"));
  } finally {
    if (payButton) payButton.disabled = false;
    hideLoading();
  }

}

async function printDailySummary(data) {
  try {
    const shopName = localStorage.getItem('shopName') || 'My Shop';
    const lang = localStorage.getItem('pos_language') || 'en';
    const t = (en, ar) => (lang === 'ar' ? ar : en);
    const dateFormatted = new Date().toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US', {
      year: 'numeric', month: 'long', day: 'numeric'
    });

    const html = `
      <html>
      <head>
        <title>${t("Daily Summary", "ملخص اليوم")}</title>
        <style>
          body { font-family: Arial, sans-serif; direction: ${lang === 'ar' ? 'rtl' : 'ltr'}; text-align: center; }
          .container { width: 72mm; margin: 0 auto; }
          h2 { margin: 5px 0; }
          .summary-item { display: flex; justify-content: space-between; margin: 5px 0; font-weight: bold; }
          hr { border-top: 1px dashed #000; }
        </style>
      </head>
      <body>
        <div class="container">
          <h2>${shopName}</h2>
          <h3>${t("Daily Summary", "ملخص اليومية")}</h3>
          <p>${dateFormatted}</p>
          <hr/>
          <div class="summary-item">
            <span>${t("Total Orders", "عدد الطلبات")}</span>
            <span>${data.totalOrders}</span>
          </div>
          <div class="summary-item">
            <span>${t("Total Sales", "إجمالي المبيعات")}</span>
            <span>${data.totalSales.toFixed(2)}</span>
          </div>
          <hr/>
          <p>${t("Printed at", "طبع في")}: ${new Date().toLocaleTimeString(appLocale())}</p>
        </div>
      </body>
      </html>
    `;

    window.printContent(html);

  } catch (error) {
    console.error('Error printing daily summary:', error);
    alert('Failed to print daily summary');
  }
}

async function loadSettings() {
  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/settings`, {
      headers: { 'x-auth-token': token }
    });
    if (response.ok) {
      const settings = await response.json();
      // Save settings to localStorage for easy access
      if (settings.shopName) localStorage.setItem('shopName', settings.shopName);
      if (settings.shopAddress) localStorage.setItem('shopAddress', settings.shopAddress);
      if (settings.shopLogo) localStorage.setItem('shopLogo', settings.shopLogo);
      if (settings.footerMessage) localStorage.setItem('footerMessage', settings.footerMessage);
      if (settings.taxRate !== undefined) localStorage.setItem('taxRate', settings.taxRate);
      if (settings.taxName) localStorage.setItem('taxName', settings.taxName);
      if (settings.applyTax !== undefined) {
        localStorage.setItem('applyTax', settings.applyTax ? 'true' : 'false');
        const taxCheckbox = document.getElementById('taxCheckbox');
        if (taxCheckbox) taxCheckbox.checked = settings.applyTax;
      }

      if (settings.applyTax === undefined && localStorage.getItem('applyTax') === null) {
        // Default to TRUE if not set
        localStorage.setItem('applyTax', 'true');
        const taxCheckbox = document.getElementById('taxCheckbox');
        if (taxCheckbox) taxCheckbox.checked = true;
      }

      // Refresh cart to apply new settings (tax rate, name, etc.)
      updateCartSummary();
    }
  } catch (error) {
    console.error('Error loading settings:', error);
  }
}

// ===================== INIT =====================
document.addEventListener('DOMContentLoaded', () => {
  loadSettings();
  checkTrialStatus();
  checkOpenShift();
  loadProducts();
  loadCategories();
  loadSalesmen();
  loadCustomers();

  loadHeldTransactions();

  // Discount password toggle listener
  document.getElementById('discountType')?.addEventListener('change', (e) => {
    const pwGroup = document.getElementById('discountPasswordGroup');
    if (pwGroup) {
      pwGroup.style.display = e.target.value === 'none' ? 'none' : 'block';
    }
  });

  // Event Listeners
  bindSearchOnce();
  ensureSearchClickable();

  // Grid Zoom Slider
  document.getElementById('gridZoom')?.addEventListener('input', (e) => {
    const val = e.target.value;
    document.documentElement.style.setProperty('--card-width', `${val}px`);
  });



  document.getElementById('payButton')?.addEventListener('click', processSale);
  document.getElementById('holdButton')?.addEventListener('click', holdTransaction);
  document.getElementById('discountButton')?.addEventListener('click', openDiscountModal);
  document.getElementById('taxCheckbox')?.addEventListener('change', updateCartSummary);


  // Shift Modals
  document.getElementById('confirmOpenShift')?.addEventListener('click', submitOpenShift);
  document.getElementById('confirmCloseShift')?.addEventListener('click', submitCloseShift);
  document.getElementById('closeShiftBtn')?.addEventListener('click', closeShift);

  // Language
  const lang = localStorage.getItem('pos_language') || 'en';
  if (window.applyTranslations) window.applyTranslations();
});

async function printReceipt(receipt, providedSettings = null) {
  try {
    // If passed an ID instead of object, fetch it (just in case)  
    if (typeof receipt === 'string') {
      const token = localStorage.getItem('token');
      const response = await fetch(`${API_URL}/sales/${receipt}`, {
        headers: { 'x-auth-token': token }
      });
      if (!response.ok) {
        alert('Failed to load receipt for printing');
        return;
      }
      receipt = await response.json();
    }

    const getSetting = (key, defaultVal = '') => {
      if (providedSettings && providedSettings[key] !== undefined) return providedSettings[key];
      return localStorage.getItem(key) || defaultVal;
    };

    const shopName = getSetting('shopName', 'My Shop');
    const shopAddress = getSetting('shopAddress');
    const shopLogo = getSetting('shopLogo');
    const receiptFooterMessage = getSetting('footerMessage');
    const taxRate = parseFloat(getSetting('taxRate', 0));
    const taxName = getSetting('taxName', 'Tax');
    // Default applyTax to true if missing
    let applyTaxVal = getSetting('applyTax');
    if (applyTaxVal === '') applyTaxVal = 'true';
    const applyTax = applyTaxVal === 'true';


    const lang = localStorage.getItem('pos_language') || 'en';
    const t = (en, ar) => (lang === 'ar' ? ar : en);
    const paymentMap = {
      cash: t("Cash", "نقدي"),
      card: t("Card", "بطاقة"),
      mobile: t("Mobile", "محفظة"),
      split: t("Split", "تقسيم")
    };

    let totalDiscount = receipt.discountAmount || 0;
    let subtotal = receipt.subtotal || receipt.items.reduce((sum, item) => sum + (item.price * item.qty), 0);
    let taxAmount = receipt.taxAmount || 0;

    // Fallback: If taxAmount is missing but we have a rate, calculate it
    if (!taxAmount && taxRate > 0) {
      const discountedSub = Math.max(0, subtotal - totalDiscount);
      taxAmount = discountedSub * (taxRate / 100);
    }

    const itemsHtml = receipt.items.map(item => {
      const originalTotal = item.price * item.qty;
      let discountStr = "-";
      let discountAmountPerUnit = 0;

      if (item.discount?.type === "percent") {
        discountAmountPerUnit = item.price * (item.discount.value / 100);
        discountStr = `${item.discount.value}%`;
      } else if (item.discount?.type === "value") {
        discountAmountPerUnit = item.discount.value;
        discountStr = `${discountAmountPerUnit.toFixed(2)} ${lang === 'ar' ? 'ج.م' : 'EGP'}`;
      }

      // totalDiscount is now taken from receipt.discountAmount, so no need to sum here
      // subtotal is also taken from receipt.subtotal
      // itemDiscountTotal is not used for overall totalDiscount calculation anymore

      return `  
                 <tr>  
                     <td>${item.code || '-'}</td>  
                     <td>${item.name || '-'}</td>  
                     <td>${item.qty}</td>  
                     <td>${item.price.toFixed(2)}</td>  
                     <td>${originalTotal.toFixed(2)}</td>  
                     <td>${discountStr}</td>  
                 </tr>  
             `;
    }).join('');

    const dateFormatted = new Date(receipt.date).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: true
    });

    // Generate Tax Line for Summary if applicable
    let taxSummaryHtml = '';
    if (taxAmount > 0) {
      const taxLabel = `${taxName} (${taxRate}%)`;
      taxSummaryHtml = `<p>${taxLabel}: ${taxAmount.toFixed(2)} ${lang === 'ar' ? 'ج.م' : 'EGP'}</p>`;
    }

    // Content inside the receipt container
    const receiptContent = `
        ${shopLogo ? `<img src="${shopLogo}" class="logo">` : ''}  
        <h2 class="center">${shopName}</h2>  
        <p class="center">${shopAddress}</p>  
        <hr/>  
        <p>${t("Receipt No", "رقم الفاتورة")}: ${receipt.receiptId}</p>  
        <p>${t("Cashier", "الكاشير")}: ${receipt.cashier}</p>  
        <p>${t("Salesman", "البائع")}: ${receipt.salesman || '-'}</p>  
        <p>${t("Date", "التاريخ")}: ${dateFormatted}</p>  
        <p>${t("Payment Method", "طريقة الدفع")}: ${paymentMap[receipt.paymentMethod] || '-'}</p>  
        ${receipt.paymentMethod === 'split' && receipt.splitPayments ?
        receipt.splitPayments.map(p => `<p style="font-size:0.8em; margin-left:10px;">- ${paymentMap[p.method]}: ${p.amount.toFixed(2)}</p>`).join('')
        : ''}
        <table>    
            <thead>  
                <tr>  
                    <th>${t("Code", "كود")}</th>  
                    <th>${t("Name", "الاسم")}</th>  
                    <th>${t("Qty", "كمية")}</th>  
                    <th>${t("Unit Price", "سعر")}</th>  
                    <th>${t("Total", "الإجمالي")}</th>  
                    <th>${t("Discount", "الخصم")}</th>  
                </tr>  
            </thead>  
            <tbody>
                ${itemsHtml}
            </tbody>  
        </table>  
        <div class="summary">  
            <p>${t("Subtotal", "المجموع الفرعي")}: ${subtotal.toFixed(2)} ${lang === 'ar' ? 'ج.م' : 'EGP'}</p>  
            <p>${t("Total Discount", "إجمالي الخصم")}: ${totalDiscount.toFixed(2)} ${lang === 'ar' ? 'ج.م' : 'EGP'}</p>  
            ${taxSummaryHtml}
            <p style="font-size: 1.1em; border-top: 1px dashed #444; margin-top:5px; padding-top:5px;">${t("Total", "الإجمالي النهائي")}: ${receipt.total.toFixed(2)} ${lang === 'ar' ? 'ج.م' : 'EGP'}</p>  
        </div>    
        <hr/>  
        ${receiptFooterMessage ? `<p class="footer" style="font-size:13px; font-weight: bold;">${receiptFooterMessage}</p>` : ''}  
        <p class="footer">  
            <strong>Tashgheel POS &copy; 2025</strong><br>  
            📞 <a href="tel:+201126522373">01126522373</a> / <a href="tel:+201155253886">01155253886</a><br>  
            <span id="footerText">${t("Designed and developed by Itqan", "تم التطوير بواسطة Itqan")}</span>  
        </p>  
    `;

    const html = `  
             <html>  
             <head>  
                 <title>${t("Receipt", "فاتورة")}</title>  
                 <style>  
                     body { font-family: Arial, sans-serif; font-size: 11.5px; font-weight: bold; line-height: 1.7; direction: ${lang === 'ar' ? 'rtl' : 'ltr'}; margin: 0; padding: 0; }  
                     .receipt-container { width: 72mm; margin: 0; padding: 5px 0; background: #fff; box-sizing: border-box; }  
                     .center { text-align: center; }  
                     img.logo { max-height: 70px; display: block; margin: 0 auto 5px; }  
                     h2 { margin: 3px 0; font-size: 15px; font-weight: bold; width: 100%; word-wrap: break-word; }  
                     p { margin: 2px 8px; font-weight: bold; }  
                     table { width: 98%; border-collapse: collapse; margin: 8px auto 4px; table-layout: fixed; }  
                     th, td { border: 1px dashed #444; padding: 4px 5px; text-align: center; font-size: 11px; white-space: normal; word-break: break-word; font-weight: bold; }  
                     th:nth-child(1), td:nth-child(1) { width: 14%; }  
                     th:nth-child(2), td:nth-child(2) { width: 28%; }  
                     th:nth-child(3), td:nth-child(3) { width: 10%; }  
                     th:nth-child(4), td:nth-child(4) { width: 14%; }  
                     th:nth-child(5), td:nth-child(5) { width: 16%; }  
                     th:nth-child(6), td:nth-child(6) { width: 18%; }  
                     .summary { margin: 10px 8px 0; font-size: 12px; font-weight: bold; }  
                     .footer { text-align: center; margin: 12px 0 0; font-size: 10.5px; border-top: 1px dashed #ccc; padding-top: 6px; font-weight: bold; }  
                     
                     @media print { 
                        @page { size: 72mm auto; margin: 0; } 
                        body { margin: 0; padding: 0; } 
                        .page-break { page-break-after: always; display: block; height: 1px; }
                     }  
                 </style>  
             </head>  
             <body>  
                 <div class="receipt-container">  
                    ${receiptContent}
                 </div>

             </body>  
             </html>  
         `;


    window.printContent(html);

  } catch (error) {
    console.error('Error printing receipt:', error);
    alert('Failed to print receipt');
  }
}

// Categories  
async function loadCategories() {
  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/categories`, {
      headers: { 'x-auth-token': token }
    });
    if (!response.ok) throw new Error('Failed to fetch categories');
    const categories = await response.json();
    renderCategories(categories);
  } catch (error) {
    console.error('Error loading categories:', error);
  }
}

function renderCategories(categories) {
  const container = document.getElementById('categoryContainer');
  if (!container) return;

  const existingButtons = container.querySelectorAll('button:not([data-id="all"])');
  existingButtons.forEach(btn => btn.remove());

  const iconMap = {
    'electronics': 'fa-laptop',
    'apparel': 'fa-tshirt',
    'groceries': 'fa-basket-shopping',
    'sales': 'fa-tags',
    'reports': 'fa-chart-simple',
    'indicators': 'fa-chart-pie',
    'shipping': 'fa-truck',
    'clothing': 'fa-tshirt',
    'food': 'fa-utensils',
    'الكترونيات': 'fa-laptop',
    'ملابس': 'fa-tshirt',
    'بقالة': 'fa-basket-shopping',
    'مبيعات': 'fa-tags',
    'تقارير': 'fa-chart-simple',
    'مؤشرات': 'fa-chart-pie',
    'شحن': 'fa-truck'
  };

  categories.forEach(cat => {
    const btn = document.createElement('button');
    btn.className = 'category-btn shrink-0';
    btn.dataset.id = cat.name;

    const nameLower = cat.name.toLowerCase();
    const nameEnLower = (cat.nameEn || '').toLowerCase();
    const iconClass = iconMap[nameLower] || iconMap[nameEnLower] || 'fa-tag';

    const lang = localStorage.getItem('pos_language') || 'en';
    const displayName = lang === 'ar' ? cat.name : (cat.nameEn || cat.name);

    btn.innerHTML = `
      <i class="fas ${iconClass} text-xs"></i>
      <span>${displayName}</span>
    `;

    btn.onclick = () => filterProducts(cat.name, btn);
    container.appendChild(btn);
  });
}

function filterProducts(categoryName, btnClicked) {
  const buttons = document.querySelectorAll('.category-btn');
  buttons.forEach(btn => btn.classList.remove('active'));

  if (btnClicked) {
    btnClicked.classList.add('active');
  } else {
    // Try to find button by name if passed manually
    const targetBtn = document.querySelector(`.category-btn[data-id="${categoryName}"]`);
    if (targetBtn) {
      targetBtn.classList.add('active');
    } else {
      // Fallback for 'all'
      const allBtn = document.querySelector('.category-btn[data-id="all"]');
      if (allBtn && categoryName === 'all') {
        allBtn.classList.add('active');
      }
    }
  }

  const searchInput = document.getElementById('productSearch');
  if (searchInput) searchInput.value = '';

  if (categoryName === 'all') {
    filteredProducts = allProducts;
  } else {
    filteredProducts = allProducts.filter(p => p.category === categoryName);
  }

  renderProducts();
}

window.filterProducts = filterProducts;
window.processSale = processSale;
window.closeShift = closeShift;
window.submitOpenShift = submitOpenShift;
window.submitCloseShift = submitCloseShift;
function scanBarcode() {
  const searchTerm = prompt("Scan or enter barcode:");
  if (searchTerm) {
    const trimmed = searchTerm.trim();
    if (!searchProductByBarcode(trimmed)) {
      const input = document.getElementById("productSearch");
      if (input) {
        input.value = trimmed;
        input.dispatchEvent(new Event('input'));
      }
    }
  }
}

window.scanBarcode = scanBarcode;
window.clearCart = clearCart;
// ===================== HELD & LAYAWAY ORDERS LOGIC =====================

function switchPosTab(tab) {
  const productGrid = document.getElementById('productGrid');
  const heldGrid = document.getElementById('heldOrdersGrid');
  const catContainer = document.getElementById('categoryContainer');
  const tabProducts = document.getElementById('tabProducts');
  const tabHeld = document.getElementById('tabHeld');

  if (!productGrid || !heldGrid || !catContainer || !tabProducts || !tabHeld) return;

  if (tab === 'products') {
    productGrid.style.display = 'grid';
    heldGrid.style.display = 'none';
    catContainer.style.display = 'flex';

    tabProducts.classList.add('btn-primary');
    tabProducts.classList.remove('btn-secondary');
    tabHeld.classList.remove('btn-primary');
    tabHeld.classList.add('btn-secondary');
  } else {
    productGrid.style.display = 'none';
    heldGrid.style.display = 'grid';
    catContainer.style.display = 'none';

    tabProducts.classList.remove('btn-primary');
    tabProducts.classList.add('btn-secondary');
    tabHeld.classList.add('btn-primary');
    tabHeld.classList.remove('btn-secondary');
    loadHeldTransactions();
  }
}

function updateHeldCount() {
  const badge = document.getElementById('heldCountBadge');
  if (!badge) return;
  if (heldTransactions.length > 0) {
    badge.textContent = heldTransactions.length;
    badge.style.display = 'inline-block';
  } else {
    badge.style.display = 'none';
  }
}

async function loadHeldTransactions() {
  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/suspended-invoices`, {
      headers: { 'x-auth-token': token }
    });
    if (response.ok) {
      heldTransactions = await response.json();
      updateHeldCount();
      renderHeldOrders();
      startHeldOrdersTimer();
    }
  } catch (err) {
    console.error("Error loading suspended invoices:", err);
  }
}

async function holdTransaction() {
  if (cart.length === 0) return alert("Cart is empty!");

  const lang = localStorage.getItem('pos_language') || 'en';
  const namePrompt = lang === 'ar' ? "أدخل اسماً أو ملاحظة لهذا الطلب المعلق:" : "Enter a name or note for this held transaction:";
  const notes = prompt(namePrompt) || "";

  const storeId = localStorage.getItem('pos_selected_store');
  const user = JSON.parse(localStorage.getItem('currentUser'));
  const cashier = user ? user.username : 'cashier';
  const customerSelect = document.getElementById("customerSelect");
  const customerId = customerSelect ? customerSelect.value : null;
  const salesmanSelect = document.getElementById("salesmanSelect");
  const salesman = salesmanSelect ? salesmanSelect.value : null;

  let discount = null;
  if (window.cartDiscount) {
    discount = window.cartDiscount;
  }

  const suspendedData = {
    storeId,
    cashier,
    customerId,
    items: cart.map(item => ({
      cartKey: item.cartKey,
      productId: item.productId || item.id,
      variantId: item.variantId || null,
      variantTitle: item.variantTitle || null,
      variantAttributes: item.variantAttributes || null,
      sku: item.sku || null,
      id: item.id,
      code: item.code,
      name: item.name,
      qty: item.qty,
      price: item.price,
      basePrice: item.basePrice || item.price,
      cost: item.cost || 0,
      barcode: item.barcode || item.code,
      stock: item.stock,
      trackStock: item.trackStock !== undefined ? item.trackStock : true,
      category: item.category,
      imageUrl: item.imageUrl,
      stores: item.stores || [],
      hasVariants: item.hasVariants || false,
      variantName: item.variantName || item.variantTitle || null
    })),
    discount,
    salesman,
    notes
  };

  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/suspended-invoices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-auth-token': token
      },
      body: JSON.stringify(suspendedData)
    });

    if (response.ok) {
      clearCart();
      alert(lang === 'ar' ? "تم تعليق الفاتورة بنجاح!" : "Transaction suspended successfully!");
      await loadHeldTransactions();
      switchPosTab('products');
    } else {
      const errData = await response.json();
      alert((lang === 'ar' ? "فشل تعليق الفاتورة: " : "Failed to suspend transaction: ") + (errData.msg || ''));
    }
  } catch (err) {
    console.error(err);
    alert("Connection error");
  }
}

function startHeldOrdersTimer() {
  if (heldOrdersInterval) clearInterval(heldOrdersInterval);
  heldOrdersInterval = setInterval(() => {
    const timerElements = document.querySelectorAll('.held-timer');
    timerElements.forEach(el => {
      const timestamp = parseInt(el.dataset.timestamp);
      el.textContent = getHeldDuration(timestamp);
    });
  }, 60000); // Update every minute
}

function getHeldDuration(timestamp) {
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  const lang = localStorage.getItem('pos_language') || 'en';
  const heldFor = lang === 'ar' ? 'معلق منذ:' : 'Held for:';
  return `${heldFor} ${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function renderHeldOrders() {
  const grid = document.getElementById('heldOrdersGrid');
  if (!grid) return;
  grid.innerHTML = '';

  const lang = localStorage.getItem('pos_language') || 'en';
  const t = {
    resume: lang === 'ar' ? 'استكمال' : 'Resume',
    discard: lang === 'ar' ? 'حذف' : 'Discard',
    items: lang === 'ar' ? 'أصناف' : 'Items',
    total: lang === 'ar' ? 'إجمالي' : 'Total'
  };

  if (heldTransactions.length === 0) {
    grid.innerHTML = `<div style="grid-column: 1/-1; text-align: center; color: #666; padding: 20px;">
            ${lang === 'ar' ? 'لا توجد طلبات معلقة' : 'No held orders active'}
        </div>`;
    return;
  }

  heldTransactions.forEach(order => {
    const itemsArray = Array.isArray(order.items) ? order.items : [];
    const total = itemsArray.reduce((sum, item) => sum + (item.price * item.qty), 0);
    const card = document.createElement('div');
    card.className = 'product-card';
    card.style.cursor = 'default';
    card.style.display = 'flex';
    card.style.flexDirection = 'column';
    card.style.justifyContent = 'space-between';

    card.innerHTML = `
            <div style="padding:10px;">
                <h4 style="margin:0">${order.notes ? order.notes : '#' + String(order.id).slice(-4)}</h4>
                <p style="color:#555;font-size:0.9em;">${itemsArray.length} ${t.items}</p>
                <p style="font-weight:bold;margin-top:5px;">${total.toFixed(2)}</p>
                <p class="held-timer" data-timestamp="${new Date(order.createdAt).getTime()}" style="color:red;font-size:0.8em;margin-top:5px;">
                    ${getHeldDuration(new Date(order.createdAt).getTime())}
                </p>
                ${order.salesman ? `<p style="font-size:0.8em;color:#666">👤 ${order.salesman}</p>` : ''}
                <p style="font-size:0.75rem;color:#888;margin-top:5px;">Cashier: ${order.cashier}</p>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;padding:5px;">
                <button onclick="resumeHeldOrder('${order.id}')" class="btn btn-success" style="font-size:0.8em">${t.resume}</button>
                <button onclick="discardHeldOrder('${order.id}')" class="btn btn-danger" style="font-size:0.8em">${t.discard}</button>
            </div>
        `;
    grid.appendChild(card);
  });
}

async function resumeHeldOrder(id) {
  if (cart.length > 0) {
    const lang = localStorage.getItem('pos_language') || 'en';
    const msg = lang === 'ar' ? 'السلة ليست فارغة. هل تريد استبدالها؟' : 'Cart is not empty. Replace it?';
    if (!confirm(msg)) return;
  }

  const order = heldTransactions.find(o => o.id === id);
  if (!order) return;

  cart = Array.isArray(order.items) ? order.items.map(item => {
    const fallbackKey = item.cartKey || (item.variantId ? `${item.productId || item.id}_${item.variantId}` : (item.productId || item.id || item.code || Math.random().toString(36).substr(2, 9)));
    return {
      ...item,
      cartKey: fallbackKey,
      productId: item.productId || item.id,
      variantId: item.variantId || null,
      variantTitle: item.variantTitle || item.variantName || null,
      variantAttributes: item.variantAttributes || null,
      sku: item.sku || null,
      basePrice: item.basePrice || item.price,
      barcode: item.barcode || item.code,
      trackStock: item.trackStock !== undefined ? item.trackStock : true,
      accumulatedTime: item.accumulatedTime || 0,
      lastStartTime: null,
      isRunning: false
    };
  }) : [];

  window.cart = cart;

  if (order.customerId) {
    const customerSelect = document.getElementById("customerSelect");
    if (customerSelect) customerSelect.value = order.customerId;
  }

  if (order.salesman) {
    const salesmanSelect = document.getElementById("salesmanSelect");
    if (salesmanSelect) salesmanSelect.value = order.salesman;
  }

  if (order.discount) {
    window.cartDiscount = order.discount;
  } else {
    window.cartDiscount = null;
  }

  try {
    const token = localStorage.getItem('token');
    await fetch(`${API_URL}/suspended-invoices/${id}`, {
      method: 'DELETE',
      headers: { 'x-auth-token': token }
    });
  } catch (err) {
    console.error("Error deleting suspended invoice upon resume:", err);
  }

  await loadHeldTransactions();
  updateCartSummary();
  switchPosTab('products');
}

async function discardHeldOrder(id) {
  const lang = localStorage.getItem('pos_language') || 'en';
  if (!confirm(lang === 'ar' ? 'تأكيد الحذف؟' : 'Confirm discard?')) return;

  try {
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/suspended-invoices/${id}`, {
      method: 'DELETE',
      headers: { 'x-auth-token': token }
    });
    if (response.ok) {
      await loadHeldTransactions();
    } else {
      alert("Failed to delete suspended invoice");
    }
  } catch (err) {
    console.error(err);
    alert("Connection error");
  }
}

async function createLayawayFromPOS() {
  if (cart.length === 0) return alert("Cart is empty!");
  
  const lang = localStorage.getItem('pos_language') || 'en';
  const customerId = document.getElementById("customerSelect").value;
  if (!customerId) {
    alert(lang === 'ar' ? "يرجى اختيار عميل للطلب المعلق!" : "Please select a customer for the layaway order!");
    return;
  }

  const namePrompt = lang === 'ar' ? "أدخل ملاحظات لهذا الطلب (اختياري):" : "Enter notes for this layaway order (optional):";
  const notes = prompt(namePrompt) || "";

  const storeId = localStorage.getItem('pos_selected_store');
  const body = {
    customerId,
    storeId,
    notes,
    items: cart.map(item => ({
      productId: item.productId || item.id,
      variantId: item.variantId || null,
      code: item.barcode || item.code,
      name: item.name,
      qty: item.qty,
      price: item.price,
      cost: item.cost || 0
    }))
  };

  try {
    const token = localStorage.getItem('token');
    const res = await fetch('/api/open-orders', {
      method: 'POST',
      headers: {
        'x-auth-token': token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });

    if (res.ok) {
      clearCart();
      alert(lang === 'ar' ? "تم حفظ طلب الحجز/الآجل بنجاح!" : "Layaway order saved successfully!");
    } else {
      const err = await res.json().catch(() => ({}));
      alert(err.msg || (lang === 'ar' ? "فشل حفظ الطلب" : "Failed to save layaway order"));
    }
  } catch (err) {
    console.error(err);
    alert("Connection error");
  }
}

window.switchPosTab = switchPosTab;
window.resumeHeldOrder = resumeHeldOrder;
window.discardHeldOrder = discardHeldOrder;
window.holdTransaction = holdTransaction;
window.openDiscountModal = openDiscountModal;
window.saveDiscount = saveDiscount;
window.editCartItemQty = editCartItemQty;
window.closeDiscountModal = closeDiscountModal;
window.openSplitPaymentModal = openSplitPaymentModal;
window.updateSplitCalculations = updateSplitCalculations;
window.confirmSplitPayment = confirmSplitPayment;
window.createLayawayFromPOS = createLayawayFromPOS;
window.loadHeldTransactions = loadHeldTransactions;
window.openDiscountModal = openDiscountModal;
window.saveDiscount = saveDiscount;
window.editCartItemQty = editCartItemQty;
window.closeDiscountModal = closeDiscountModal;
window.openSplitPaymentModal = openSplitPaymentModal;
window.updateSplitCalculations = updateSplitCalculations;
window.confirmSplitPayment = confirmSplitPayment;

// ===================== SPLIT PAYMENT =====================
function openSplitPaymentModal() {
  if (cart.length === 0) return;

  // Ensure calculation is up to date
  const total = window.currentTransactionTotal || 0;

  document.getElementById('splitPaymentModal').style.display = 'flex';
  document.getElementById('splitTotalAmount').textContent = total.toFixed(2);

  // Reset inputs
  document.getElementById('splitCash').value = '';
  document.getElementById('splitCard').value = '';
  document.getElementById('splitMobile').value = '';

  updateSplitCalculations();
}

function updateSplitCalculations() {
  const total = window.currentTransactionTotal || 0;
  const cash = parseFloat(document.getElementById('splitCash').value) || 0;
  const card = parseFloat(document.getElementById('splitCard').value) || 0;
  const mobile = parseFloat(document.getElementById('splitMobile').value) || 0;

  const paid = cash + card + mobile;
  const remaining = total - paid;

  const remainingEl = document.getElementById('splitRemaining');
  const confirmBtn = document.getElementById('confirmSplitBtn');

  remainingEl.textContent = remaining.toFixed(2);

  if (Math.abs(remaining) < 0.1) { // Floating point tolerance
    remainingEl.style.color = 'green';
    confirmBtn.disabled = false;
    remainingEl.textContent = "0.00 (Ready)";
  } else {
    remainingEl.style.color = 'red';
    confirmBtn.disabled = true;
  }
}

async function confirmSplitPayment() {
  const cash = parseFloat(document.getElementById('splitCash').value) || 0;
  const card = parseFloat(document.getElementById('splitCard').value) || 0;
  const mobile = parseFloat(document.getElementById('splitMobile').value) || 0;

  const splits = [];
  if (cash > 0) splits.push({ method: 'cash', amount: cash });
  if (card > 0) splits.push({ method: 'card', amount: card });
  if (mobile > 0) splits.push({ method: 'mobile', amount: mobile });

  if (splits.length === 0) return alert("No payments entered");

  const confirmBtn = document.getElementById('confirmSplitBtn');
  if (confirmBtn) confirmBtn.disabled = true;

  window.currentSplitPayments = splits;

  try {
    await processSale('split');
    document.getElementById('splitPaymentModal').style.display = 'none';
  } catch (e) {
    console.error(e);
  } finally {
    if (confirmBtn) confirmBtn.disabled = false;
  }
}




// ===================== TIMER LOGIC =====================

function toggleItemTimer(index) {
  const item = cart[index];
  if (!item) return;

  if (item.isRunning) {
    // STOP
    const now = Date.now();
    const elapsed = now - item.lastStartTime;
    item.accumulatedTime = (item.accumulatedTime || 0) + elapsed;
    item.isRunning = false;
    item.lastStartTime = null;

    // Update Quantity based on hours
    // accumulatedTime is in ms. 1 hour = 3600000 ms
    const hours = item.accumulatedTime / 3600000;
    // Update qty. Use at least 2 decimals.
    item.qty = parseFloat(hours.toFixed(4)); // Store with precision
    if (item.qty === 0) item.qty = 0.01; // Minimum charge if stopped immediately? Optional.

  } else {
    // START
    item.isRunning = true;
    item.lastStartTime = Date.now();
    if (item.accumulatedTime === undefined) item.accumulatedTime = 0;
  }

  updateCartSummary();
}

function updateLiveTimers() {
  cart.forEach((item, index) => {
    if (item.isRunning) {
      const el = document.getElementById(`timer-${index}`);
      if (el) {
        const currentElapsed = (Date.now() - item.lastStartTime);
        const total = (item.accumulatedTime || 0) + currentElapsed;
        el.textContent = formatDuration(total);
      }
    }
  });
}

function formatDuration(ms) {
  if (!ms) ms = 0;
  const totalSeconds = Math.floor(ms / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// Start the live update interval
setInterval(updateLiveTimers, 1000);

// Initialize UI state logic
document.addEventListener('DOMContentLoaded', () => {
  // Ensure default state is applied
  try {
    updateCartSummary();
  } catch (e) {
    console.warn("updateCartSummary not ready yet", e);
  }
});

function showLoading() {
  const overlay = document.getElementById('loadingOverlay');
  if (overlay) overlay.style.display = 'flex';
}

function hideLoading() {
  const overlay = document.getElementById('loadingOverlay');
  if (overlay) overlay.style.display = 'none';
}