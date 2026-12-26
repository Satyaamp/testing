/* =============================================================
   DHAN₹EKHA — GLOBAL QUICK SEARCH (Date + Text -> CR / DR)
   Responsive Tabular View + Canvas JPG Download & Web Share
============================================================= */
import { apiRequest, showToast } from "./api.js";

const qsState = {
  open: false,
  date: "",
  month: "", // YYYY-MM when filtering a whole month
  search: "",
  type: "all", // all | income | expense
  transactions: [],
  summary: { totalIncome: 0, totalExpense: 0, net: 0, incomeCount: 0, expenseCount: 0, totalCount: 0 },
  total: 0,
  loading: false,
  timer: null,
  reqSeq: 0
};

function getIstDateStr(offsetDays = 0) {
  const base = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(base);
  const y = parts.find(p => p.type === "year")?.value;
  const m = parts.find(p => p.type === "month")?.value;
  const d = parts.find(p => p.type === "day")?.value;
  return `${y}-${m}-${d}`;
}

function fmtINR(val, withSign = false) {
  const n = Number(val || 0);
  const abs = Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  if (!withSign) return `₹${abs}`;
  return `${n >= 0 ? "+" : "−"}₹${abs}`;
}

function fmtShortDate(dateVal) {
  if (!dateVal) return "-";
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function injectNavbarButton() {
  const navActions = document.querySelector(".navbar .nav-actions");
  if (!navActions || document.getElementById("drQuickSearchBtn")) return;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "drQuickSearchBtn";
  btn.className = "dr-search-btn";
  btn.title = "Quick Search CR/DR (Ctrl+K)";
  btn.setAttribute("aria-label", "Quick Search transactions");
  btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7.5"/><line x1="20" y1="20" x2="16.5" y2="16.5"/></svg>`;
  btn.addEventListener("click", openQuickSearch);

  const privacyBtn = navActions.querySelector(".dr-privacy-btn");
  if (privacyBtn) {
    navActions.insertBefore(btn, privacyBtn);
  } else {
    navActions.prepend(btn);
  }
}

function ensureModal() {
  let backdrop = document.getElementById("dr-qs-backdrop");
  if (backdrop) return backdrop;

  backdrop = document.createElement("div");
  backdrop.id = "dr-qs-backdrop";
  backdrop.innerHTML = `
    <div class="dr-qs-modal" role="dialog" aria-modal="true" aria-label="Quick Transaction Search">
      <div class="dr-qs-head">
        <div class="dr-qs-input-wrap">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7.5"/><line x1="20" y1="20" x2="16.5" y2="16.5"/></svg>
          <input type="text" id="drQsInput" placeholder="Search category, description, source, or amount..." autocomplete="off" />
          <button type="button" id="drQsClearBtn" class="dr-qs-clear-btn" aria-label="Clear search">×</button>
        </div>
        <span class="dr-qs-kbd">Ctrl K</span>
        <button type="button" id="drQsCloseBtn" class="dr-qs-close" aria-label="Close search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>

      <div class="dr-qs-controls">
        <div class="dr-qs-date-group">
          <button type="button" class="dr-qs-chip" data-qs-date="today">Today</button>
          <button type="button" class="dr-qs-chip" data-qs-date="yesterday">Yesterday</button>
          <button type="button" class="dr-qs-chip" data-qs-date="all">All Dates</button>
          <input type="date" id="drQsDate" aria-label="Pick exact date" title="Exact date (DD-MM-YYYY)" />
          <input type="month" id="drQsMonth" aria-label="Pick month and year" title="Whole month (MM-YYYY)" />
        </div>
        <div class="dr-qs-type-group">
          <button type="button" class="dr-qs-chip active" data-qs-type="all">All</button>
          <button type="button" class="dr-qs-chip type-cr" data-qs-type="income">CR</button>
          <button type="button" class="dr-qs-chip type-dr" data-qs-type="expense">DR</button>
        </div>
      </div>

      <div class="dr-qs-summary">
        <div class="dr-qs-kpi cr">
          <span class="dr-qs-kpi-label">Total CR</span>
          <span class="dr-qs-kpi-val" id="drQsSumCr">₹0</span>
        </div>
        <div class="dr-qs-kpi dr">
          <span class="dr-qs-kpi-label">Total DR</span>
          <span class="dr-qs-kpi-val" id="drQsSumDr">₹0</span>
        </div>
        <div class="dr-qs-kpi net">
          <span class="dr-qs-kpi-label" id="drQsNetLabel">Net • 0 Txns</span>
          <span class="dr-qs-kpi-val" id="drQsSumNet">₹0</span>
        </div>
      </div>

      <div class="dr-qs-body" id="drQsBody"></div>

      <div class="dr-qs-share-panel" id="drQsSharePanel">
        <div class="dr-qs-share-row">
          <span class="dr-qs-share-label">🔗 Create Read-Only View Link (snapshot)</span>
          <div class="dr-qs-share-controls">
            <select id="drQsExpirySelect" class="dr-qs-expiry-select" aria-label="Link expiry">
              <option value="1h">Expires in 1 Hour</option>
              <option value="24h">Expires in 24 Hours</option>
              <option value="7d" selected>Expires in 7 Days</option>
              <option value="30d">Expires in 30 Days</option>
              <option value="never">Never Expires</option>
            </select>
            <button type="button" id="drQsGenLinkBtn" class="dr-qs-foot-btn share">Generate Link</button>
            <button type="button" id="drQsShareCloseBtn" class="dr-qs-share-close" aria-label="Close share panel">×</button>
          </div>
        </div>
        <div class="dr-qs-share-url-row" id="drQsShareResult" style="display:none;">
          <input type="text" id="drQsShareUrl" class="dr-qs-share-url" readonly />
          <button type="button" id="drQsCopyLinkBtn" class="dr-qs-foot-btn">Copy</button>
          <a id="drQsOpenSharedBtn" class="dr-qs-foot-btn" target="_blank" rel="noopener">Open</a>
          <button type="button" id="drQsNativeShareBtn" class="dr-qs-foot-btn share">Share</button>
        </div>
        <div class="dr-qs-share-row">
          <span id="drQsShareMeta" style="font-size:0.72rem; color:#94a3b8;">Anyone with this link can view (no login needed).</span>
          <a href="/profile?tab=shared" class="dr-qs-manage-link">Manage all in Profile →</a>
        </div>
      </div>

      <div class="dr-qs-foot">
        <span class="dr-qs-count-note" id="drQsCountNote">0 entries</span>
        <div class="dr-qs-foot-actions">
          <button type="button" id="drQsShareToggleBtn" class="dr-qs-foot-btn share" disabled>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
            Share Link
          </button>
          <a id="drQsOpenMonthly" class="dr-qs-foot-btn" href="/monthly">Open in Monthly →</a>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const input = backdrop.querySelector("#drQsInput");
  const clearBtn = backdrop.querySelector("#drQsClearBtn");
  const dateInput = backdrop.querySelector("#drQsDate");
  const monthInput = backdrop.querySelector("#drQsMonth");

  backdrop.querySelector("#drQsCloseBtn").addEventListener("click", closeQuickSearch);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeQuickSearch();
  });

  input.addEventListener("input", () => {
    qsState.search = input.value;
    clearBtn.classList.toggle("visible", !!input.value.trim());
    clearTimeout(qsState.timer);
    qsState.timer = setTimeout(fetchQuickResults, 250);
  });

  clearBtn.addEventListener("click", () => {
    input.value = "";
    qsState.search = "";
    clearBtn.classList.remove("visible");
    input.focus();
    fetchQuickResults();
  });

  dateInput.addEventListener("change", () => {
    qsState.date = dateInput.value || "";
    if (qsState.date) {
      qsState.month = "";
      if (monthInput) monthInput.value = "";
    }
    syncActiveChips();
    fetchQuickResults();
  });

  monthInput.addEventListener("change", () => {
    qsState.month = monthInput.value || "";
    if (qsState.month) {
      qsState.date = "";
      dateInput.value = "";
    }
    syncActiveChips();
    fetchQuickResults();
  });

  backdrop.querySelectorAll("[data-qs-date]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.qsDate;
      if (mode === "today") qsState.date = getIstDateStr(0);
      else if (mode === "yesterday") qsState.date = getIstDateStr(-1);
      else qsState.date = "";
      qsState.month = "";
      dateInput.value = qsState.date;
      monthInput.value = "";
      syncActiveChips();
      fetchQuickResults();
    });
  });

  backdrop.querySelectorAll("[data-qs-type]").forEach((btn) => {
    btn.addEventListener("click", () => {
      qsState.type = btn.dataset.qsType;
      syncActiveChips();
      fetchQuickResults();
    });
  });

  // Share Link Panel wiring
  const sharePanel = backdrop.querySelector("#drQsSharePanel");
  const shareToggleBtn = backdrop.querySelector("#drQsShareToggleBtn");
  const genBtn = backdrop.querySelector("#drQsGenLinkBtn");
  const expirySelect = backdrop.querySelector("#drQsExpirySelect");
  const resultRow = backdrop.querySelector("#drQsShareResult");
  const urlInput = backdrop.querySelector("#drQsShareUrl");
  const copyBtn = backdrop.querySelector("#drQsCopyLinkBtn");
  const openBtn = backdrop.querySelector("#drQsOpenSharedBtn");
  const nativeShareBtn = backdrop.querySelector("#drQsNativeShareBtn");
  const shareMeta = backdrop.querySelector("#drQsShareMeta");

  shareToggleBtn.addEventListener("click", () => {
    sharePanel.classList.toggle("open");
    if (sharePanel.classList.contains("open")) {
      resultRow.style.display = "none";
      shareMeta.textContent = "Anyone with this link can view (no login needed).";
    }
  });
  backdrop.querySelector("#drQsShareCloseBtn").addEventListener("click", () => {
    sharePanel.classList.remove("open");
  });

  genBtn.addEventListener("click", async () => {
    const expiryOption = expirySelect.value || "7d";
    const payload = {
      type: qsState.type,
      search: qsState.search.trim(),
      expiryOption
    };
    if (qsState.date) {
      payload.date = qsState.date;
    } else if (qsState.month && /^\d{4}-\d{2}$/.test(qsState.month)) {
      const [y, m] = qsState.month.split("-");
      payload.year = Number(y);
      payload.month = Number(m);
    }

    genBtn.disabled = true;
    genBtn.textContent = "Creating...";
    try {
      const res = await apiRequest("/share", "POST", payload, { skipLoader: true });
      const data = res?.data;
      if (!data?.path) throw new Error("Could not generate share link.");
      const fullUrl = `${window.location.origin}${data.path}`;
      urlInput.value = fullUrl;
      openBtn.href = fullUrl;
      resultRow.style.display = "flex";
      const expText = data.expiresAt
        ? `Expires ${new Date(data.expiresAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true })} IST`
        : "Never expires (revoke anytime in Profile)";
      shareMeta.textContent = `✓ Link ready • ${expText}`;
      showToast("Share link created!", "success");
    } catch (err) {
      showToast(err.message || "Could not create share link", "error");
    } finally {
      genBtn.disabled = false;
      genBtn.textContent = "Generate Link";
    }
  });

  copyBtn.addEventListener("click", async () => {
    if (!urlInput.value) return;
    try {
      await navigator.clipboard.writeText(urlInput.value);
      showToast("Link copied to clipboard!", "success");
    } catch {
      urlInput.select();
      document.execCommand("copy");
      showToast("Link copied!", "success");
    }
  });

  nativeShareBtn.addEventListener("click", async () => {
    const link = urlInput.value;
    if (!link) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Dhan₹ekha Shared Statement",
          text: "View this read-only Dhan₹ekha transaction snapshot:",
          url: link
        });
        return;
      } catch (e) {
        if (e?.name === "AbortError") return;
      }
    }
    copyBtn.click();
  });

  return backdrop;
}

function syncActiveChips() {
  const backdrop = document.getElementById("dr-qs-backdrop");
  if (!backdrop) return;
  const today = getIstDateStr(0);
  const yesterday = getIstDateStr(-1);

  backdrop.querySelectorAll("[data-qs-date]").forEach((btn) => {
    const mode = btn.dataset.qsDate;
    const isActive = !qsState.month && (
      (mode === "today" && qsState.date === today)
      || (mode === "yesterday" && qsState.date === yesterday)
      || (mode === "all" && !qsState.date)
    );
    btn.classList.toggle("active", isActive);
  });

  backdrop.querySelectorAll("[data-qs-type]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.qsType === qsState.type);
  });

  const dateInput = backdrop.querySelector("#drQsDate");
  const monthInput = backdrop.querySelector("#drQsMonth");
  if (dateInput) dateInput.classList.toggle("active", Boolean(qsState.date));
  if (monthInput) monthInput.classList.toggle("active", Boolean(qsState.month));

  const openMonthly = backdrop.querySelector("#drQsOpenMonthly");
  if (openMonthly) {
    if (qsState.date && /^\d{4}-\d{2}-\d{2}$/.test(qsState.date)) {
      const [y, m, d] = qsState.date.split("-");
      openMonthly.href = `/monthly?year=${y}&month=${m}&day=${d}`;
    } else if (qsState.month && /^\d{4}-\d{2}$/.test(qsState.month)) {
      const [y, m] = qsState.month.split("-");
      openMonthly.href = `/monthly?year=${y}&month=${m}`;
    } else {
      openMonthly.href = "/monthly";
    }
  }
}

async function fetchQuickResults() {
  const body = document.getElementById("drQsBody");
  if (!body) return;

  const mySeq = ++qsState.reqSeq;
  qsState.loading = true;
  const shareToggle = document.getElementById("drQsShareToggleBtn");
  const sharePanel = document.getElementById("drQsSharePanel");
  if (shareToggle) shareToggle.disabled = true;
  if (sharePanel) sharePanel.classList.remove("open");
  body.innerHTML = `<div class="dr-qs-state"><div class="dr-qs-spinner"></div>Loading transactions...</div>`;

  const params = new URLSearchParams({
    page: "1",
    limit: "100",
    type: qsState.type,
    sortBy: "date",
    sortOrder: "desc"
  });
  if (qsState.date) {
    params.set("date", qsState.date);
  } else if (qsState.month && /^\d{4}-\d{2}$/.test(qsState.month)) {
    const [y, m] = qsState.month.split("-");
    params.set("year", y);
    params.set("month", m);
    params.set("limit", "250");
  }
  if (qsState.search.trim()) params.set("search", qsState.search.trim());

  try {
    const res = await apiRequest(`/expenses/transactions/paginated?${params.toString()}`, "GET", null, { skipLoader: true });
    if (mySeq !== qsState.reqSeq) return; // stale response

    const payload = res?.data || res || {};
    const txns = Array.isArray(payload.transactions) ? payload.transactions : [];
    qsState.transactions = txns;
    qsState.total = payload.pagination?.total ?? txns.length;

    if (payload.filteredSummary) {
      qsState.summary = payload.filteredSummary;
    } else {
      const totalIncome = txns.filter(t => t.type === "income").reduce((s, t) => s + Number(t.amount || 0), 0);
      const totalExpense = txns.filter(t => t.type === "expense").reduce((s, t) => s + Number(t.amount || 0), 0);
      qsState.summary = {
        totalIncome,
        totalExpense,
        net: totalIncome - totalExpense,
        incomeCount: txns.filter(t => t.type === "income").length,
        expenseCount: txns.filter(t => t.type === "expense").length,
        totalCount: txns.length
      };
    }

    renderResults();
  } catch (err) {
    if (mySeq !== qsState.reqSeq) return;
    body.innerHTML = `<div class="dr-qs-state"><strong>Could not load transactions</strong>${escapeHtml(err.message || "Please try again.")}</div>`;
  } finally {
    if (mySeq === qsState.reqSeq) {
      qsState.loading = false;
      const st = document.getElementById("drQsShareToggleBtn");
      if (st) st.disabled = qsState.transactions.length === 0;
    }
  }
}

function goToTransactionMonth(txn) {
  let y = txn?.year;
  let m = txn?.month;
  let d = null;
  if (txn?.date) {
    const dt = new Date(txn.date);
    if (!isNaN(dt.getTime())) {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).formatToParts(dt);
      if (!y) y = parts.find(p => p.type === "year")?.value;
      if (!m) m = parts.find(p => p.type === "month")?.value;
      d = parts.find(p => p.type === "day")?.value;
    }
  }
  closeQuickSearch();
  if (y && m) {
    const dayParam = d ? `&day=${String(d).padStart(2, "0")}` : "";
    window.location.href = `/monthly?year=${y}&month=${String(m).padStart(2, "0")}${dayParam}`;
  } else {
    window.location.href = "/monthly";
  }
}

function renderResults() {
  const body = document.getElementById("drQsBody");
  const crEl = document.getElementById("drQsSumCr");
  const drEl = document.getElementById("drQsSumDr");
  const netEl = document.getElementById("drQsSumNet");
  const netLbl = document.getElementById("drQsNetLabel");
  const countNote = document.getElementById("drQsCountNote");
  if (!body) return;

  const s = qsState.summary;
  if (crEl) crEl.textContent = `+${fmtINR(s.totalIncome)}`;
  if (drEl) drEl.textContent = `−${fmtINR(s.totalExpense)}`;
  if (netEl) {
    netEl.textContent = fmtINR(s.net, true);
    netEl.style.color = s.net >= 0 ? "#34d399" : "#fb7185";
  }
  if (netLbl) netLbl.textContent = `Net • ${s.totalCount} ${s.totalCount === 1 ? "Txn" : "Txns"}`;
  if (countNote) {
    countNote.textContent = qsState.total > qsState.transactions.length
      ? `Showing ${qsState.transactions.length} of ${qsState.total} entries`
      : `${qsState.total} ${qsState.total === 1 ? "entry" : "entries"}`;
  }

  if (qsState.transactions.length === 0) {
    body.innerHTML = `<div class="dr-qs-state"><strong>No transactions found</strong>Try another date, switch to All Dates, or clear your search text.</div>`;
    return;
  }

  const tableRows = qsState.transactions.map((t, idx) => {
    const isCr = t.type === "income";
    const label = isCr ? (t.source || "Income") : (t.category || "Expense");
    const desc = isCr ? "Income received" : (t.description && t.description !== "-" ? t.description : "—");
    return `
      <tr data-qs-idx="${idx}" title="Open in Monthly">
        <td class="date">${escapeHtml(fmtShortDate(t.date))}</td>
        <td><span class="dr-qs-badge ${isCr ? "cr" : "dr"}">${isCr ? "CR" : "DR"}</span></td>
        <td><strong>${escapeHtml(label)}</strong></td>
        <td class="desc" title="${escapeHtml(desc)}">${escapeHtml(desc)}</td>
        <td class="num amt ${isCr ? "cr" : "dr"}">${isCr ? "+" : "−"}${escapeHtml(fmtINR(t.amount))}</td>
      </tr>
    `;
  }).join("");

  const mobileCards = qsState.transactions.map((t, idx) => {
    const isCr = t.type === "income";
    const label = isCr ? (t.source || "Income") : (t.category || "Expense");
    const desc = isCr ? "Income received" : (t.description && t.description !== "-" ? t.description : "—");
    return `
      <div class="dr-qs-card" data-qs-idx="${idx}">
        <div class="dr-qs-card-top">
          <span class="dr-qs-badge ${isCr ? "cr" : "dr"}">${isCr ? "CR" : "DR"}</span>
          <span class="dr-qs-card-cat">${escapeHtml(label)}</span>
        </div>
        <div class="dr-qs-card-amt ${isCr ? "cr" : "dr"}">${isCr ? "+" : "−"}${escapeHtml(fmtINR(t.amount))}</div>
        <div class="dr-qs-card-desc">${escapeHtml(desc)}</div>
        <div class="dr-qs-card-date">${escapeHtml(fmtShortDate(t.date))}</div>
      </div>
    `;
  }).join("");

  body.innerHTML = `
    <table class="dr-qs-table" aria-label="Search results table">
      <thead>
        <tr>
          <th>Date</th>
          <th>Type</th>
          <th>Category / Source</th>
          <th>Description</th>
          <th class="num">Amount</th>
        </tr>
      </thead>
      <tbody>${tableRows}</tbody>
    </table>
    <div class="dr-qs-cards">${mobileCards}</div>
  `;

  body.querySelectorAll("[data-qs-idx]").forEach((el) => {
    el.addEventListener("click", () => {
      const txn = qsState.transactions[Number(el.dataset.qsIdx)];
      if (txn) goToTransactionMonth(txn);
    });
  });
}

export function openQuickSearch(initialDate = null) {
  const backdrop = ensureModal();
  const dateInput = backdrop.querySelector("#drQsDate");
  const input = backdrop.querySelector("#drQsInput");
  const clearBtn = backdrop.querySelector("#drQsClearBtn");

  const explicitDate = typeof initialDate === "string" ? initialDate : null;
  if (!qsState.open) {
    qsState.date = explicitDate !== null ? explicitDate : (qsState.date || getIstDateStr(0));
  }
  dateInput.value = qsState.date;
  input.value = qsState.search;
  clearBtn.classList.toggle("visible", !!qsState.search.trim());
  syncActiveChips();

  qsState.open = true;
  backdrop.classList.add("open");
  document.body.style.overflow = "hidden";
  fetchQuickResults();
  setTimeout(() => input.focus(), 60);
}

export function closeQuickSearch() {
  const backdrop = document.getElementById("dr-qs-backdrop");
  if (!backdrop) return;
  qsState.open = false;
  backdrop.classList.remove("open");
  document.body.style.overflow = "";
}

window.openQuickSearch = openQuickSearch;
window.closeQuickSearch = closeQuickSearch;

// Keyboard shortcuts: Ctrl/Cmd+K or "/" opens; Escape closes
document.addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && key === "k") {
    e.preventDefault();
    if (qsState.open) closeQuickSearch();
    else openQuickSearch();
    return;
  }
  if (key === "escape" && qsState.open) {
    e.preventDefault();
    closeQuickSearch();
    return;
  }
  if (key === "/" && !qsState.open && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const tag = (document.activeElement?.tagName || "").toLowerCase();
    if (tag !== "input" && tag !== "textarea" && tag !== "select" && !document.activeElement?.isContentEditable) {
      e.preventDefault();
      openQuickSearch();
    }
  }
});

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", injectNavbarButton);
} else {
  injectNavbarButton();
}
