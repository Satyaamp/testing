import { apiRequest, notifyActivityEvent, showUndoToast, showConfirmModal } from "./api.js";
import { resetAttachmentPicker, resolveAttachmentBeforeSave } from "./expenseAttachment.js?v=1.1";


/* ===============================
   GLOBAL ELEMENTS
================================ */
const mobileDayScroll = document.getElementById("mobile-day-scroll");
const mobileListContainer = document.getElementById("mobile-transaction-list");
const mobileMonthText = document.getElementById("mobileMonthText");
const pageMonthTitle = document.getElementById("pageMonthTitle");
const calendarViewMonthTitle = document.getElementById("calendarViewMonthTitle");
const backToTopBtn = document.getElementById("backToTopBtn");
const histogramSort = document.getElementById("histogramSort");
const prevMonthBtn = document.getElementById("prevMonthBtn");
const nextMonthBtn = document.getElementById("nextMonthBtn");
const monthSelectModal = document.getElementById("monthSelectModal");
const modalYearDisplay = document.getElementById("modalYearDisplay");
const modalMonthGrid = document.getElementById("modalMonthGrid");
const monthTxCount = document.getElementById("monthTxCount");
const monthTxCountMobile = document.getElementById("monthTxCountMobile");
const downloadPdfBtn = document.getElementById("downloadPdfBtn");
const emailStatementBtn = document.getElementById("emailStatementBtn");
const emailStatementModal = document.getElementById("emailStatementModal");
const emailStatementPeriod = document.getElementById("emailStatementPeriod");
const emailStatementRecipient = document.getElementById("emailStatementRecipient");
const emailStatementCloseBtn = document.getElementById("emailStatementCloseBtn");
const emailStatementCancelBtn = document.getElementById("emailStatementCancelBtn");
const emailStatementSendBtn = document.getElementById("emailStatementSendBtn");
let cachedStatementUser = null;
let isSendingStatementEmail = false;

let currentMonthExpenses = [];
let currentMonthIncomes = [];
let currentMonthCategories = [];
let currentMonthBudgetSummary = { totalBudget: 0, totalBudgetSpent: 0, totalBudgetRemaining: 0 };
let allUserCategoryItems = [];
let dailyChart = null;
let cumulativeChart = null;
let categoryPieChart = null;
let categoryBudgetChart = null;
let activeCategoryView = "bars";
let categoryGraphFilter = "all";
let bulkBudgetScope = "default";
let currentSlide = 0;
let modalCurrentYear = new Date().getFullYear();
let currentMonth = "";
let currentMonthBalance = 0;

/* ===============================
   SOFT AUDIT LOCK STATE (Current + 2 Prev Months Editable)
================================ */
let auditStateLoaded = false;
let auditLockEnabled = true;
let auditTempUnlockedMonth = null;
let auditTempUnlockedUntil = null;
let auditIsDemo = false;
let auditCountdownTimer = null;

function getCurrentISTYearMonth() {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit"
    }).formatToParts(new Date());
    const map = {};
    parts.forEach(p => { map[p.type] = p.value; });
    return { year: parseInt(map.year, 10), month: parseInt(map.month, 10) };
  } catch (_) {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }
}

function isMonthOlderThanAuditWindow(year, month) {
  const ist = getCurrentISTYearMonth();
  const currentIdx = ist.year * 12 + ist.month;
  const targetIdx = parseInt(year, 10) * 12 + parseInt(month, 10);
  if (isNaN(targetIdx)) return false;
  return targetIdx < (currentIdx - 2);
}

function isTempUnlockActive(year, month) {
  if (!auditTempUnlockedUntil || auditTempUnlockedUntil <= Date.now()) return false;
  if (!year || !month) return false;
  const targetKey = `${parseInt(year, 10)}-${String(parseInt(month, 10)).padStart(2, "0")}`;
  return auditTempUnlockedMonth === targetKey;
}

function isActiveMonthLocked() {
  if (!currentMonth || auditIsDemo || !auditLockEnabled) return false;
  const [y, m] = currentMonth.split("-");
  if (!isMonthOlderThanAuditWindow(y, m)) return false;
  return !isTempUnlockActive(y, m);
}

async function ensureAuditStateLoaded() {
  if (auditStateLoaded) return;
  auditStateLoaded = true;
  try {
    const userRes = await apiRequest("/auth/me", "GET", null, { skipLoader: true });
    if (userRes && userRes.data) {
      auditIsDemo = userRes.data.isDemo === true || userRes.data.email === "demouser@mail.com";
      auditLockEnabled = userRes.data.auditLockEnabled !== false;
      auditTempUnlockedMonth = userRes.data.auditTempUnlockedMonth || null;
      auditTempUnlockedUntil = userRes.data.auditTempUnlockedUntil
        ? new Date(userRes.data.auditTempUnlockedUntil).getTime()
        : null;
    }
  } catch (_) {
    // Keep safe defaults
  }
}

function refreshAuditViews() {
  renderAuditStatusBadge();
  const activeDateStr = document.querySelector(".calendar-day.selected")?.dataset.date;
  if (activeDateStr) {
    const cell = document.querySelector(`.calendar-day[data-date="${activeDateStr}"]`);
    if (cell) selectDate(activeDateStr, cell);
    if (typeof renderMobileTransactions === "function") renderMobileTransactions(activeDateStr);
  } else {
    const activeBubble = document.querySelector(".day-bubble.active");
    if (activeBubble && currentMonth) {
      const d = String(activeBubble.dataset.day || "1").padStart(2, "0");
      renderMobileTransactions(`${currentMonth}-${d}`);
    }
  }
}

function formatMmSs(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = String(Math.floor(totalSec / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function fmtAuditMonthLabel(monthKey) {
  const [y, m] = String(monthKey || "").split("-").map(Number);
  if (!y || !m) return monthKey || "Month";
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function getAuditMonthUrl(monthKey) {
  const [y, m] = String(monthKey || "").split("-");
  return y && m ? `/monthly?year=${y}&month=${String(m).padStart(2, "0")}` : "/monthly";
}

function fmtIstExpiry(ms) {
  return new Date(ms).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true
  }).toUpperCase();
}

let lastAuditNotifyTick = 0;
function updateAuditCountdownNotification(monthKey, untilMs) {
  if (!monthKey || !untilMs || auditIsDemo) return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted" || !("serviceWorker" in navigator)) return;

  const remaining = untilMs - Date.now();
  if (remaining <= 0) return;

  const monthLabel = fmtAuditMonthLabel(monthKey);
  const url = getAuditMonthUrl(monthKey);
  const timeLeft = formatMmSs(remaining);
  const expiresIst = fmtIstExpiry(untilMs);

  navigator.serviceWorker.ready.then((reg) => {
    reg.showNotification(`🔓 Edit & Delete Unlocked • ${monthLabel}`, {
      body: `${timeLeft} left • Auto-locks at ${expiresIst} IST. Tap to open ${monthLabel}.`,
      icon: "/assets/icons/icon-192.png",
      badge: "/assets/icons/icon-72.png",
      tag: "dr-audit-lock",
      silent: true,
      renotify: false,
      requireInteraction: true,
      data: { action: "audit_unlocked", url, monthKey }
    }).catch(() => { });
  }).catch(() => { });
}

function startAuditCountdown() {
  if (auditCountdownTimer) clearInterval(auditCountdownTimer);
  if (!auditTempUnlockedMonth || !auditTempUnlockedUntil || auditTempUnlockedUntil <= Date.now()) return;

  lastAuditNotifyTick = Date.now();
  auditCountdownTimer = setInterval(() => {
    if (!auditTempUnlockedUntil || auditTempUnlockedUntil <= Date.now()) {
      clearInterval(auditCountdownTimer);
      auditCountdownTimer = null;
      auditTempUnlockedMonth = null;
      auditTempUnlockedUntil = null;
      refreshAuditViews();
      return;
    }
    const timerEl = document.getElementById("auditCountdownText");
    const [y, m] = (currentMonth || "").split("-");
    if (timerEl && isTempUnlockActive(y, m)) {
      timerEl.textContent = formatMmSs(auditTempUnlockedUntil - Date.now());
    }
    // Silently refresh live countdown in the OS push notification every 10 seconds (no sound/buzz)
    if (Date.now() - lastAuditNotifyTick >= 10000) {
      lastAuditNotifyTick = Date.now();
      updateAuditCountdownNotification(auditTempUnlockedMonth, auditTempUnlockedUntil);
    }
  }, 1000);
}

function ensureUnlockModalStyles() {
  if (document.getElementById("dr-unlock-modal-styles")) return;
  const style = document.createElement("style");
  style.id = "dr-unlock-modal-styles";
  style.textContent = `
    #dr-unlock-backdrop {
      position: fixed;
      inset: 0;
      z-index: 999998;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
      background: rgba(3, 6, 14, 0.8);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      opacity: 0;
      transition: opacity 0.22s ease;
    }
    .dr-unlock-card {
      position: relative;
      width: 100%;
      max-width: 448px;
      padding: 30px 26px 22px;
      border-radius: 26px;
      background:
        radial-gradient(ellipse 68% 48% at 50% 0%, rgba(16, 185, 129, 0.14), transparent 72%),
        radial-gradient(ellipse 50% 42% at 88% 10%, rgba(6, 182, 212, 0.1), transparent 70%),
        linear-gradient(165deg, rgba(13, 21, 44, 0.98), rgba(7, 12, 28, 0.99));
      border: 1px solid rgba(99, 148, 255, 0.28);
      box-shadow: 0 30px 80px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.08);
      text-align: center;
      color: #f8fafc;
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      transform: scale(0.94) translateY(14px);
      transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .dr-unlock-close {
      position: absolute;
      top: 16px;
      right: 16px;
      width: 32px;
      height: 32px;
      border-radius: 10px;
      border: none;
      background: transparent;
      color: rgba(148, 163, 184, 0.75);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 0.18s ease, color 0.18s ease;
    }
    .dr-unlock-close:hover {
      background: rgba(255, 255, 255, 0.08);
      color: #f8fafc;
    }
    .dr-unlock-hero-wrap {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 18px;
    }
    .dr-unlock-hero-rays {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .dr-unlock-icon-box {
      position: relative;
      width: 72px;
      height: 72px;
      border-radius: 20px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: linear-gradient(145deg, rgba(16, 185, 129, 0.18), rgba(6, 182, 212, 0.12));
      border: 1.5px solid rgba(52, 211, 153, 0.65);
      box-shadow: 0 0 28px rgba(16, 185, 129, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.12);
      color: #f1f5f9;
    }
    .dr-unlock-lock-badge {
      position: absolute;
      right: -8px;
      bottom: -8px;
      width: 28px;
      height: 28px;
      border-radius: 9px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #0a1426;
      border: 1.5px solid #0a1426;
      color: #34d399;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45);
    }
    .dr-unlock-title {
      margin: 0 0 8px;
      font-size: 1.48rem;
      font-weight: 800;
      letter-spacing: -0.02em;
      line-height: 1.25;
      color: #f8fafc;
    }
    .dr-unlock-title span {
      background: linear-gradient(135deg, #34d399, #2dd4bf);
      -webkit-background-clip: text;
      background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .dr-unlock-subtitle {
      margin: 0 0 20px;
      font-size: 0.94rem;
      color: #cbd5e1;
      line-height: 1.45;
    }
    .dr-unlock-meta {
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 13px 16px;
      margin-bottom: 22px;
      border-radius: 16px;
      background: rgba(15, 23, 42, 0.65);
      border: 1px solid rgba(148, 163, 184, 0.2);
      text-align: left;
    }
    .dr-unlock-meta-ico {
      display: flex;
      align-items: center;
      justify-content: center;
      color: #e2e8f0;
      flex-shrink: 0;
    }
    .dr-unlock-meta-div {
      width: 1px;
      height: 30px;
      background: rgba(148, 163, 184, 0.25);
      flex-shrink: 0;
    }
    .dr-unlock-meta-label {
      display: block;
      font-size: 0.72rem;
      font-weight: 600;
      color: #94a3b8;
      margin-bottom: 2px;
    }
    .dr-unlock-meta-val {
      display: block;
      font-size: 0.95rem;
      font-weight: 800;
      color: #f8fafc;
    }
    .dr-unlock-actions {
      display: grid;
      grid-template-columns: 1fr 1.25fr;
      gap: 12px;
      margin-bottom: 16px;
    }
    .dr-unlock-btn-cancel,
    .dr-unlock-btn-confirm {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 12px 16px;
      border-radius: 14px;
      font-size: 0.9rem;
      font-weight: 800;
      cursor: pointer;
      white-space: nowrap;
      transition: transform 0.16s ease, box-shadow 0.18s ease, background 0.18s ease;
    }
    .dr-unlock-btn-cancel {
      border: 1px solid rgba(148, 163, 184, 0.28);
      background: rgba(15, 23, 42, 0.78);
      color: #f1f5f9;
    }
    .dr-unlock-btn-cancel:hover {
      background: rgba(30, 41, 59, 0.92);
    }
    .dr-unlock-btn-confirm {
      border: none;
      background: linear-gradient(135deg, #2ee6a6, #14d8d4);
      color: #041c1a;
      box-shadow: 0 8px 26px rgba(20, 216, 180, 0.36);
    }
    .dr-unlock-btn-confirm:hover {
      transform: translateY(-1px);
      box-shadow: 0 12px 30px rgba(20, 216, 180, 0.48);
    }
    .dr-unlock-btn-cancel:active,
    .dr-unlock-btn-confirm:active {
      transform: scale(0.97);
    }
    .dr-unlock-footer {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      font-size: 0.78rem;
      font-weight: 600;
      color: #94a3b8;
    }
    .dr-unlock-footer svg {
      color: #34d399;
      flex-shrink: 0;
    }
    @media (max-width: 440px) {
      .dr-unlock-card { padding: 26px 18px 20px; border-radius: 22px; }
      .dr-unlock-title { font-size: 1.24rem; }
      .dr-unlock-subtitle { font-size: 0.85rem; }
      .dr-unlock-meta-val { font-size: 0.86rem; }
      .dr-unlock-actions { grid-template-columns: 1fr; gap: 10px; }
      .dr-unlock-btn-cancel, .dr-unlock-btn-confirm { padding: 12px 14px; }
    }
  `;
  document.head.appendChild(style);
}

function showUnlockMonthModal(label) {
  ensureUnlockModalStyles();
  return new Promise((resolve) => {
    let backdrop = document.getElementById("dr-unlock-backdrop");
    if (!backdrop) {
      backdrop = document.createElement("div");
      backdrop.id = "dr-unlock-backdrop";
      document.body.appendChild(backdrop);
    }

    backdrop.innerHTML = `
      <div class="dr-unlock-card" role="alertdialog" aria-modal="true" aria-labelledby="drUnlockModalTitle">
        <button type="button" class="dr-unlock-close" data-action="cancel" aria-label="Close">
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>

        <div class="dr-unlock-hero-wrap">
          <div class="dr-unlock-hero-rays">
            <svg width="16" height="26" viewBox="0 0 16 26" fill="none" aria-hidden="true">
              <path d="M2 6L13 10" stroke="#34d399" stroke-width="2.4" stroke-linecap="round"/>
              <path d="M4 20L13 16" stroke="#34d399" stroke-width="2.4" stroke-linecap="round"/>
            </svg>
            <div class="dr-unlock-icon-box">
              <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden="true">
                <path d="M7.5 26.8L22.2 12.1L25.9 15.8L11.2 30.5H7.5V26.8Z" fill="#f1f5f9"/>
                <path d="M24.2 10.1L25.6 8.7C26.4 7.9 27.7 7.9 28.5 8.7L29.3 9.5C30.1 10.3 30.1 11.6 29.3 12.4L27.9 13.8L24.2 10.1Z" fill="#f1f5f9"/>
                <path d="M23 21.5H31M24.4 21.5L25 31.2C25.1 31.9 25.6 32.4 26.3 32.4H27.7C28.4 32.4 28.9 31.9 29 31.2L29.6 21.5M25.7 21.5V19.9C25.7 19.5 26 19.2 26.4 19.2H27.6C28 19.2 28.3 19.5 28.3 19.9V21.5" stroke="#f1f5f9" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
              <span class="dr-unlock-lock-badge" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M18 10h-1V7a5 5 0 0 0-9.5-2.16l1.78.93A3 3 0 0 1 15 7v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2zm-6 7.73V19a1 1 0 1 1-2 0v-1.27a1.5 1.5 0 1 1 2 0z"/>
                </svg>
              </span>
            </div>
            <svg width="16" height="26" viewBox="0 0 16 26" fill="none" aria-hidden="true">
              <path d="M14 6L3 10" stroke="#34d399" stroke-width="2.4" stroke-linecap="round"/>
              <path d="M12 20L3 16" stroke="#34d399" stroke-width="2.4" stroke-linecap="round"/>
            </svg>
          </div>
        </div>

        <h3 id="drUnlockModalTitle" class="dr-unlock-title">Unlock <span>Delete &amp; Edit</span> Options?</h3>
        <p class="dr-unlock-subtitle">These options will be unlocked for 10 minutes.</p>

        <div class="dr-unlock-meta">
          <div class="dr-unlock-meta-ico" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="16" height="16" rx="3"/>
              <line x1="7" y1="2" x2="7" y2="6"/>
              <line x1="15" y1="2" x2="15" y2="6"/>
              <line x1="3" y1="9" x2="19" y2="9"/>
              <circle cx="17.5" cy="17.5" r="4.5" fill="#0d172e"/>
              <path d="M17.5 15.6v2l1.3 1"/>
            </svg>
          </div>
          <div class="dr-unlock-meta-div"></div>
          <div>
            <span class="dr-unlock-meta-label">Valid Until</span>
            <span class="dr-unlock-meta-val">${label} • 10 Min Window</span>
          </div>
        </div>

        <div class="dr-unlock-actions">
          <button type="button" class="dr-unlock-btn-cancel" data-action="cancel">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9.5"/>
              <line x1="15" y1="9" x2="9" y2="15"/>
              <line x1="9" y1="9" x2="15" y2="15"/>
            </svg>
            Keep Locked
          </button>
          <button type="button" class="dr-unlock-btn-confirm" data-action="confirm">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M18 10h-1V7a5 5 0 0 0-9.5-2.16l1.78.93A3 3 0 0 1 15 7v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2zm-5.5 6.8V19h-1v-2.2a1.5 1.5 0 1 1 1 0z"/>
            </svg>
            Unlock for 10 Min
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="9 6 15 12 9 18"/>
            </svg>
          </button>
        </div>

        <div class="dr-unlock-footer">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2l7 3v6c0 5.05-3.41 9.74-7 11-3.59-1.26-7-5.95-7-11V5l7-3zm-1.1 13.6l4.95-4.95-1.41-1.41-3.54 3.54-1.77-1.77-1.41 1.41 3.18 3.18z"/>
          </svg>
          <span>You can re-lock anytime.</span>
        </div>
      </div>
    `;

    const card = backdrop.querySelector(".dr-unlock-card");
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey);
      backdrop.style.opacity = "0";
      if (card) card.style.transform = "scale(0.94) translateY(12px)";
      setTimeout(() => {
        backdrop.style.display = "none";
        resolve(val);
      }, 200);
    };

    const onKey = (e) => {
      if (e.key === "Escape") finish(false);
      else if (e.key === "Enter") finish(true);
    };

    backdrop.querySelectorAll('[data-action="cancel"]').forEach((btn) => {
      btn.addEventListener("click", () => finish(false));
    });
    backdrop.querySelector('[data-action="confirm"]')?.addEventListener("click", () => finish(true));
    backdrop.onclick = (e) => {
      if (e.target === backdrop) finish(false);
    };
    document.addEventListener("keydown", onKey);

    backdrop.style.display = "flex";
    requestAnimationFrame(() => {
      backdrop.style.opacity = "1";
      if (card) card.style.transform = "scale(1) translateY(0)";
    });
  });
}

window.promptAuditUnlock = async function () {
  const [y, m] = currentMonth.split("-");
  const label = new Date(Number(y), Number(m) - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const ok = await showUnlockMonthModal(label);
  if (!ok) return;
  try {
    const res = await apiRequest("/auth/audit-unlock", "POST", {
      year: Number(y),
      month: Number(m)
    });
    const ts = res?.data?.auditTempUnlockedUntil;
    auditTempUnlockedMonth = res?.data?.auditTempUnlockedMonth || `${Number(y)}-${String(Number(m)).padStart(2, "0")}`;
    auditTempUnlockedUntil = ts ? new Date(ts).getTime() : Date.now() + 10 * 60 * 1000;
    startAuditCountdown();
    refreshAuditViews();
    showToast(`${label} unlocked for 10 minutes.`, "success");
  } catch (err) {
    showToast(err.message || "Could not unlock month", "error");
  }
};

window.relockAuditNow = async function () {
  try {
    await apiRequest("/auth/audit-relock", "POST");
    auditTempUnlockedMonth = null;
    auditTempUnlockedUntil = null;
    if (auditCountdownTimer) {
      clearInterval(auditCountdownTimer);
      auditCountdownTimer = null;
    }
    refreshAuditViews();
    showToast("Edit & Delete locked again.", "success");
  } catch (err) {
    showToast(err.message || "Could not re-lock", "error");
  }
};

function renderAuditStatusBadge() {
  const isMobile = window.matchMedia("(max-width: 768px)").matches;
  const navActions = document.querySelector(".navbar .nav-actions");
  const desktopAnchor = document.getElementById("calendarViewMonthTitle")?.parentElement
    || document.querySelector("#dailyTransactionsSection h3")
    || document.getElementById("pageMonthTitle")?.parentElement;

  let bar = document.getElementById("auditStatusBar");
  const [y, m] = (currentMonth || "").split("-");
  const older = currentMonth ? isMonthOlderThanAuditWindow(y, m) : false;

  if (!older || auditIsDemo || !auditLockEnabled) {
    if (bar) {
      bar.classList.add("audit-hidden");
      bar.style.display = "none";
    }
    return;
  }

  if (!bar) {
    bar = document.createElement("div");
    bar.id = "auditStatusBar";
  }
  bar.classList.remove("audit-hidden");

  if (isMobile && navActions) {
    // Sleek compact pill inside mobile top navbar right before the privacy eye button
    if (bar.parentElement !== navActions) {
      navActions.prepend(bar);
    }
    bar.removeAttribute("style");
  } else if (desktopAnchor) {
    // Restore original desktop position right under "Daily Transactions <Month>" heading
    if (bar.previousElementSibling !== desktopAnchor) {
      desktopAnchor.insertAdjacentElement("afterend", bar);
    }
    bar.style.cssText = "display:inline-flex; align-items:center; gap:10px; margin:8px 0 14px; padding:6px 12px; border-radius:999px; font-size:0.78rem; font-weight:700; width:fit-content; max-width:100%; flex-wrap:wrap;";
  } else {
    return;
  }

  if (isTempUnlockActive(y, m)) {
    bar.classList.remove("is-locked");
    bar.style.background = "rgba(16, 185, 129, 0.16)";
    bar.style.border = "1px solid rgba(52, 211, 153, 0.45)";
    bar.style.color = "#a7f3d0";
    bar.innerHTML = isMobile
      ? `<span class="audit-countdown-label">🔓 <span id="auditCountdownText">${formatMmSs(auditTempUnlockedUntil - Date.now())}</span></span><button type="button" class="audit-pill-btn" onclick="window.relockAuditNow()" style="background:rgba(255,255,255,0.18); color:#fff; cursor:pointer;">Lock</button>`
      : `<span>🔓 Unlocked (<span id="auditCountdownText">${formatMmSs(auditTempUnlockedUntil - Date.now())}</span>)</span><button type="button" class="audit-pill-btn" onclick="window.relockAuditNow()" style="border:none; border-radius:999px; padding:3px 10px; font-size:0.72rem; font-weight:800; background:rgba(255,255,255,0.14); color:#fff; cursor:pointer;">Lock Now</button>`;
    startAuditCountdown();
  } else {
    bar.classList.add("is-locked");
    bar.style.background = "rgba(245, 158, 11, 0.16)";
    bar.style.border = "1px solid rgba(251, 191, 36, 0.45)";
    bar.style.color = "#fde68a";
    bar.innerHTML = isMobile
      ? `<button type="button" class="audit-pill-btn" onclick="window.promptAuditUnlock()">🔒 Unlock</button>`
      : `<span>🔒 Edit & Delete Locked</span><button type="button" class="audit-pill-btn" onclick="window.promptAuditUnlock()" style="border:none; border-radius:999px; padding:3px 10px; font-size:0.72rem; font-weight:800; background:linear-gradient(135deg,#10b981,#06b6d4); color:#031512; cursor:pointer;">Unlock</button>`;
  }
}

window.matchMedia("(max-width: 768px)").addEventListener("change", () => {
  if (auditStateLoaded) renderAuditStatusBadge();
});

// for mobile screen only
let currentExpensePage = 1;
const EXPENSES_PER_PAGE = 3;

// for desktop screen only
let currentSelectPage = 1;
const SELECT_PER_PAGE = 2;

let currentIncomePage = 1;
const INCOME_PER_PAGE = 1;

/* ===============================
   INIT
================================ */
const urlParams = new URLSearchParams(window.location.search);
const paramYear = urlParams.get("year");
const paramMonth = urlParams.get("month");
const paramDay = urlParams.get("day");
let pendingTargetDay = (paramDay && /^(0?[1-9]|[12]\d|3[01])$/.test(paramDay))
  ? parseInt(paramDay, 10)
  : null;

function syncMonthUrl(keepDay = false) {
  if (!currentMonth) return;
  const [y, m] = currentMonth.split("-");
  const now = new Date();
  const realKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const url = new URL(window.location.href);

  if (!keepDay) {
    url.searchParams.delete("day");
  }

  if (currentMonth === realKey) {
    url.searchParams.delete("year");
    url.searchParams.delete("month");
  } else {
    url.searchParams.set("year", y);
    url.searchParams.set("month", m);
  }

  window.history.replaceState({}, "", url.pathname + url.search + url.hash);
}

if (paramYear && paramMonth && /^\d{4}$/.test(paramYear) && /^(0?[1-9]|1[0-2])$/.test(paramMonth)) {
  currentMonth = `${paramYear}-${String(paramMonth).padStart(2, "0")}`;
} else {
  const now = new Date();
  currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}
syncMonthUrl(Boolean(pendingTargetDay));

updateMobileMonthText();
loadMonthlyData();
setupCarousel();

/* Resize Listener for Chart Responsiveness */
window.addEventListener("resize", () => {
  const [year, month] = currentMonth.split("-");
  if (currentMonthExpenses && currentMonthExpenses.length > 0) {
    renderDailyChart(currentMonthExpenses, +year, +month);
    renderCumulativeChart(currentMonthExpenses, +year, +month);
  }
  if (activeCategoryView === "graph" && currentMonthCategories && currentMonthCategories.length > 0) {
    renderCategoryBudgetGraph(currentMonthCategories);
  }
});

/* Back to Top Logic */
if (backToTopBtn) {
  window.addEventListener("scroll", () => {
    if (window.scrollY > 300) {
      backToTopBtn.classList.add("show");
    } else {
      backToTopBtn.classList.remove("show");
    }
  });

  backToTopBtn.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

/* Histogram Sort Listener */
if (histogramSort) {
  histogramSort.addEventListener("change", applyHistogramSort);
}

/* Month Navigation Buttons */
if (prevMonthBtn) prevMonthBtn.addEventListener("click", () => changeMonth(-1));
if (nextMonthBtn) nextMonthBtn.addEventListener("click", () => changeMonth(1));

/* Title Click -> Open Modal */
if (pageMonthTitle) {
  pageMonthTitle.addEventListener("click", () => {
    openMonthModal();
  });
}


function formatINR(amount) {
  return Number(amount || 0).toLocaleString("en-IN");
}

/* Transaction Count Badge Click -> Scroll to List */
if (monthTxCount) {
  monthTxCount.style.cursor = "pointer";
  monthTxCount.addEventListener("click", () => {
    const isMobile = window.innerWidth <= 768;
    const target = isMobile
      ? document.querySelector(".mobile-date-view")
      : document.querySelector(".date-wise");

    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
}

/* Download PDF Listener */
if (downloadPdfBtn) {
  downloadPdfBtn.addEventListener("click", () => downloadMonthlyReport());
}

/* Email Statement Listeners */
if (emailStatementBtn) {
  emailStatementBtn.addEventListener("click", openEmailStatementModal);
}
if (emailStatementCloseBtn) emailStatementCloseBtn.addEventListener("click", closeEmailStatementModal);
if (emailStatementCancelBtn) emailStatementCancelBtn.addEventListener("click", closeEmailStatementModal);
if (emailStatementModal) {
  emailStatementModal.addEventListener("click", (e) => {
    if (e.target === emailStatementModal && !isSendingStatementEmail) closeEmailStatementModal();
  });
}
if (emailStatementSendBtn) {
  emailStatementSendBtn.addEventListener("click", confirmSendEmailStatement);
}

/* ===============================
   LOAD MONTHLY DATA
================================ */
async function loadMonthlyData() {
  const [year, month] = currentMonth.split("-");
  await ensureAuditStateLoaded();
  renderAuditStatusBadge();

  const res = await apiRequest(
    `/expenses/summary/monthly?month=${month}&year=${year}`
  );

  const income = res.data.totalIncome || 0;
  const expense = res.data.totalExpense || 0;
  const balance = res.data.balance || 0;
  currentMonthBalance = balance;

  document.getElementById("monthlyIncome").innerText = `₹${formatINR(income)}`;
  document.getElementById("monthlyExpense").innerText = `₹${formatINR(expense)}`;

  const balanceEl = document.getElementById("monthlyBalance");
  if (balanceEl) {
    if (balance < 0) {
      balanceEl.innerText = `-₹${formatINR(Math.abs(balance))}`;
      balanceEl.style.color = "#ef4444";
    } else {
      balanceEl.innerText = `₹${formatINR(balance)}`;
      balanceEl.style.color = "";
    }
  }

  // Calculate Liquid Fill Percentages (Income is baseline)
  const base = income > 0 ? income : (expense > 0 ? expense : 1);

  // Visual Fill (Capped at 100%)
  const expenseFill = Math.min((expense / base) * 100, 100);
  const balanceFill = balance > 0 ? Math.min((balance / base) * 100, 100) : 0;

  // Apply Heights & Over-Budget Visual Indicator
  const fillBudget = document.getElementById("fillBudget");
  const fillExpense = document.getElementById("fillExpense");
  const fillBalance = document.getElementById("fillBalance");
  const balanceCard = fillBalance ? fillBalance.closest(".summary-card") : null;

  if (fillBudget) fillBudget.style.height = "100%";
  if (fillExpense) fillExpense.style.height = `${expenseFill}%`;

  if (balance < 0) {
    if (balanceCard) {
      balanceCard.classList.add("over-budget");
      balanceCard.style.borderColor = "rgba(239, 68, 68, 0.5)";
      balanceCard.style.boxShadow = "0 0 25px rgba(239, 68, 68, 0.25)";
    }
    if (fillBalance) {
      fillBalance.classList.remove("liquid-green");
      fillBalance.classList.add("liquid-red");
      fillBalance.style.height = "25%";
    }
  } else {
    if (balanceCard) {
      balanceCard.classList.remove("over-budget");
      balanceCard.style.borderColor = "";
      balanceCard.style.boxShadow = "";
    }
    if (fillBalance) {
      fillBalance.classList.remove("liquid-red");
      fillBalance.classList.add("liquid-green");
      fillBalance.style.height = `${balanceFill}%`;
    }
  }

  // Update Hover Percentages
  const pctIncome = document.getElementById("pctIncome");
  const pctExpense = document.getElementById("pctExpense");
  const pctBalance = document.getElementById("pctBalance");

  if (pctIncome) pctIncome.innerText = "100%";
  if (pctExpense) pctExpense.innerText = `${((expense / base) * 100).toFixed(1)}%`;
  if (pctBalance) {
    pctBalance.innerText = balance < 0
      ? `Over budget by ₹${formatINR(Math.abs(balance))}`
      : `${((balance / base) * 100).toFixed(1)}%`;
    pctBalance.style.color = balance < 0 ? "#fca5a5" : "";
  }

  renderDailyAverage(expense, year, month);
  renderTopCategory(res.data.categories);

  currentMonthCategories = res.data.categories;
  currentMonthBudgetSummary = {
    totalBudget: res.data.totalBudget || 0,
    totalBudgetSpent: res.data.totalBudgetSpent || 0,
    totalBudgetRemaining: res.data.totalBudgetRemaining || 0
  };
  renderCategoryBudgetSummaryStrip();
  applyHistogramSort();
  renderCategoryPie(res.data.categories);
  if (activeCategoryView === "graph") {
    renderCategoryBudgetGraph(currentMonthCategories);
  }
  await loadDateWiseExpenses(month, year);
}

/* ===============================
   DAILY AVERAGE INDICATOR
================================ */
function renderDailyAverage(totalExpense, year, month) {
  const avgElDesktop = document.getElementById("dailyAvgIndicatorDesktop");
  const avgElMobile = document.getElementById("dailyAvgIndicatorMobile");

  const now = new Date();
  const isCurrentMonth =
    parseInt(year) === now.getFullYear() &&
    (parseInt(month) - 1) === now.getMonth();

  let dayCount = 0;
  let label = "Avg";

  if (isCurrentMonth) {
    dayCount = now.getDate();
    label = "Avg";
  } else {
    dayCount = new Date(year, month, 0).getDate();
    label = "Avg";
  }

  const avg = dayCount > 0 ? totalExpense / dayCount : 0;
  let html = "";

  if (totalExpense > 0) {
    html = `<span class="daily-avg-badge">₹${formatINR(Math.round(avg))} / day</span>`;
  }

  if (avgElDesktop) avgElDesktop.innerHTML = html;
  if (avgElMobile) avgElMobile.innerHTML = html;
}

/* ===============================
   TOP CATEGORY INDICATOR
================================ */
function renderTopCategory(categories) {
  const elDesktop = document.getElementById("topCategoryIndicatorDesktop");
  const elMobile = document.getElementById("topCategoryIndicatorMobile");

  // Clear previous content
  if (elDesktop) elDesktop.innerHTML = "";
  if (elMobile) elMobile.innerHTML = "";

  if (!categories || categories.length === 0) {
    return;
  }

  // Exclude ₹0-spend budgeted categories so top category remains unchanged
  const spentCategories = categories.filter(c => c.total > 0);
  if (spentCategories.length === 0) {
    return;
  }

  // Find category with highest total
  const top = spentCategories.reduce((prev, current) => (prev.total > current.total) ? prev : current);

  const html = `<span class="daily-avg-badge" style="margin-top: 4px; background: rgba(239, 68, 68, 0.15); border-color: rgba(239, 68, 68, 0.3); color: #fca5a5;">${top.category} (₹${formatINR(top.total)})</span>`;

  if (elDesktop) elDesktop.innerHTML = html;
  if (elMobile) elMobile.innerHTML = html;
}

/* ===============================
   CATEGORY HISTOGRAM
================================ */
function renderExpenseHistogram(categories) {
  const container = document.getElementById("expenseHistogram");
  container.innerHTML = "";

  if (!categories || categories.length === 0) {
    container.innerHTML = "<p>No data available</p>";
    return;
  }

  const totalExpense = categories.reduce((sum, c) => sum + c.total, 0);

  categories.forEach((cat, index) => {
    const hasBudget = (cat.budget || 0) > 0;
    const sharePct = totalExpense > 0 ? ((cat.total / totalExpense) * 100) : 0;
    const percent = sharePct.toFixed(1);
    const budgetPct = hasBudget ? Number(((cat.total / cat.budget) * 100).toFixed(1)) : 0;
    const barWidth = hasBudget ? Math.min(budgetPct, 100) : Number(percent);
    const status = hasBudget ? (cat.status || (budgetPct > 100 ? "over" : budgetPct >= 80 ? "warning" : "safe")) : "none";
    const statusClass = hasBudget ? `budget-${status}` : "";
    const remaining = hasBudget ? Number((cat.budget - cat.total).toFixed(2)) : 0;
    const overrideBadge = cat.budgetSource === "override"
      ? `<span class="cat-override-pill" title="Custom limit for this month only">Override</span>`
      : "";
    const safeCatAttr = escapeBudgetHtml(cat.category);

    const item = document.createElement("div");
    item.className = "histogram-item";
    item.style.cursor = "pointer"; // Indicate clickable

    item.innerHTML = `
      <div class="histogram-header">
        <span class="category-name">${cat.category}${overrideBadge} <span style="font-size:0.7em; opacity:0.5; margin-left:4px;">▼</span></span>
        <span class="category-value">
          ${hasBudget
        ? `₹${formatINR(cat.total)} <span class="cat-budget-denom">/ ₹${formatINR(cat.budget)}</span> <span class="category-percent cat-pct-${status}">${budgetPct}%</span>`
        : `₹${formatINR(cat.total)} <span class="category-percent">${percent}%</span>`
      }
          <button type="button" class="cat-budget-inline-btn" data-cat="${safeCatAttr}" title="${hasBudget ? 'Edit category budget' : 'Set category budget'}">
            ${hasBudget ? "✎" : "+ Budget"}
          </button>
        </span>
      </div>

      <div class="histogram-bar-wrapper">
        <div 
          class="histogram-bar ${statusClass}" 
          style="--bar-width:${barWidth}%"
        ></div>
      </div>

      <div class="histogram-count cat-histogram-meta">
        <span>${cat.count} transaction${cat.count !== 1 ? "s" : ""}</span>
        ${hasBudget
        ? `<span class="cat-remaining-text cat-rem-${status}">${remaining < 0 ? `Over by ₹${formatINR(Math.abs(remaining))}` : `₹${formatINR(remaining)} left`}</span>`
        : ""
      }
      </div>
      
      <!-- Hidden Transaction List Container -->
      <div class="category-tx-list" id="cat-tx-${index}" style="display: none; margin-top: 12px; background: rgba(68, 40, 94, 0.38); border-radius: 8px; padding: 5px 10px;"></div>
    `;

    // Wire inline budget edit button without toggling the transaction list
    const editBtn = item.querySelector(".cat-budget-inline-btn");
    if (editBtn) {
      editBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openQuickBudgetModal(cat.category);
      });
    }

    // Add Click Event to Expand/Collapse
    item.addEventListener('click', (e) => {
      // Prevent closing if clicking inside the list or edit button
      if (e.target.closest('.category-tx-list') || e.target.closest('.cat-budget-inline-btn')) return;

      const list = document.getElementById(`cat-tx-${index}`);
      const isHidden = list.style.display === "none";

      // Optional: Close other open categories for cleaner UI
      document.querySelectorAll('.category-tx-list').forEach(el => el.style.display = 'none');

      if (isHidden) {
        list.style.display = "block";

        // Filter transactions for this category from the global currentMonthExpenses
        const txs = currentMonthExpenses.filter(tx => tx.category === cat.category);
        // Sort by date descending (newest first)
        txs.sort((a, b) => new Date(b.date) - new Date(a.date));

        if (txs.length === 0) {
          list.innerHTML = `<div style="padding: 10px; text-align: center; opacity: 0.6; font-size: 0.85rem;">No transactions loaded yet.</div>`;
        } else {
          // Sort by date descending (newest first)
          txs.sort((a, b) => new Date(b.date) - new Date(a.date));

          list.innerHTML = txs.map(t => `
             <div style="display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-bottom: 1px solid rgba(255,255,255,0.05);">
               <div>
                 <div style="font-size: 0.9rem; color: #fff;">${new Date(t.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</div>
                 <div style="font-size: 0.8rem; opacity: 0.6;">${t.description || 'No description'}</div>
               </div>
               <div style="font-weight: 600; color: #ff0000;">₹${formatINR(t.amount)}</div>
             </div>
           `).join('');
        }
        renderPaginatedList(list, txs, 1);
      } else {
        list.style.display = "none";
      }

      // Sync Carousel Height after expanding/collapsing
      if (window.syncCarouselHeight) window.syncCarouselHeight();
    });

    container.appendChild(item);
  });

  // Initial sync after rendering histogram
  if (window.syncCarouselHeight) setTimeout(window.syncCarouselHeight, 100);
}

function renderPaginatedList(container, txs, page) {
  const pageSize = 4;
  const totalPages = Math.ceil(txs.length / pageSize);

  if (txs.length === 0) {
    container.innerHTML = `<div style="padding: 10px; text-align: center; opacity: 0.6; font-size: 0.85rem;">No transactions loaded yet.</div>`;
    return;
  }

  const start = (page - 1) * pageSize;
  const end = start + pageSize;
  const pageTxs = txs.slice(start, end);

  let html = pageTxs.map(t => `
    <div style="display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-bottom: 1px solid rgba(255,255,255,0.05);">
      <div>
        <div style="font-size: 0.9rem; color: #fff;">${new Date(t.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</div>
        <div style="font-size: 0.8rem; opacity: 0.6;">${t.description || 'No description'}</div>
      </div>
      <div style="font-weight: 600; color: #ef4444;">₹${formatINR(t.amount)}</div>
    </div>
  `).join('');

  if (totalPages > 1) {
    html += `
      <div style="display: flex; justify-content: center; align-items: center; gap: 15px; margin-top: 10px; padding-top: 5px; border-top: 1px solid rgba(255,255,255,0.1);">
        <button class="pg-btn prev" ${page === 1 ? 'disabled style="opacity:0.3; cursor:default;"' : ''} style="background:none; border:none; color:white; cursor:pointer; font-size:1.2rem; padding: 0 10px;">❮</button>
        <span style="font-size: 0.8rem; opacity: 0.8;">Page ${page} of ${totalPages}</span>
        <button class="pg-btn next" ${page === totalPages ? 'disabled style="opacity:0.3; cursor:default;"' : ''} style="background:none; border:none; color:white; cursor:pointer; font-size:1.2rem; padding: 0 10px;">❯</button>
      </div>
    `;
  }

  container.innerHTML = html;

  if (totalPages > 1) {
    const prevBtn = container.querySelector('.pg-btn.prev');
    const nextBtn = container.querySelector('.pg-btn.next');

    if (prevBtn && !prevBtn.disabled) {
      prevBtn.onclick = (e) => {
        e.stopPropagation();
        renderPaginatedList(container, txs, page - 1);
        if (window.syncCarouselHeight) setTimeout(window.syncCarouselHeight, 50);
      };
    }
    if (nextBtn && !nextBtn.disabled) {
      nextBtn.onclick = (e) => {
        e.stopPropagation();
        renderPaginatedList(container, txs, page + 1);
        if (window.syncCarouselHeight) setTimeout(window.syncCarouselHeight, 50);
      };
    }
  }
}

/* ===============================
   SORT LOGIC
================================ */
function applyHistogramSort() {
  if (!currentMonthCategories) return;

  const sortType = histogramSort ? histogramSort.value : "high-low";
  let sorted = [...currentMonthCategories];

  if (sortType === "high-low") {
    sorted.sort((a, b) => b.total - a.total);
  } else if (sortType === "low-high") {
    sorted.sort((a, b) => a.total - b.total);
  } else if (sortType === "a-z") {
    sorted.sort((a, b) => a.category.localeCompare(b.category));
  }

  renderExpenseHistogram(sorted);
}

/* ===============================
   CATEGORY DISTRIBUTION MULTI-CHART
   Supports: pie | doughnut | bar | polarArea | radar
================================ */
const ALLOWED_CAT_CHART_TYPES = ["pie", "doughnut", "bar", "polarArea", "radar"];
let activeCatChartType = (() => {
  try {
    const saved = localStorage.getItem("monthlyCatChartType");
    return ALLOWED_CAT_CHART_TYPES.includes(saved) ? saved : "pie";
  } catch (_) {
    return "pie";
  }
})();

function ensureCatChartPillStyles() {
  if (document.getElementById("dr-cat-chart-pill-styles")) return;
  const st = document.createElement("style");
  st.id = "dr-cat-chart-pill-styles";
  st.textContent = `
    .cat-type-pill {
      border: none;
      border-radius: 999px;
      padding: 5px 11px;
      font-size: 0.72rem;
      font-weight: 700;
      color: #cbd5e1;
      background: transparent;
      cursor: pointer;
      transition: background 0.16s ease, color 0.16s ease;
    }
    .cat-type-pill:hover { color: #f8fafc; background: rgba(255,255,255,0.08); }
    .cat-type-pill.active {
      background: linear-gradient(135deg, #10b981, #06b6d4);
      color: #031512;
      font-weight: 800;
    }
  `;
  document.head.appendChild(st);
}

function syncCatChartTypePills() {
  ensureCatChartPillStyles();
  document.querySelectorAll("#catChartTypeBar .cat-type-pill").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.chartType === activeCatChartType);
  });
}

window.setCategoryChartType = function (type) {
  if (!ALLOWED_CAT_CHART_TYPES.includes(type)) return;
  activeCatChartType = type;
  try { localStorage.setItem("monthlyCatChartType", type); } catch (_) {}
  syncCatChartTypePills();
  renderCategoryPie(currentMonthCategories || []);
};

function renderCategoryPie(categories) {
  syncCatChartTypePills();
  const spentCategories = (categories || []).filter(c => c.total > 0);
  if (spentCategories.length === 0) {
    showPlaceholder("categoryPieChartContainer", "🍕", "No categorical data yet. Your spending breakdown will appear here.");
    return;
  }

  const canvas = document.getElementById("categoryPieChart");
  if (!canvas) return;

  if (categoryPieChart) categoryPieChart.destroy();

  const sorted = [...spentCategories].sort((a, b) => b.total - a.total);
  const labels = sorted.map(c => c.category);
  const data = sorted.map(c => c.total);
  const palette = ["#7C7CFF", "#22C55E", "#FACC15", "#EF4444", "#38BDF8", "#A78BFA", "#FB923C", "#EC4899", "#14B8A6", "#F43F5E"];
  const colors = labels.map((_, i) => palette[i % palette.length]);
  const totalSum = data.reduce((a, b) => a + b, 0);
  const chartType = ALLOWED_CAT_CHART_TYPES.includes(activeCatChartType) ? activeCatChartType : "pie";

  const isRadial = chartType === "pie" || chartType === "doughnut" || chartType === "polarArea";
  const isBar = chartType === "bar";
  const isRadar = chartType === "radar";

  const dataset = {
    label: "Category Spend",
    data,
    backgroundColor: isRadar ? "rgba(52, 211, 153, 0.22)" : (chartType === "polarArea" ? colors.map(c => `${c}cc`) : colors),
    borderColor: isRadar ? "#34d399" : (isBar ? colors : "rgba(255,255,255,0.12)"),
    borderWidth: isRadar ? 2.5 : (isBar ? 0 : 1)
  };

  if (chartType === "pie" || chartType === "doughnut") {
    dataset.hoverOffset = 10;
  }
  if (isBar) {
    dataset.borderRadius = 8;
    dataset.maxBarThickness = 28;
  }
  if (isRadar) {
    dataset.pointBackgroundColor = "#34d399";
    dataset.pointBorderColor = "#031512";
    dataset.pointRadius = 4;
    dataset.pointHoverRadius = 6;
  }

  const donutCenterPlugin = {
    id: "donutCenterTotal",
    afterDraw(chart) {
      if (chartType !== "doughnut") return;
      const meta = chart.getDatasetMeta(0);
      if (!meta || !meta.data || !meta.data[0]) return;
      const { x, y } = meta.data[0];
      const { ctx } = chart;
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "rgba(148, 163, 184, 0.9)";
      ctx.font = "700 11px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("TOTAL SPENT", x, y - 10);
      ctx.fillStyle = "#f8fafc";
      ctx.font = "800 18px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText(`₹${formatINR(totalSum)}`, x, y + 12);
      ctx.restore();
    }
  };

  const scales = isBar
    ? {
        x: {
          beginAtZero: true,
          grid: { color: "rgba(255,255,255,0.08)" },
          ticks: {
            color: "rgba(255,255,255,0.7)",
            callback: (val) => `₹${Number(val).toLocaleString("en-IN")}`
          }
        },
        y: {
          grid: { display: false },
          ticks: { color: "#e2e8f0", font: { size: 11, weight: "600" } }
        }
      }
    : chartType === "polarArea"
      ? {
          r: {
            grid: { color: "rgba(255,255,255,0.1)" },
            angleLines: { color: "rgba(255,255,255,0.08)" },
            ticks: { display: false }
          }
        }
      : isRadar
        ? {
            r: {
              beginAtZero: true,
              grid: { color: "rgba(255,255,255,0.1)" },
              angleLines: { color: "rgba(255,255,255,0.12)" },
              pointLabels: { color: "#e2e8f0", font: { size: 11, weight: "600" } },
              ticks: { display: false }
            }
          }
        : undefined;

  categoryPieChart = new Chart(canvas, {
    type: chartType,
    data: { labels, datasets: [dataset] },
    plugins: [donutCenterPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      ...(isBar ? { indexAxis: "y" } : {}),
      ...(chartType === "doughnut" ? { cutout: "60%" } : {}),
      animation: {
        duration: 650,
        ...(chartType === "pie" || chartType === "doughnut" ? { animateScale: true, animateRotate: true } : {})
      },
      scales,
      plugins: {
        legend: {
          display: isRadial,
          position: "bottom",
          labels: {
            color: "#fff",
            boxWidth: 12,
            font: { size: 11 },
            padding: 16
          }
        },
        tooltip: {
          backgroundColor: "rgba(0,0,0,0.95)",
          borderColor: "#22C55E",
          borderWidth: 2,
          cornerRadius: 14,
          padding: 16,
          displayColors: false,
          titleColor: "#22C55E",
          bodyColor: "#ffffff",
          titleFont: { size: 14, weight: "bold" },
          bodyFont: { size: 13 },
          callbacks: {
            title: (context) => context[0].label,
            label: (context) => {
              const value = context.raw;
              const percentage = totalSum > 0 ? ((value / totalSum) * 100).toFixed(1) : "0.0";
              return [
                "---------------------------",
                `Amount : ₹${formatINR(value)}`,
                `Share  : ${percentage}%`
              ];
            }
          }
        }
      }
    }
  });
}

/* ===============================
   DATE-WISE DATA
================================ */
async function loadDateWiseExpenses(month, year) {
  // 1. Fetch Expenses
  const res = await apiRequest(`/expenses/month?month=${month}&year=${year}`);
  currentMonthExpenses = res.data;

  // 2. Fetch Income for the same period
  const lastDay = new Date(year, month, 0).getDate();
  const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
  const endDate = `${year}-${String(month).padStart(2, '0')}-${lastDay}`;
  const incRes = await apiRequest(`/income?startDate=${startDate}&endDate=${endDate}&month=${month}&year=${year}`);
  currentMonthIncomes = incRes.data || [];

  // Update Transaction Count (CR + DR) with Animation
  const drCount = currentMonthExpenses.length;
  const crCount = currentMonthIncomes.length;
  const totalTxCount = drCount + crCount;
  const txLabel = totalTxCount === 1 ? "Txn" : "Txns";
  const txBreakdown = `${crCount} CR + ${drCount} DR`;

  if (monthTxCount) {
    monthTxCount.style.transform = "scale(1.2)";
    monthTxCount.title = txBreakdown;
    monthTxCount.innerHTML = `<span>📊</span> ${totalTxCount} ${txLabel}`;
    setTimeout(() => monthTxCount.style.transform = "scale(1)", 200);
  }

  if (monthTxCountMobile) {
    monthTxCountMobile.innerHTML = `
      <div style="display:flex; flex-direction:column; align-items:center; gap:5px; margin-top:4px;">
        <span class="daily-avg-badge" style="margin:0;" title="${txBreakdown}">${totalTxCount} ${txLabel}</span>
        <div style="display:inline-flex; align-items:center; gap:5px; font-size:0.68rem; font-weight:700; letter-spacing:0.01em; line-height:1; white-space:nowrap;">
          <span style="color:#34d399;">${crCount} CR</span>
          <span style="color:rgba(148,163,184,0.55);">·</span>
          <span style="color:#fb7185;">${drCount} DR</span>
        </div>
      </div>`;
  }

  if (currentMonthExpenses.length === 0 && currentMonthIncomes.length === 0) {
    showPlaceholder("dateWiseList", "📅", "Your daily transaction log is empty. Add a transaction to get started!");
    const mobileList = document.getElementById("mobile-transaction-list");
    if (mobileList) {
      mobileList.innerHTML = `
        <div class="empty-state-placeholder" style="margin: 20px;">
          <div class="placeholder-icon">📅</div>
          <div class="placeholder-text">Your daily transaction log is empty. Add a transaction to get started!</div>
        </div>
      `;
    }
  } else {
    renderCalendar(+year, +month - 1);
  }

  renderDailyChart(currentMonthExpenses, +year, +month);
  renderCumulativeChart(currentMonthExpenses, +year, +month);

  setupMobileDaySearch();
  if (currentMonthExpenses.length > 0 || currentMonthIncomes.length > 0) {
    autoSelectDay(+year, +month);
  }
}

/* ===============================
   MOBILE DAY SEARCH (ONLY ONE INPUT)
================================ */
function setupMobileDaySearch() {
  if (!mobileDayScroll || !mobileListContainer) return;

  mobileDayScroll.innerHTML = "";
  mobileListContainer.innerHTML =
    `<p class="text-muted" style="text-align:center; padding: 20px;">Select a day above to view details</p>`;

  const [year, month] = currentMonth.split("-");
  const daysInMonth = new Date(year, month, 0).getDate();

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let noSpendCount = 0;

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${month}-${String(d).padStart(2, "0")}`;
    const tx = getTransactionsForDate(dateStr);
    const hasTx = tx.length > 0;
    const hasIncome = tx.some(t => t.type === 'income');
    const hasExpense = tx.some(t => t.type === 'expense');

    // Check if date is in the future
    const checkDate = new Date(Number(year), Number(month) - 1, d);
    const isFuture = checkDate > today;
    const isNoSpend = !isFuture && !hasExpense;
    if (isNoSpend) noSpendCount++;

    const bubble = document.createElement("div");
    bubble.className = `day-bubble ${hasTx ? "has-data" : ""} ${hasIncome ? "has-income" : ""} ${isNoSpend ? "no-spend" : ""} ${isFuture ? "disabled" : ""}`;
    bubble.dataset.day = d;
    if (isNoSpend) bubble.title = "No-spend day (₹0 spent)";
    bubble.innerHTML = `
      <span class="day-num">${d}</span>
      ${isNoSpend && !hasIncome
        ? `<span class="day-zero-tag">₹0</span>`
        : `<span class="day-dot"></span>`
      }
    `;

    if (!isFuture) {
      bubble.onclick = () => {
        document.querySelectorAll(".day-bubble").forEach(b => b.classList.remove("active"));
        bubble.classList.add("active");
        currentExpensePage = 1; // Reset pagination on day change
        renderMobileTransactions(dateStr);
        bubble.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      };
    }

    mobileDayScroll.appendChild(bubble);
  }

  // Add compact legend above mobile day scroll so dot vs ₹0 is unmistakably clear
  if (mobileDayScroll.parentElement) {
    let mobLegend = document.getElementById("mobileDayLegend");
    if (!mobLegend) {
      mobLegend = document.createElement("div");
      mobLegend.id = "mobileDayLegend";
      mobLegend.className = "mobile-day-legend";
      mobileDayScroll.insertAdjacentElement("beforebegin", mobLegend);
    }
    mobLegend.innerHTML = `
      <span class="mob-leg-item"><span class="mob-leg-dot"></span> Has Txn</span>
      <span class="mob-leg-item no-spend"><span class="mob-leg-zero">₹0</span> No-Spend (${noSpendCount})</span>
    `;
  }
}

function autoSelectDay(year, month) {
  const today = new Date();
  const isCurrentMonth = today.getFullYear() === year && (today.getMonth() + 1) === month;
  const daysInMonth = new Date(year, month, 0).getDate();

  let targetDay = null;
  let shouldScrollToDay = false;

  if (pendingTargetDay && pendingTargetDay >= 1 && pendingTargetDay <= daysInMonth) {
    targetDay = pendingTargetDay;
    pendingTargetDay = null;
    shouldScrollToDay = true;
  } else if (isCurrentMonth) {
    targetDay = today.getDate();
  } else if (currentMonthExpenses.length > 0) {
    // Find the latest day with a transaction
    let maxDay = 0;
    currentMonthExpenses.forEach(e => {
      const d = new Date(e.date).getDate();
      if (d > maxDay) maxDay = d;
    });
    if (maxDay > 0) targetDay = maxDay;
  }

  if (targetDay) {
    const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(targetDay).padStart(2, "0")}`;

    // 1. Update Mobile View
    const bubble = document.querySelector(`.day-bubble[data-day="${targetDay}"]`);
    if (bubble) {
      // Simulate a real user tap to load data, remove siblings' active states, and scroll into view automatically
      bubble.click();
    }

    // 2. Update Desktop View
    const cell = document.querySelector(`.calendar-day[data-date="${dateStr}"]`);
    if (cell) {
      selectDate(dateStr, cell);
    }

    // 3. When opened with explicit ?day=DD (e.g. from Quick Search), scroll straight to that date's panel
    if (shouldScrollToDay) {
      setTimeout(() => {
        const isMobile = window.matchMedia("(max-width: 768px)").matches;
        const target = isMobile
          ? (document.getElementById("mobile-day-scroll") || document.getElementById("mobile-transaction-list"))
          : (cell || document.getElementById("dailyTransactionsSection"));
        if (target && target.scrollIntoView) {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }, 180);
    }
  }
}

/* ===============================
   MOBILE TRANSACTIONS
================================ */

function renderMobileTransactions(dateStr) {
  const tx = getTransactionsForDate(dateStr);
  // const isToday = dateStr === new Date().toISOString().split('T')[0];

  const incomes = tx.filter(t => t.type === 'income');
  const expenses = tx.filter(t => t.type === 'expense');

  const totalIncome = incomes.reduce((sum, t) => sum + Number(t.amount), 0);
  const totalExpense = expenses.reduce((sum, t) => sum + Number(t.amount), 0);
  const dateText = new Date(dateStr).toDateString();

  let html = "";

  const locked = isActiveMonthLocked();
  html += `
    <div class="day-header-card" style="position: relative;">

      ${!locked ? `<button 
        onclick="event.stopPropagation(); openAddExpenseModal('${dateStr}')" 
        title="Add Expense"
        style="
          position: absolute;
          top: 8px;
          right: 8px;
          background: rgba(11, 246, 86, 0.4);
          border: 1px solid rgba(255, 255, 255, 0.3);
          border-radius: 50%;
          width: 28px;
          height: 28px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          color: rgb(19, 235, 203);
          padding: 0;
          transition: background 0.2s ease;
        "
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18"
          viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
          <line x1="12" y1="5" x2="12" y2="19"></line>
          <line x1="5" y1="12" x2="19" y2="12"></line>
        </svg>
      </button>` : `<span title="Edit & delete locked" style="position:absolute; top:10px; right:12px; font-size:0.85rem; opacity:0.85;">🔒</span>`}

      <div class="day-header-date">
        ${dateText}
      </div>

      <div class="day-header-row">
        <span class="income-amount">
          ₹${formatINR(totalIncome || 0)}
        </span>

        <span class="expense-amount">
          ₹${formatINR(totalExpense || 0)}
        </span>
      </div>

    </div>
  `;

  // Dynamic Add Button for Today
  // if (isToday) {
  //   html += `
  //   <div class="today-action-row">

  //     <button 
  //       onclick="openAddExpenseModal('${dateStr}')"
  //       class="add-expense-btn"
  //     >
  //       ➕ Today Expense
  //     </button>

  //     <span class="today-expense-badge">
  //       ₹${totalExpense}
  //     </span>

  //   </div>`;
  // }


  if (!tx.length) {
    html += `
        <div class="empty-state">
          <div class="empty-icon">📭</div>
          <div class="empty-title">No transactions</div>
          <div class="empty-sub">
            Start by adding your expense by clicking the green plus icon above <br>
            <span style="display:inline-flex; vertical-align:middle; margin:0 4px; color:#13ebcb;">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"
                viewBox="0 0 24 24" fill="none" stroke="currentColor"
                stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
                <line x1="12" y1="5" x2="12" y2="19"></line>
                <line x1="5" y1="12" x2="19" y2="12"></line>
              </svg>
            </span>
          </div>

        </div>
      `;
  } else {
    if (incomes.length > 0) {

      // show added budget (Currently not shown on phoen type screen)

      // html += `<div class="section-header" style="color:#4ade80; font-size: 0.9rem; margin: 10px 0 5px 0; font-weight: 600;">Income</div>`;
      // html += incomes.map(t => renderTxItemHTML(t)).join("");
    }

    if (expenses.length > 0) {

      const totalPages = Math.ceil(expenses.length / EXPENSES_PER_PAGE);

      const start = (currentExpensePage - 1) * EXPENSES_PER_PAGE;
      const end = start + EXPENSES_PER_PAGE;

      const paginatedExpenses = expenses.slice(start, end);

      html += paginatedExpenses.map(t => renderTxItemHTML(t)).join("");

      // Show pagination 
      if (totalPages > 1) {
        html += `
          <div class="expense-pagination">

            <button 
              class="expense-page-btn"
              onclick="changeExpensePage(-1, '${dateStr}')"
              ${currentExpensePage === 1 ? "disabled" : ""}
            >
              ◀
            </button>

            <span class="expense-page-info">
              ${currentExpensePage} / ${totalPages}
            </span>

            <button 
              class="expense-page-btn"
              onclick="changeExpensePage(1, '${dateStr}')"
              ${currentExpensePage === totalPages ? "disabled" : ""}
            >
              ▶
            </button>

          </div>
        `;
      }
    }
  }

  // --- SHOW REMAINING PURSE (Last Day Only) ---
  html += renderRemainingPurseCard(dateStr);

  mobileListContainer.innerHTML = html;
}




window.changeExpensePage = function (direction, dateStr) {
  currentExpensePage += direction;

  if (currentExpensePage < 1) currentExpensePage = 1;

  renderMobileTransactions(dateStr);
}

/* Helper: clean rounded-square inline SVG icon matching mockup */
function getTxCategorySVG(t) {
  const cat = String(t.type === "income" ? "income" : (t.category || "")).toLowerCase();
  if (t.type === "income") {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>`;
  }
  if (cat.includes("transport") || cat.includes("uber") || cat.includes("cab") || cat.includes("travel")) {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17H3v-5l2-5h14l2 5v5h-2"/><circle cx="7.5" cy="17.5" r="2.2"/><circle cx="16.5" cy="17.5" r="2.2"/><path d="M5 12h14"/></svg>`;
  }
  if (cat.includes("rent") || cat.includes("pg") || cat.includes("home")) {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><path d="M9 20v-6h6v6"/></svg>`;
  }
  if (cat.includes("food") || cat.includes("dinner") || cat.includes("lunch") || cat.includes("snack")) {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11h18"/><path d="M5 11a7 7 0 0 1 14 0"/><path d="M4 15h16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/></svg>`;
  }
  if (cat.includes("grocer") || cat.includes("shop")) {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`;
  }
  if (cat.includes("bill") || cat.includes("electric") || cat.includes("internet") || cat.includes("water") || cat.includes("emi")) {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16l4-2 4 2 4-2 4 2V8z"/><line x1="8" y1="10" x2="16" y2="10"/><line x1="8" y1="14" x2="13" y2="14"/></svg>`;
  }
  if (cat.includes("health") || cat.includes("med")) {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.5-7 10-7 10z"/></svg>`;
  }
  if (cat.includes("cylinder") || cat.includes("gas")) {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c1.8 3.2 5 5.2 5 9.2a5 5 0 1 1-10 0C7 7.2 10.2 5.2 12 2z"/></svg>`;
  }
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;
}

function escapeTxHTML(str) {
  return String(str ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function ensureTxCardStyles() {
  if (document.getElementById("dr-tx-accordion-styles")) return;
  const st = document.createElement("style");
  st.id = "dr-tx-accordion-styles";
  st.textContent = `
    .dr-tx-card {
      position: relative;
      border-radius: 16px;
      background: rgba(255, 255, 255, 0.035);
      border: 1px solid rgba(255, 255, 255, 0.08);
      padding: 12px 14px;
      margin-bottom: 10px;
      cursor: pointer;
      transition: background 0.18s ease, border-color 0.18s ease;
    }
    .dr-tx-card:hover {
      background: rgba(255, 255, 255, 0.055);
      border-color: rgba(255, 255, 255, 0.14);
    }
    .dr-tx-card.expanded {
      background: rgba(15, 23, 42, 0.72);
      border-color: rgba(148, 163, 184, 0.24);
    }
    .dr-tx-card.dr-tx-flash {
      animation: drTxFlashGlow 5s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    @keyframes drTxFlashGlow {
      0% {
        background: rgba(16, 185, 129, 0.24);
        border-color: #34f59a;
        box-shadow: 0 0 0 2px rgba(52, 245, 154, 0.5), 0 0 24px rgba(16, 185, 129, 0.5);
        transform: scale(1.015);
      }
      12%, 45%, 78% {
        background: rgba(16, 185, 129, 0.17);
        border-color: #34d399;
        box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.34), 0 0 18px rgba(16, 185, 129, 0.32);
        transform: scale(1);
      }
      28%, 62% {
        background: rgba(16, 185, 129, 0.22);
        border-color: #34f59a;
        box-shadow: 0 0 0 2px rgba(52, 245, 154, 0.45), 0 0 22px rgba(16, 185, 129, 0.42);
        transform: scale(1.005);
      }
      100% {
        background: rgba(255, 255, 255, 0.035);
        border-color: rgba(255, 255, 255, 0.08);
        box-shadow: none;
        transform: scale(1);
      }
    }
    .dr-tx-head {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }
    .dr-tx-ico {
      width: 40px;
      height: 40px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      background: rgba(255, 255, 255, 0.07);
      border: 1px solid rgba(255, 255, 255, 0.1);
      color: #f1f5f9;
    }
    .dr-tx-ico.income {
      background: rgba(16, 185, 129, 0.14);
      border-color: rgba(52, 211, 153, 0.3);
      color: #34d399;
    }
    .dr-tx-main {
      flex: 1;
      min-width: 0;
    }
    .dr-tx-title {
      font-size: 0.94rem;
      font-weight: 700;
      color: #f8fafc;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      line-height: 1.28;
    }
    .dr-tx-sub {
      font-size: 0.76rem;
      color: #94a3b8;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      display: flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
    }
    .dr-tx-sub-text {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .dr-tx-sub-att {
      color: #34d399;
      font-weight: 700;
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      gap: 3px;
    }
    .dr-tx-sub-lock {
      flex-shrink: 0;
    }
    .dr-tx-right {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 3px;
      flex-shrink: 0;
    }
    .dr-tx-amt {
      font-size: 0.95rem;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      color: #fb7185;
    }
    .dr-tx-amt.income { color: #34d399; }
    .dr-tx-chev {
      color: #64748b;
      display: inline-flex;
      transition: transform 0.2s ease, color 0.18s ease;
    }
    .dr-tx-card.expanded .dr-tx-chev {
      transform: rotate(180deg);
      color: #cbd5e1;
    }
    .dr-tx-expand {
      display: none;
      margin-top: 12px;
      padding-top: 11px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      flex-direction: column;
      gap: 11px;
    }
    .dr-tx-card.expanded .dr-tx-expand {
      display: flex;
    }
    .dr-tx-att-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 0.79rem;
      color: #94a3b8;
    }
    .dr-tx-view-file {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      border: none;
      background: transparent;
      color: #34d399;
      font-size: 0.8rem;
      font-weight: 700;
      cursor: pointer;
      padding: 2px 4px;
      border-radius: 6px;
    }
    .dr-tx-view-file:hover {
      background: rgba(16, 185, 129, 0.12);
    }
    .dr-tx-action-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    .dr-tx-act-btn {
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 5px;
      padding: 11px 10px;
      border-radius: 12px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(255, 255, 255, 0.055);
      color: #f1f5f9;
      font-size: 0.82rem;
      font-weight: 700;
      cursor: pointer;
      transition: background 0.16s ease, border-color 0.16s ease, transform 0.12s ease;
    }
    .dr-tx-act-btn:hover {
      background: rgba(255, 255, 255, 0.1);
    }
    .dr-tx-act-btn.danger {
      background: rgba(239, 68, 68, 0.12);
      border-color: rgba(248, 113, 113, 0.24);
      color: #fecaca;
    }
    .dr-tx-act-btn.danger svg { color: #f87171; }
    .dr-tx-act-btn.danger:hover {
      background: rgba(239, 68, 68, 0.2);
    }
    .dr-tx-act-btn:active { transform: scale(0.97); }
    .dr-tx-locked-note {
      font-size: 0.76rem;
      color: #94a3b8;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    @media (max-width: 768px) {
      .dr-tx-head {
        gap: 10px;
      }
      .dr-tx-ico {
        width: 36px;
        height: 36px;
        border-radius: 10px;
      }
      .dr-tx-sub {
        font-size: 0.73rem;
      }
      .dr-tx-att-word {
        display: none;
      }
      .dr-tx-amt {
        font-size: 0.9rem;
      }
      .dr-tx-action-grid {
        gap: 8px;
      }
      .dr-tx-act-btn {
        flex-direction: row;
        padding: 10px 12px;
        border-radius: 11px;
      }
      .dr-tx-act-btn span {
        display: none;
      }
      .dr-tx-act-btn svg {
        width: 18px;
        height: 18px;
      }
    }
  `;
  document.head.appendChild(st);
}

window.toggleTxCard = function (el) {
  if (!el) return;
  const willExpand = !el.classList.contains("expanded");
  const parent = el.parentElement;
  if (willExpand && parent) {
    parent.querySelectorAll(".dr-tx-card.expanded").forEach(other => {
      if (other !== el) other.classList.remove("expanded");
    });
  }
  el.classList.toggle("expanded", willExpand);
};

/* Helper to render expandable CRED/Jupiter-style transaction item HTML */
function renderTxItemHTML(t) {
  ensureTxCardStyles();
  const isIncome = t.type === "income";
  const isCarryForward = t.category === "Carry Forward" || (t.category && t.category.trim() === "Carry Forward");
  const isLocked = isActiveMonthLocked();
  const canEdit = !isIncome && !isCarryForward && !isLocked;
  const hasAtt = !isIncome && Boolean(t.attNo);

  const catName = t.category || t.source || (isIncome ? "Income" : "Expense");
  const desc = t.description && t.description.trim() ? t.description.trim() : "";
  const titleText = (!isIncome && desc) ? desc : catName;
  const subText = isIncome
    ? (desc && desc !== catName ? desc : "")
    : (desc ? catName : "");
  const showLock = isCarryForward || (isLocked && !isIncome);
  const showSubRow = Boolean(subText || hasAtt || showLock);

  const attRow = hasAtt
    ? `<div class="dr-tx-att-row">
         <span>Receipt / Attachment</span>
         <button type="button" class="dr-tx-view-file" onclick="event.stopPropagation(); window.viewExpenseAttachment(${Number(t.attNo)})">
           <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
           View file
         </button>
       </div>`
    : "";

  const actionsHTML = canEdit
    ? `<div class="dr-tx-action-grid">
         <button type="button" class="dr-tx-act-btn" aria-label="Edit transaction" title="Edit" onclick="event.stopPropagation(); openEditExpenseModal('${t._id}')">
           <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
           <span>Edit</span>
         </button>
         <button type="button" class="dr-tx-act-btn danger" aria-label="Delete transaction" title="Delete" onclick="event.stopPropagation(); openDeleteConfirmation('${t._id}')">
           <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
           <span>Delete</span>
         </button>
       </div>`
    : `<div class="dr-tx-locked-note">
         <span>🔒 ${isCarryForward ? "Carry Forward record (read-only)" : (isIncome ? "Income record" : "Edit & delete locked — unlock month to modify")}</span>
       </div>`;

  return `
    <div class="dr-tx-card" data-tx-id="${escapeTxHTML(t._id || "")}" ${canEdit ? `draggable="true" ondragstart="window.handleDragStart(event, '${t._id}')"` : ""} onclick="window.toggleTxCard(this)">
      <div class="dr-tx-head">
        <div class="dr-tx-ico ${isIncome ? "income" : ""}" aria-hidden="true">${getTxCategorySVG(t)}</div>
        <div class="dr-tx-main">
          <div class="dr-tx-title">${escapeTxHTML(titleText)}</div>
          ${showSubRow ? `<div class="dr-tx-sub">
            ${subText ? `<span class="dr-tx-sub-text">${escapeTxHTML(subText)}</span>` : ""}
            ${hasAtt ? `<span class="dr-tx-sub-att" title="Has receipt attachment"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg><span class="dr-tx-att-word">1 file</span></span>` : ""}
            ${showLock ? `<span class="dr-tx-sub-lock" title="${isCarryForward ? "Read-only" : "Edit & delete locked"}">🔒</span>` : ""}
          </div>` : ""}
        </div>
        <div class="dr-tx-right">
          <span class="dr-tx-amt ${isIncome ? "income" : ""}">₹${formatINR(t.amount)}</span>
          <span class="dr-tx-chev" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
          </span>
        </div>
      </div>
      <div class="dr-tx-expand">
        ${attRow}
        ${actionsHTML}
      </div>
    </div>
  `;
}

/* ===============================
   UTILITIES
================================ */
function getTransactionsForDate(dateStr) {
  const exps = currentMonthExpenses.filter(e =>
    new Date(e.date).toISOString().split("T")[0] === dateStr
  ).map(e => ({ ...e, type: 'expense' }));

  const incs = currentMonthIncomes.filter(i =>
    new Date(i.date).toISOString().split("T")[0] === dateStr
  ).map(i => ({ ...i, type: 'income', category: i.source }));

  return [...exps, ...incs];
}

function showPlaceholder(containerId, icon, text) {
  const container = document.getElementById(containerId);
  if (!container) return;

  container.innerHTML = `
    <div class="empty-state-placeholder">
      <div class="placeholder-icon">${icon}</div>
      <div class="placeholder-text">${text}</div>
    </div>
  `;
}

/* ===============================
   DESKTOP CALENDAR
================================ */
function renderCalendar(year, month) {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDay = new Date(year, month, 1).getDay();
  const today = new Date(); today.setHours(0, 0, 0, 0);

  let html = `
    <div class="calendar-view">
      <div class="calendar-grid">
        ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
      .map(d => `<div class="calendar-day-label">${d}</div>`).join("")}
  `;

  for (let i = 0; i < firstDay; i++) {
    html += `<div class="calendar-day empty"></div>`;
  }

  let noSpendCount = 0;

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const tx = getTransactionsForDate(dateStr);
    const hasTx = tx.length > 0;
    const hasIncome = tx.some(t => t.type === 'income');
    const hasExpense = tx.some(t => t.type === 'expense');

    const cellDate = new Date(year, month, d);
    const isFuture = cellDate > today;
    const disabled = isFuture ? "disabled" : "";
    const isNoSpend = !isFuture && !hasExpense;
    if (isNoSpend) noSpendCount++;
    const isDesktop = window.innerWidth > 768;

    html += `
      <div class="calendar-day 
        ${hasTx ? "day-has-tx" : "day-no-tx"} 
        ${hasIncome ? "day-has-income" : ""}
        ${isNoSpend ? "day-no-spend" : ""}
        ${disabled}"
        data-date="${dateStr}"
        ${isNoSpend ? `title="No-spend day! ₹0 spent"` : ''}
        ${isDesktop && !disabled ? `ondragover="window.allowDrop(event)" ondragleave="window.handleDragLeave(event)" ondrop="window.handleDrop(event)"` : ''}
        >
        ${d}
        ${isNoSpend ? `<span class="no-spend-tag" aria-hidden="true">₹0</span>` : ''}
      </div>`;
  }

  // Show No-Spend Day summary pill beside the Daily Transactions title
  const calTitleEl = document.getElementById("calendarViewMonthTitle");
  if (calTitleEl) {
    let badge = document.getElementById("noSpendSummaryPill");
    if (!badge) {
      badge = document.createElement("span");
      badge.id = "noSpendSummaryPill";
      badge.className = "no-spend-summary-pill";
      calTitleEl.insertAdjacentElement("afterend", badge);
    }
    badge.innerHTML = `<span class="no-spend-pill-tag">₹0</span>${noSpendCount} No-Spend Day${noSpendCount === 1 ? "" : "s"}`;
    badge.style.display = noSpendCount > 0 ? "inline-flex" : "none";
  }

  html += `
      </div>
    </div>

    <div class="transactions-panel">
      <div class="transactions-header">
        <h4 id="selectedDateTitle">Select a date</h4>
      </div>
      <div class="transactions-list" id="transactionsList">
        <div class="empty-state">
          <div class="empty-icon">📭</div>
          <div class="empty-title">No transactions</div>
          <div class="empty-sub">Start by adding your expense.</div><br>
        </div>
      </div>
    </div>
  `;

  document.getElementById("dateWiseList").innerHTML = html;

  document.querySelectorAll(".calendar-day:not(.empty)").forEach(cell => {
    cell.addEventListener("click", () => {
      if (cell.classList.contains("disabled")) return;
      currentSelectPage = 1; // Reset pagination on date change
      selectDate(cell.dataset.date, cell);
    });
  });
}

/* ===============================
   DESKTOP DATE SELECT
================================ */
function selectDate(dateStr, cell) {
  document.querySelectorAll(".calendar-day.selected")
    .forEach(d => d.classList.remove("selected"));

  cell.classList.add("selected");

  const list = document.getElementById("transactionsList");
  const tx = getTransactionsForDate(dateStr);

  const incomes = tx.filter(t => t.type === 'income');
  const expenses = tx.filter(t => t.type === 'expense');

  const totalIncome = incomes.reduce((sum, t) => sum + Number(t.amount), 0);
  const totalExpense = expenses.reduce((sum, t) => sum + Number(t.amount), 0);

  const dateText = dateStr
    ? new Date(dateStr).toDateString()
    : "Select Date";

  const badgeStyle = `
    margin-left: 10px;
    background: rgba(250, 204, 21, 0.15);
    border: 1px solid rgba(250, 204, 21, 0.3);
    color: #fef9c3;
    border-radius: 12px;
    padding: 4px 10px;
    font-size: 0.8rem;
    vertical-align: middle;
  `;

  document.getElementById("selectedDateTitle").innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between;">

      <div>
        ${dateText}

        <span style="${badgeStyle}">
          Exp: ₹${formatINR(totalExpense)}
        </span>

        ${incomes.length > 0 ? `
          <span style="
            ${badgeStyle};
            color:#4ade80;
            border-color:rgba(34,197,94,0.3);
            background:rgba(34,197,94,0.15);
          ">
            Inc: ₹${formatINR(totalIncome)}
          </span>
        ` : ''}
      </div>

      <button 
        onclick="event.stopPropagation(); openAddExpenseModal('${dateStr}')" 
        title="Add Expense"
        style="
          background: rgba(11, 246, 86, 0.4);
          border: 1px solid rgba(255, 255, 255, 0.3);
          border-radius: 50%;
          width: 28px;
          height: 28px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          color: rgb(19, 235, 203);
          padding: 0;
          transition: background 0.2s;
        "
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18"
          viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
          <line x1="12" y1="5" x2="12" y2="19"></line>
          <line x1="5" y1="12" x2="19" y2="12"></line>
        </svg>
      </button>

    </div>
  `;
  // const isToday = dateStr === new Date().toISOString().split('T')[0];
  // let html = "";
  let html = "";

  // if (isToday) {
  //   html += `
  //     <div class="today-action">
  //       <button 
  //         onclick="openAddExpenseModal('${dateStr}')"
  //         class="add-expense-btn"
  //       >
  //         ➕ Today Expense
  //       </button>
  //     </div>
  //   `;
  // }

  if (!tx.length) {
    html += `
        <div class="empty-state" style="cursor: pointer;" onclick="openAddExpenseModal('${dateStr}')" title="Click to add expense for this day">
          <div class="empty-icon">📭</div>
          <div class="empty-title">No transactions</div>
          <div class="empty-sub">Start by adding your expense.</div><br>
        </div>
      `;
  } else {
    // Render Income Section
    if (incomes.length > 0) {

      const totalIncomePages = Math.ceil(incomes.length / INCOME_PER_PAGE);

      currentIncomePage = Math.max(1, Math.min(currentIncomePage, totalIncomePages));

      const start = (currentIncomePage - 1) * INCOME_PER_PAGE;
      const end = start + INCOME_PER_PAGE;

      const paginatedIncome = incomes.slice(start, end);

      html += `
        <div class="income-header-row">
          <div class="income-title">Income</div>
          <div class="income-line"></div>
          ${totalIncomePages > 1 ? `
            <div class="income-pagination">
              <button 
                onclick="changeIncomePage(-1, '${dateStr}')"
                ${currentIncomePage === 1 ? "disabled" : ""}
              >◀</button>

              <span>${currentIncomePage}/${totalIncomePages}</span>

              <button 
                onclick="changeIncomePage(1, '${dateStr}')"
                ${currentIncomePage === totalIncomePages ? "disabled" : ""}
              >▶</button>
            </div>
            ` : ""
        }
        </div>
      `;

      html += paginatedIncome.map(t => renderTxItemHTML(t)).join("");
    }



    // Render Expense Section
    if (expenses.length > 0) {

      const totalPages = Math.ceil(expenses.length / SELECT_PER_PAGE);

      const start = (currentSelectPage - 1) * SELECT_PER_PAGE;
      const end = start + SELECT_PER_PAGE;

      const paginatedExpenses = expenses.slice(start, end);


      html += `
        <div class="section-header-row">

          <div class="section-title">Expenses</div>

          <div class="section-line"></div>

          ${totalPages > 1 ? `
            <div class="pagination-wrapper">
              <button 
                class="pagination-btn"
                onclick="changeSelectPage(-1, '${dateStr}')"
                ${currentSelectPage === 1 ? "disabled" : ""}
              >
                ◀
              </button>

              <span class="pagination-info">
                ${currentSelectPage} / ${totalPages}
              </span>

              <button 
                class="pagination-btn"
                onclick="changeSelectPage(1, '${dateStr}')"
                ${currentSelectPage === totalPages ? "disabled" : ""}
              >
                ▶
              </button>
            </div>
          ` : ""}

        </div>
      `;


      html += paginatedExpenses.map(t => renderTxItemHTML(t)).join("");
    }
  }

  // --- SHOW REMAINING PURSE (Desktop) ---
  html += renderRemainingPurseCard(dateStr);

  list.innerHTML = html;
}


window.changeIncomePage = function (step, dateStr) {
  currentIncomePage += step;
  selectDate(dateStr, document.querySelector(".calendar-day.selected"));
};


window.changeSelectPage = function (direction, dateStr) {
  currentSelectPage += direction;

  if (currentSelectPage < 1) currentSelectPage = 1;

  selectDate(dateStr, document.querySelector(".calendar-day.selected"));
};

/* ===============================
   MOBILE MONTH SWIPE
================================ */
/* Update visible month text */
function updateMobileMonthText() {
  const [year, month] = currentMonth.split("-");
  const date = new Date(year, month - 1);
  const text = date.toLocaleString("default", {
    month: "long",
    year: "numeric"
  });

  if (mobileMonthText) mobileMonthText.innerText = text;
  if (pageMonthTitle) pageMonthTitle.innerText = text;
  if (calendarViewMonthTitle) calendarViewMonthTitle.innerText = text;

  // Update Watermark CSS Variable
  document.documentElement.style.setProperty('--watermark-text', `"${text}"`);
}


function changeMonth(delta) {
  const [year, month] = currentMonth.split("-").map(Number);

  // Create Date object for target month (using date 1 to avoid overflow)
  const newDate = new Date(year, month - 1 + delta, 1);

  // Get current date to compare against (also set to day 1 for strict month comparison)
  const today = new Date();
  const currentMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);

  // BLOCKING LOGIC: If the user tries to go past the current month
  if (newDate > currentMonthStart) {
    showToast("Future data not available");
    return; // Block execution
  }

  const newMonth = String(newDate.getMonth() + 1).padStart(2, "0");
  const newYear = newDate.getFullYear();

  currentMonth = `${newYear}-${newMonth}`;
  syncMonthUrl();

  updateMobileMonthText();
  loadMonthlyData();
}

/* ===============================
   MONTH SELECTION MODAL
================================ */
function openMonthModal() {
  const [year] = currentMonth.split("-");
  modalCurrentYear = parseInt(year);
  renderMonthModal();
  monthSelectModal.classList.remove("hidden");
}

function renderMonthModal() {
  if (!modalYearDisplay || !modalMonthGrid) return;

  modalYearDisplay.innerText = modalCurrentYear;
  modalMonthGrid.innerHTML = "";

  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
  ];

  const today = new Date();
  const currentRealYear = today.getFullYear();
  const currentRealMonth = today.getMonth(); // 0-11

  months.forEach((m, index) => {
    const btn = document.createElement("button");
    btn.className = "month-tile";
    btn.innerText = m;

    // Highlight currently selected month in picker
    const [pickerYear, pickerMonth] = currentMonth.split("-");
    if (parseInt(pickerYear) === modalCurrentYear && (parseInt(pickerMonth) - 1) === index) {
      btn.classList.add("selected");
    }

    // Disable future months
    if (modalCurrentYear > currentRealYear || (modalCurrentYear === currentRealYear && index > currentRealMonth)) {
      btn.disabled = true;
    }

    btn.onclick = () => {
      const newMonth = String(index + 1).padStart(2, "0");
      currentMonth = `${modalCurrentYear}-${newMonth}`;
      syncMonthUrl();
      updateMobileMonthText();
      loadMonthlyData();
      monthSelectModal.classList.add("hidden");
    };

    modalMonthGrid.appendChild(btn);
  });

  // Setup Year Navigation inside Modal
  document.getElementById("modalPrevYear").onclick = () => {
    modalCurrentYear--;
    renderMonthModal();
  };

  document.getElementById("modalNextYear").onclick = () => {
    // Prevent going to future years
    if (modalCurrentYear >= currentRealYear) {
      showToast("Future data not available");
      return;
    }
    modalCurrentYear++;
    renderMonthModal();
  };
}

/* ===============================
   DAILY / WEEKLY EXPENSE TREND CHART
================================ */
let activeTrendGranularity = (() => {
  try {
    const key = window.innerWidth <= 768 ? "monthlyTrendGranularityMobile" : "monthlyTrendGranularityDesktop";
    const saved = localStorage.getItem(key);
    if (saved === "weekly" || saved === "daily") return saved;
  } catch (_) {}
  return window.innerWidth <= 768 ? "weekly" : "daily";
})();
let currentMonthWeeks = [];
let selectedWeekIndex = null;
let lastTrendMonthKey = "";
let lastTrendYear = 0;
let lastTrendMonth = 0;

function ensureWeeklyTrendStyles() {
  if (document.getElementById("dr-weekly-trend-styles")) return;
  const st = document.createElement("style");
  st.id = "dr-weekly-trend-styles";
  st.textContent = `
    .dr-week-panel {
      display: none;
      margin-top: 12px;
      border-radius: 16px;
      background: linear-gradient(180deg, rgba(16, 24, 39, 0.88), rgba(9, 13, 22, 0.92));
      border: 1px solid rgba(52, 211, 153, 0.24);
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.05);
      overflow: hidden;
      opacity: 0;
      transform: translateY(-10px);
      transition: opacity 0.28s ease, transform 0.34s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .dr-week-panel.visible { display: block; }
    .dr-week-panel.open {
      opacity: 1;
      transform: translateY(0);
    }
    .dr-week-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 11px 12px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(16, 185, 129, 0.07);
    }
    .dr-week-nav-btn {
      width: 30px;
      height: 30px;
      border-radius: 9px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(255, 255, 255, 0.05);
      color: #f1f5f9;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
      transition: background 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
    }
    .dr-week-nav-btn:hover:not(:disabled) {
      background: rgba(52, 211, 153, 0.16);
      border-color: rgba(52, 211, 153, 0.4);
      color: #34d399;
    }
    .dr-week-nav-btn:disabled {
      opacity: 0.3;
      cursor: not-allowed;
    }
    .dr-week-nav-btn.close-btn {
      background: rgba(255, 255, 255, 0.04);
      color: #94a3b8;
    }
    .dr-week-nav-btn.close-btn:hover {
      background: rgba(239, 68, 68, 0.16);
      border-color: rgba(248, 113, 113, 0.38);
      color: #fca5a5;
    }
    .dr-week-meta {
      flex: 1;
      min-width: 0;
      text-align: center;
    }
    .dr-week-title {
      font-size: 0.88rem;
      font-weight: 800;
      color: #f8fafc;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      justify-content: center;
    }
    .dr-week-tag {
      font-size: 0.62rem;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 2px 6px;
      border-radius: 999px;
      background: rgba(52, 211, 153, 0.16);
      color: #6ee7b7;
      border: 1px solid rgba(52, 211, 153, 0.34);
    }
    .dr-week-tag.upcoming {
      background: rgba(148, 163, 184, 0.14);
      color: #cbd5e1;
      border-color: rgba(148, 163, 184, 0.3);
    }
    .dr-week-sub {
      font-size: 0.75rem;
      color: #94a3b8;
      margin-top: 2px;
      font-variant-numeric: tabular-nums;
    }
    .dr-week-sub strong { color: #34d399; font-weight: 800; }
    .dr-week-days {
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      gap: 5px;
      padding: 10px 10px 8px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    }
    .dr-week-day-pill {
      border: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(255, 255, 255, 0.03);
      border-radius: 10px;
      padding: 5px 2px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
      cursor: pointer;
      color: #cbd5e1;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .dr-week-day-pill:hover {
      background: rgba(52, 211, 153, 0.12);
      border-color: rgba(52, 211, 153, 0.36);
    }
    .dr-week-day-pill.today {
      border-color: rgba(52, 211, 153, 0.55);
      background: rgba(16, 185, 129, 0.12);
    }
    .dr-week-day-pill.future {
      opacity: 0.38;
      border-style: dashed;
      cursor: default;
    }
    .dr-week-day-num {
      font-size: 0.72rem;
      font-weight: 800;
      line-height: 1.1;
    }
    .dr-week-day-dot {
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: #34d399;
    }
    .dr-week-day-dot.zero {
      background: rgba(148, 163, 184, 0.25);
    }
    .dr-week-tx-list {
      max-height: 280px;
      overflow-y: auto;
      overflow-x: hidden;
      padding: 8px 10px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .dr-week-date-sep {
      font-size: 0.68rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #64748b;
      padding: 6px 4px 2px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .dr-week-tx-row {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 9px 10px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.035);
      border: 1px solid rgba(255, 255, 255, 0.06);
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .dr-week-tx-row:hover {
      background: rgba(255, 255, 255, 0.065);
      border-color: rgba(255, 255, 255, 0.12);
    }
    .dr-week-tx-ico {
      width: 32px;
      height: 32px;
      border-radius: 9px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.09);
      color: #e2e8f0;
    }
    .dr-week-tx-ico svg { width: 15px; height: 15px; }
    .dr-week-tx-main {
      flex: 1;
      min-width: 0;
    }
    .dr-week-tx-title {
      font-size: 0.84rem;
      font-weight: 700;
      color: #f8fafc;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .dr-week-tx-sub {
      font-size: 0.7rem;
      color: #94a3b8;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .dr-week-tx-att {
      border: none;
      background: transparent;
      color: #34d399;
      display: inline-flex;
      align-items: center;
      padding: 4px;
      border-radius: 7px;
      cursor: pointer;
      flex-shrink: 0;
    }
    .dr-week-tx-att:hover { background: rgba(16, 185, 129, 0.14); }
    .dr-week-tx-amt {
      font-size: 0.86rem;
      font-weight: 800;
      color: #fb7185;
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
      white-space: nowrap;
    }
    .dr-week-empty {
      padding: 18px 12px;
      text-align: center;
      font-size: 0.8rem;
      color: #94a3b8;
    }
    .dr-week-hint {
      text-align: center;
      font-size: 0.7rem;
      color: #64748b;
      padding: 6px 0 2px;
    }
    .dr-week-nav-btn.expand-btn {
      background: rgba(52, 211, 153, 0.14);
      border-color: rgba(52, 211, 153, 0.36);
      color: #6ee7b7;
    }
    .dr-week-nav-btn.expand-btn:hover {
      background: rgba(52, 211, 153, 0.24);
      color: #a7f3d0;
    }
    #dr-week-full-backdrop {
      position: fixed;
      inset: 0;
      z-index: 999995;
      display: flex;
      flex-direction: column;
      background: linear-gradient(180deg, rgba(6, 10, 20, 0.98), rgba(4, 7, 14, 0.99));
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translateY(-18px);
      transition: opacity 0.26s ease, transform 0.32s cubic-bezier(0.22, 1, 0.36, 1), visibility 0.26s ease;
    }
    #dr-week-full-backdrop.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transform: translateY(0);
    }
    #dr-week-full-backdrop .dr-week-head {
      padding: calc(env(safe-area-inset-top, 0px) + 14px) 14px 12px;
      background: rgba(16, 185, 129, 0.08);
      flex-shrink: 0;
    }
    #dr-week-full-backdrop .dr-week-days {
      padding: 12px 14px 10px;
      flex-shrink: 0;
      background: rgba(15, 23, 42, 0.55);
    }
    #dr-week-full-backdrop .dr-week-tx-list {
      flex: 1;
      max-height: none;
      padding: 10px 14px calc(env(safe-area-inset-bottom, 0px) + 28px);
    }
    #dr-week-full-backdrop .dr-week-tx-row {
      padding: 11px 12px;
    }
    @media (max-width: 768px) {
      .dr-week-tx-list { max-height: 245px; }
      .dr-week-title { font-size: 0.82rem; }
      .dr-week-sub { font-size: 0.71rem; }
    }
    @media (prefers-reduced-motion: reduce) {
      .dr-week-panel,
      #dr-week-full-backdrop { transition: none; }
    }
  `;
  document.head.appendChild(st);
}

function formatCompactINR(amount) {
  const n = Number(amount || 0);
  if (n >= 100000) return `₹${(n / 100000).toFixed(n >= 1000000 ? 0 : 1).replace(/\.0$/, "")}L`;
  if (n >= 1000) return `₹${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return `₹${Math.round(n)}`;
}

function syncTrendGranularityUI() {
  ensureCatChartPillStyles();
  ensureWeeklyTrendStyles();
  const heading = document.getElementById("dailyTrendHeading");
  if (heading) {
    heading.textContent = activeTrendGranularity === "weekly" ? "Weekly Expense Trend" : "Daily Expense Trend";
  }
  document.querySelectorAll("#trendGranularityBar .cat-type-pill").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.granularity === activeTrendGranularity);
  });
}

function buildMonthWeeks(expenses, year, month) {
  const daysInMonth = new Date(year, month, 0).getDate();
  const now = new Date();
  const isCurrentMonth = now.getFullYear() === year && (now.getMonth() + 1) === month;
  const todayDate = isCurrentMonth ? now.getDate() : daysInMonth;
  const monthShort = new Date(year, month - 1, 1).toLocaleDateString("en-IN", { month: "short" });

  const weeks = [];
  for (let start = 1, idx = 1; start <= daysInMonth; start += 7, idx++) {
    const end = Math.min(start + 6, daysInMonth);
    const dayTotals = {};
    for (let d = start; d <= end; d++) dayTotals[d] = 0;

    const weekExps = [];
    let total = 0;
    expenses.forEach(e => {
      const d = new Date(e.date).getDate();
      if (d >= start && d <= end) {
        const amt = Number(e.amount || 0);
        total += amt;
        dayTotals[d] = (dayTotals[d] || 0) + amt;
        weekExps.push(e);
      }
    });
    weekExps.sort((a, b) => {
      const diff = new Date(a.date) - new Date(b.date);
      if (diff !== 0) return diff;
      return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
    });

    const isFuture = isCurrentMonth && start > todayDate;
    const isCurrent = isCurrentMonth && todayDate >= start && todayDate <= end;
    weeks.push({
      index: idx - 1,
      label: `W${idx}`,
      rangeLabel: start === end ? `${start}` : `${start}–${end}`,
      titleRange: start === end ? `${start} ${monthShort}` : `${start}–${end} ${monthShort}`,
      start,
      end,
      total,
      txCount: weekExps.length,
      expenses: weekExps,
      dayTotals,
      isFuture,
      isCurrent,
      isCurrentMonth,
      todayDate
    });
  }
  return weeks;
}

function getWeeklyBarColors(weeks, activeIdx, ctx) {
  const hasSelection = activeIdx !== null && activeIdx !== undefined;
  let activeGrad = "#34f59a";
  if (ctx && ctx.getContext) {
    const c2d = ctx.getContext("2d");
    if (c2d) {
      const g = c2d.createLinearGradient(0, 0, 0, 260);
      g.addColorStop(0, "#34f59a");
      g.addColorStop(1, "#059669");
      activeGrad = g;
    }
  }
  return {
    bg: weeks.map((w, i) => {
      if (w.isFuture) return "rgba(148, 163, 184, 0.12)";
      if (hasSelection && i !== activeIdx) return "rgba(16, 185, 129, 0.22)";
      return activeGrad;
    }),
    border: weeks.map((w, i) => {
      if (w.isFuture) return "rgba(148, 163, 184, 0.35)";
      if (hasSelection && i === activeIdx) return "#a7f3d0";
      if (w.isCurrent) return "#34f59a";
      return "rgba(52, 211, 153, 0.45)";
    }),
    width: weeks.map((w, i) => (hasSelection && i === activeIdx ? 2.5 : (w.isCurrent || w.isFuture ? 1.5 : 1)))
  };
}

function syncWeeklyCarouselHeight() {
  if (typeof window.syncCarouselHeight !== "function") return;
  requestAnimationFrame(() => {
    window.syncCarouselHeight();
    setTimeout(() => window.syncCarouselHeight(), 120);
  });
}

let weeklyFullModalOpen = false;

function buildWeeklyPanelMarkup(week, isFull = false) {
  const prevDisabled = week.index <= 0 ? "disabled" : "";
  const nextDisabled = week.index >= currentMonthWeeks.length - 1 ? "disabled" : "";
  const statusTag = week.isFuture
    ? `<span class="dr-week-tag upcoming">Upcoming</span>`
    : (week.isCurrent ? `<span class="dr-week-tag">This Week</span>` : "");

  // 7-column mini day strip
  let dayPillsHTML = "";
  for (let d = week.start; d <= week.end; d++) {
    const isFut = week.isCurrentMonth && d > week.todayDate;
    const isToday = week.isCurrentMonth && d === week.todayDate;
    const spent = Number(week.dayTotals[d] || 0);
    dayPillsHTML += `
      <button type="button" class="dr-week-day-pill ${isToday ? "today" : ""} ${isFut ? "future" : ""}"
        ${isFut ? "disabled" : `onclick="window.jumpToTrendDay(${d})"`}
        title="${isFut ? "Upcoming" : `${d}: ₹${formatINR(spent)}`}">
        <span class="dr-week-day-num">${d}</span>
        <span class="dr-week-day-dot ${spent > 0 ? "" : "zero"}"></span>
      </button>
    `;
  }

  // Group expenses by date (chronological oldest -> latest)
  let listHTML = "";
  if (week.isFuture) {
    listHTML = `<div class="dr-week-empty">This week hasn't started yet.</div>`;
  } else if (week.expenses.length === 0) {
    listHTML = `<div class="dr-week-empty">No expenses recorded in ${week.label} (${week.titleRange}).</div>`;
  } else {
    const groups = new Map();
    week.expenses.forEach(e => {
      const d = new Date(e.date).getDate();
      if (!groups.has(d)) groups.set(d, []);
      groups.get(d).push(e);
    });
    groups.forEach((items, d) => {
      const dayDate = new Date(lastTrendYear, lastTrendMonth - 1, d);
      const dayLabel = dayDate.toLocaleDateString("en-IN", { day: "numeric", month: "short", weekday: "short" });
      const daySum = items.reduce((s, x) => s + Number(x.amount || 0), 0);
      listHTML += `<div class="dr-week-date-sep"><span>${dayLabel}</span><span class="dr-tx-amt" style="font-size:0.7rem; color:#94a3b8;">₹${formatINR(daySum)}</span></div>`;
      items.forEach(e => {
        const cat = e.category || "Expense";
        const desc = e.description && e.description.trim() ? e.description.trim() : "";
        const title = desc || cat;
        const hasAtt = Boolean(e.attNo);
        listHTML += `
          <div class="dr-week-tx-row" onclick="window.jumpToTrendDay(${d}, '${escapeTxHTML(e._id || "")}')">
            <div class="dr-week-tx-ico" aria-hidden="true">${getTxCategorySVG({ ...e, type: "expense" })}</div>
            <div class="dr-week-tx-main">
              <div class="dr-week-tx-title">${escapeTxHTML(title)}</div>
              ${desc ? `<div class="dr-week-tx-sub">${escapeTxHTML(cat)}</div>` : ""}
            </div>
            ${hasAtt ? `<button type="button" class="dr-week-tx-att" title="View receipt" aria-label="View receipt" onclick="event.stopPropagation(); window.viewExpenseAttachment(${Number(e.attNo)})"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg></button>` : ""}
            <span class="dr-week-tx-amt dr-tx-amt">₹${formatINR(e.amount)}</span>
          </div>
        `;
      });
    });
  }

  const expandOrCollapseBtn = isFull
    ? ""
    : `<button type="button" class="dr-week-nav-btn expand-btn" aria-label="Open week in full page" title="Full page view" onclick="window.openWeeklyFullModal(${week.index})">
         <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
       </button>`;

  const closeAction = isFull ? "window.closeWeeklyFullModal()" : "window.closeExpenseWeekPanel()";

  return `
    <div class="dr-week-head">
      <button type="button" class="dr-week-nav-btn" aria-label="Previous week" title="Previous week" ${prevDisabled} onclick="window.stepExpenseWeek(-1)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
      </button>
      <div class="dr-week-meta">
        <div class="dr-week-title">${week.label} · ${week.titleRange} ${statusTag}</div>
        <div class="dr-week-sub" style="white-space:nowrap;"><strong>₹${formatINR(week.total)}</strong> · ${week.txCount} ${week.txCount === 1 ? "txn" : "txns"}</div>
      </div>
      <button type="button" class="dr-week-nav-btn" aria-label="Next week" title="Next week" ${nextDisabled} onclick="window.stepExpenseWeek(1)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
      </button>
      ${expandOrCollapseBtn}
      <button type="button" class="dr-week-nav-btn close-btn" aria-label="${isFull ? "Close full page view" : "Close week details"}" title="Close" onclick="${closeAction}">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
    <div class="dr-week-days" style="grid-template-columns: repeat(${week.end - week.start + 1}, minmax(0, 1fr));">${dayPillsHTML}</div>
    <div class="dr-week-tx-list">${listHTML}</div>
  `;
}

function renderWeeklyFullModal(week) {
  let backdrop = document.getElementById("dr-week-full-backdrop");
  if (!week) {
    if (backdrop) backdrop.classList.remove("open");
    weeklyFullModalOpen = false;
    document.body.classList.remove("modal-open");
    return;
  }
  ensureWeeklyTrendStyles();
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "dr-week-full-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-label", "Weekly transactions");
    document.body.appendChild(backdrop);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && weeklyFullModalOpen) window.closeWeeklyFullModal();
    });
  }
  backdrop.innerHTML = buildWeeklyPanelMarkup(week, true);
  if (!weeklyFullModalOpen) {
    weeklyFullModalOpen = true;
    document.body.classList.add("modal-open");
    backdrop.classList.remove("open");
    void backdrop.offsetWidth;
    backdrop.classList.add("open");
  }
}

window.openWeeklyFullModal = function (index) {
  const targetIdx = typeof index === "number" ? index : selectedWeekIndex;
  if (targetIdx === null || !currentMonthWeeks[targetIdx]) return;
  selectedWeekIndex = targetIdx;
  updateWeeklyBarHighlight();
  renderWeeklyFullModal(currentMonthWeeks[targetIdx]);
};

window.closeWeeklyFullModal = function () {
  renderWeeklyFullModal(null);
};

function renderWeeklyPanel(week) {
  ensureWeeklyTrendStyles();
  const panel = document.getElementById("weeklyDrilldownPanel");
  if (!panel) return;
  if (!week || activeTrendGranularity !== "weekly") {
    panel.classList.remove("open");
    panel.classList.remove("visible");
    panel.innerHTML = "";
    renderWeeklyFullModal(null);
    syncWeeklyCarouselHeight();
    return;
  }

  panel.innerHTML = buildWeeklyPanelMarkup(week, false);
  panel.classList.add("visible");
  panel.classList.remove("open");
  void panel.offsetWidth;
  panel.classList.add("open");
  if (weeklyFullModalOpen) {
    renderWeeklyFullModal(week);
  }
  syncWeeklyCarouselHeight();
}

function updateWeeklyBarHighlight() {
  if (!dailyChart || activeTrendGranularity !== "weekly") return;
  const ctx = document.getElementById("dailyExpenseChart");
  const colors = getWeeklyBarColors(currentMonthWeeks, selectedWeekIndex, ctx);
  const ds = dailyChart.data.datasets[0];
  ds.backgroundColor = colors.bg;
  ds.borderColor = colors.border;
  ds.borderWidth = colors.width;
  const clearTip = () => {
    if (!dailyChart) return;
    if (dailyChart.tooltip?.setActiveElements) {
      dailyChart.tooltip.setActiveElements([], { x: 0, y: 0 });
    }
    if (dailyChart.setActiveElements) {
      dailyChart.setActiveElements([]);
    }
    dailyChart.update("none");
  };
  clearTip();
  setTimeout(clearTip, 40);
}

window.selectExpenseWeek = function (index) {
  if (index < 0 || index >= currentMonthWeeks.length) return;
  if (selectedWeekIndex === index) {
    window.closeExpenseWeekPanel();
    return;
  }
  selectedWeekIndex = index;
  updateWeeklyBarHighlight();
  renderWeeklyPanel(currentMonthWeeks[selectedWeekIndex]);
};

window.stepExpenseWeek = function (delta) {
  if (selectedWeekIndex === null) return;
  const next = selectedWeekIndex + delta;
  if (next < 0 || next >= currentMonthWeeks.length) return;
  selectedWeekIndex = next;
  updateWeeklyBarHighlight();
  renderWeeklyPanel(currentMonthWeeks[selectedWeekIndex]);
};

window.closeExpenseWeekPanel = function () {
  selectedWeekIndex = null;
  updateWeeklyBarHighlight();
  renderWeeklyPanel(null);
};

window.jumpToTrendDay = function (day, txId = "") {
  if (!lastTrendYear || !lastTrendMonth) return;
  if (weeklyFullModalOpen) window.closeWeeklyFullModal();
  const isMobile = window.innerWidth <= 768;
  const dateStr = `${lastTrendYear}-${String(lastTrendMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

  // Jump directly to the exact pagination page containing the clicked transaction
  const dayExpenses = txId ? getTransactionsForDate(dateStr).filter(t => t.type !== "income") : [];
  const txIdx = txId ? dayExpenses.findIndex(t => String(t._id) === String(txId)) : -1;

  if (isMobile) {
    const bubble = document.querySelector(`.day-bubble[data-day="${day}"]`);
    if (bubble) {
      bubble.click();
      if (txIdx >= 0) {
        currentExpensePage = Math.floor(txIdx / EXPENSES_PER_PAGE) + 1;
        renderMobileTransactions(dateStr);
      }
      document.querySelector(".mobile-date-view")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  } else {
    const cell = document.querySelector(`.calendar-day[data-date="${dateStr}"]`);
    if (cell && !cell.classList.contains("disabled")) {
      currentSelectPage = txIdx >= 0 ? Math.floor(txIdx / SELECT_PER_PAGE) + 1 : 1;
      selectDate(dateStr, cell);
      document.querySelector(".date-wise")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }
  if (txId) {
    const listSelector = isMobile ? "#mobile-transaction-list" : "#dateWiseList";
    setTimeout(() => {
      const card = document.querySelector(`${listSelector} .dr-tx-card[data-tx-id="${txId}"]`);
      if (!card) return;
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      if (card._drFlashTimer) clearTimeout(card._drFlashTimer);
      card.classList.remove("dr-tx-flash");
      void card.offsetWidth;
      card.classList.add("dr-tx-flash");
      card._drFlashTimer = setTimeout(() => card.classList.remove("dr-tx-flash"), 5150);
    }, 360);
  }
};

window.setTrendGranularity = function (mode) {
  if (mode !== "weekly" && mode !== "daily") return;
  activeTrendGranularity = mode;
  try {
    const key = window.innerWidth <= 768 ? "monthlyTrendGranularityMobile" : "monthlyTrendGranularityDesktop";
    localStorage.setItem(key, mode);
  } catch (_) {}
  if (mode === "daily") {
    selectedWeekIndex = null;
    renderWeeklyPanel(null);
  }
  syncTrendGranularityUI();
  if (lastTrendYear && lastTrendMonth) {
    renderDailyChart(currentMonthExpenses || [], lastTrendYear, lastTrendMonth);
  }
};

function renderWeeklyBarChart(ctx, expenses, year, month) {
  const weeks = buildMonthWeeks(expenses, year, month);
  currentMonthWeeks = weeks;
  if (selectedWeekIndex !== null && selectedWeekIndex >= weeks.length) {
    selectedWeekIndex = null;
  }

  const colors = getWeeklyBarColors(weeks, selectedWeekIndex, ctx);
  const weekValuePlugin = {
    id: "drWeekValueLabels",
    afterDatasetsDraw(chart) {
      const { ctx: c, scales } = chart;
      const meta = chart.getDatasetMeta(0);
      if (!meta?.data?.length) return;
      c.save();
      c.textAlign = "center";
      c.textBaseline = "bottom";
      meta.data.forEach((bar, i) => {
        const w = weeks[i];
        if (!w || (w.isFuture && w.total === 0)) return;
        const isActive = selectedWeekIndex === i;
        const isDimmed = selectedWeekIndex !== null && !isActive;
        c.font = `${isActive ? "800" : "700"} 11px system-ui, -apple-system, sans-serif`;
        c.fillStyle = isActive ? "#6ee7b7" : (isDimmed ? "rgba(148, 163, 184, 0.55)" : "#e2e8f0");
        const yPos = Math.max(bar.y - 6, (scales.y?.top || 0) + 12);
        c.fillText(formatCompactINR(w.total), bar.x, yPos);
      });
      c.restore();
    }
  };

  dailyChart = new Chart(ctx, {
    type: "bar",
    data: {
      labels: weeks.map(w => [w.label, w.rangeLabel]),
      datasets: [{
        label: "Weekly Expense",
        data: weeks.map(w => w.total),
        backgroundColor: colors.bg,
        borderColor: colors.border,
        borderWidth: colors.width,
        borderRadius: 12,
        borderSkipped: false,
        maxBarThickness: 58,
        categoryPercentage: 0.72,
        barPercentage: 0.86
      }]
    },
    plugins: [weekValuePlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 22 } },
      interaction: { mode: "index", intersect: false },
      animation: { duration: 650, easing: "easeOutQuart" },
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: window.innerWidth > 768,
          backgroundColor: "rgba(5, 10, 20, 0.96)",
          borderColor: "#34d399",
          borderWidth: 1.5,
          cornerRadius: 12,
          padding: 12,
          displayColors: false,
          titleColor: "#34d399",
          bodyColor: "#f8fafc",
          callbacks: {
            title: (items) => {
              const w = weeks[items[0].dataIndex];
              if (!w) return "";
              return `${w.label} · ${w.titleRange}${w.isFuture ? " (Upcoming)" : (w.isCurrent ? " (This Week)" : "")}`;
            },
            label: (item) => {
              const w = weeks[item.dataIndex];
              if (!w) return "";
              if (w.isFuture) return "Week hasn't started yet";
              return `Total: ₹${formatINR(w.total)} (${w.txCount} ${w.txCount === 1 ? "txn" : "txns"})`;
            },
            afterLabel: (item) => {
              const w = weeks[item.dataIndex];
              return w && !w.isFuture ? "Tap bar to view transactions ↓" : "";
            }
          }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          suggestedMax: Math.max(...weeks.map(w => w.total), 100) * 1.18,
          grid: { color: "rgba(255, 255, 255, 0.08)", borderDash: [3, 4] },
          ticks: {
            color: "rgba(148, 163, 184, 0.85)",
            font: { size: 11 },
            callback: (val) => formatCompactINR(val)
          }
        },
        x: {
          grid: { display: false },
          ticks: {
            color: (tickCtx) => {
              const w = weeks[tickCtx.index];
              if (!w) return "#94a3b8";
              if (selectedWeekIndex === tickCtx.index) return "#34f59a";
              if (w.isFuture) return "rgba(148, 163, 184, 0.42)";
              if (w.isCurrent) return "#6ee7b7";
              return "#e2e8f0";
            },
            font: (tickCtx) => ({
              size: 11,
              weight: (selectedWeekIndex === tickCtx.index || weeks[tickCtx.index]?.isCurrent) ? "700" : "600"
            })
          }
        }
      },
      onClick: (e, elements) => {
        if (!elements.length) return;
        window.selectExpenseWeek(elements[0].index);
      }
    }
  });

  if (selectedWeekIndex !== null && currentMonthWeeks[selectedWeekIndex]) {
    renderWeeklyPanel(currentMonthWeeks[selectedWeekIndex]);
  } else {
    renderWeeklyPanel(null);
  }
}

function renderDailyChart(expenses, year, month) {
  syncTrendGranularityUI();
  const monthKey = `${year}-${month}`;
  if (monthKey !== lastTrendMonthKey) {
    lastTrendMonthKey = monthKey;
    selectedWeekIndex = null;
  }
  lastTrendYear = year;
  lastTrendMonth = month;

  if (dailyChart) {
    dailyChart.destroy();
    dailyChart = null;
  }

  if (expenses.length === 0) {
    renderWeeklyPanel(null);
    showPlaceholder("dailyTrendChartContainer", "📉", "No expenses recorded this month. Start tracking to see your trend!");
    return;
  }

  const container = document.getElementById("dailyTrendChartContainer");
  let ctx = document.getElementById("dailyExpenseChart");
  if (!ctx && container) {
    container.innerHTML = `<canvas id="dailyExpenseChart"></canvas>`;
    ctx = document.getElementById("dailyExpenseChart");
  }
  if (!ctx) return;

  if (activeTrendGranularity === "weekly") {
    renderWeeklyBarChart(ctx, expenses, year, month);
    return;
  }

  renderWeeklyPanel(null);
  const daysInMonth = new Date(year, month, 0).getDate();
  const labels = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const data = new Array(daysInMonth).fill(0);
  const details = Array.from({ length: daysInMonth }, () => []);

  expenses.forEach((e) => {
    const day = new Date(e.date).getDate();
    if (day >= 1 && day <= daysInMonth) {
      data[day - 1] += e.amount;
      const desc = e.description || e.category;
      details[day - 1].push(`${desc}: ₹${formatINR(e.amount)}`);
    }
  });

  // 2. Detect current month so future days render distinctly (dashed slate, not green ₹0)
  const now = new Date();
  const isCurrentMonth = now.getFullYear() === year && (now.getMonth() + 1) === month;
  const todayDate = isCurrentMonth ? now.getDate() : daysInMonth;
  const isFutureDay = (day) => isCurrentMonth && day > todayDate;

  // 3. Determine Chart Type & Style
  const isMobile = window.innerWidth <= 768;
  const chartType = isMobile ? "bar" : "line";

  const dataset = {
    label: "Daily Expense",
    data: data,
    borderColor: "#34d399",
    borderWidth: isMobile ? 1 : 2,
    backgroundColor: isMobile ? "rgba(52, 211, 153, 0.7)" : "rgba(52, 211, 153, 0.18)",
  };

  if (isMobile) {
    dataset.borderRadius = 6;
    dataset.backgroundColor = labels.map(d =>
      isFutureDay(d) ? "rgba(148, 163, 184, 0.15)" : "rgba(52, 211, 153, 0.7)"
    );
    dataset.borderColor = labels.map(d =>
      isFutureDay(d) ? "rgba(148, 163, 184, 0.3)" : "#34d399"
    );
  } else {
    dataset.tension = 0.35;
    dataset.cubicInterpolationMode = "monotone"; // prevents fake dips/humps on ₹0 days
    dataset.fill = true;
    dataset.pointRadius = labels.map(d => (isFutureDay(d) ? 2.5 : (d === todayDate && isCurrentMonth ? 4.5 : 3)));
    dataset.pointHoverRadius = labels.map(d => (isFutureDay(d) ? 4 : 6));
    dataset.pointBorderColor = labels.map(d =>
      isFutureDay(d) ? "rgba(148, 163, 184, 0.48)" : "#34d399"
    );
    dataset.pointBackgroundColor = labels.map(d =>
      isFutureDay(d)
        ? "rgba(15, 23, 42, 0.9)"
        : (d === todayDate && isCurrentMonth ? "#34d399" : "rgba(16, 185, 129, 0.25)")
    );
    dataset.segment = {
      borderColor: (segCtx) => (isFutureDay(labels[segCtx.p1DataIndex]) ? "rgba(148, 163, 184, 0.38)" : "#34d399"),
      borderDash: (segCtx) => (isFutureDay(labels[segCtx.p1DataIndex]) ? [5, 5] : undefined),
      backgroundColor: (segCtx) => (isFutureDay(labels[segCtx.p1DataIndex]) ? "rgba(0, 0, 0, 0)" : "rgba(52, 211, 153, 0.18)")
    };
  }

  // 4. Render Chart
  dailyChart = new Chart(ctx, {
    type: chartType,
    data: {
      labels: labels,
      datasets: [dataset]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: {
        duration: 1000,
        easing: 'easeOutQuart',
        delay: (context) => {
          if (context.type === 'data' && context.mode === 'default') {
            return context.dataIndex * 50; // Delay each point by 50ms
          }
          return 0;
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: (ttCtx) => {
            const idx = ttCtx.tooltip?.dataPoints?.[0]?.dataIndex;
            const d = idx !== undefined ? labels[idx] : 0;
            return isFutureDay(d) ? "rgba(15, 23, 42, 0.95)" : "rgba(0, 0, 0, 0.95)";
          },
          borderColor: (ttCtx) => {
            const idx = ttCtx.tooltip?.dataPoints?.[0]?.dataIndex;
            const d = idx !== undefined ? labels[idx] : 0;
            return isFutureDay(d) ? "rgba(148, 163, 184, 0.55)" : "#34d399";
          },
          borderWidth: 2,
          cornerRadius: 14,
          padding: 16,
          displayColors: false,
          titleColor: (ttCtx) => {
            const idx = ttCtx.tooltip?.dataPoints?.[0]?.dataIndex;
            const d = idx !== undefined ? labels[idx] : 0;
            return isFutureDay(d) ? "#cbd5e1" : "#34d399";
          },
          bodyColor: "#ffffff",
          titleFont: {
            size: 14,
            weight: "bold"
          },
          bodyFont: {
            size: 13
          },
          callbacks: {
            title: (context) => {
              const day = parseInt(context[0].label, 10);
              const fullDate = new Date(year, month - 1, day);
              const formatted = fullDate.toLocaleDateString("en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric"
              });
              return isFutureDay(day) ? `${formatted} (Upcoming)` : (isCurrentMonth && day === todayDate ? `${formatted} (Today)` : formatted);
            },

            label: (context) => {
              const day = labels[context.dataIndex];
              if (isFutureDay(day)) return "Date hasn't arrived yet";
              return `Total: ₹${formatINR(context.raw)}`;
            },

            afterBody: (context) => {
              const index = context[0].dataIndex;
              const day = labels[index];
              if (isFutureDay(day)) return "";

              const transactions = details[index];
              if (!transactions.length) {
                return ["", "₹0 No-spend day"];
              }

              return [
                "",
                "Transactions:",
                "-------------------------",
                ...transactions
              ];
            }
          }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          grid: { color: "rgba(255, 255, 255, 0.1)" },
          ticks: { color: "rgba(255, 255, 255, 0.7)" }
        },
        x: {
          grid: { display: false },
          ticks: {
            color: (tickCtx) => {
              const d = labels[tickCtx.index];
              if (isFutureDay(d)) return "rgba(148, 163, 184, 0.38)";
              if (isCurrentMonth && d === todayDate) return "#34d399";
              return "rgba(255, 255, 255, 0.7)";
            },
            font: (tickCtx) => {
              const d = labels[tickCtx.index];
              return isCurrentMonth && d === todayDate ? { weight: "bold" } : {};
            }
          }
        }
      },
      onClick: (e, elements) => {
        if (!elements.length) return;

        const index = elements[0].index;
        const day = labels[index];
        if (isFutureDay(day)) return;
        const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

        if (window.innerWidth <= 768) {
          const bubble = document.querySelector(`.day-bubble[data-day="${day}"]`);
          if (bubble) {
            bubble.click(); // Trigger the click logic defined in setupMobileDaySearch
            document.querySelector(".mobile-date-view").scrollIntoView({ behavior: "smooth" });
          }
        } else {
          const cell = document.querySelector(`.calendar-day[data-date="${dateStr}"]`);
          if (cell && !cell.classList.contains("disabled")) {
            selectDate(dateStr, cell);
          }
        }
      }
    }
  });
}

/* ===============================
   CUMULATIVE CHART
================================ */
function renderCumulativeChart(expenses, year, month) {
  if (expenses.length === 0) {
    showPlaceholder("cumulativeChartContainer", "📈", "Log your first expense to see your cumulative spending journey!");
    return;
  }

  const canvas = document.getElementById("cumulativeChart");
  if (!canvas) return;

  const ctx = canvas.getContext("2d");

  if (cumulativeChart) cumulativeChart.destroy();

  const daysInMonth = new Date(year, month, 0).getDate();
  const labels = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  // 1️⃣ Daily totals
  const daily = new Array(daysInMonth).fill(0);
  expenses.forEach(e => {
    const d = new Date(e.date).getDate();
    if (d >= 1 && d <= daysInMonth) daily[d - 1] += e.amount;
  });

  // 2️⃣ Cumulative
  const cumulative = [];
  let sum = 0;
  for (let x of daily) {
    sum += x;
    cumulative.push(sum);
  }

  // 3️⃣ Adjust for current month
  const now = new Date();
  let chartData = cumulative;
  let chartLabels = labels;

  if (now.getFullYear() === year && now.getMonth() + 1 === month) {
    const today = now.getDate();
    let lastTxDay = 0;
    expenses.forEach(e => {
      const d = new Date(e.date).getDate();
      if (d > lastTxDay) lastTxDay = d;
    });
    const cutoff = Math.max(today, lastTxDay);
    chartData = cumulative.slice(0, cutoff);
    chartLabels = labels.slice(0, cutoff);
  }

  const isMobile = window.innerWidth <= 768;

  // 4️⃣ Gradient fill
  const gradient = ctx.createLinearGradient(0, 0, 0, 400);
  gradient.addColorStop(0, "rgba(250, 204, 21, 0.5)");
  gradient.addColorStop(1, "rgba(250, 204, 21, 0.05)");

  cumulativeChart = new Chart(ctx, {
    type: "line",
    data: {
      labels: chartLabels,
      datasets: [{
        label: "Cumulative Spending",
        data: chartData,
        borderColor: "#FACC15",
        backgroundColor: gradient,
        borderWidth: isMobile ? 3 : 4,
        fill: true,
        tension: 0.45,
        pointRadius: isMobile ? 0 : 3,
        pointHoverRadius: 7,
        pointBackgroundColor: "#FACC15"
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,

      interaction: {
        mode: "index",
        intersect: false
      },

      animation: {
        duration: 1600,
        easing: "easeOutCubic"
      },

      plugins: {
        legend: { display: false },

        tooltip: {
          backgroundColor: "rgba(0,0,0,0.9)",
          borderColor: "#FACC15",
          borderWidth: 1,
          cornerRadius: 12,
          padding: 14,
          displayColors: false,
          callbacks: {
            title: (context) => {
              const day = parseInt(context[0].label, 10);
              const fullDate = new Date(year, month - 1, day);
              return fullDate.toLocaleDateString("en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric"
              });
            },
            label: (context) =>
              `Total Till Date: ₹${formatINR(context.raw)}`
          }
        }
      },

      scales: {
        y: {
          beginAtZero: true,
          grid: { color: "rgba(255,255,255,0.05)" },
          ticks: { color: "rgba(255,255,255,0.7)" }
        },
        x: {
          grid: { display: false },
          ticks: { color: "rgba(255,255,255,0.7)" }
        }
      }
    }
  });
}

/* ===============================
   CAROUSEL LOGIC
================================ */
function setupCarousel() {
  const container = document.querySelector(".carousel-container");
  const track = document.getElementById("analyticsTrack");
  const dotsContainer = document.getElementById("carouselDots");
  const slides = document.querySelectorAll(".carousel-slide");

  if (!track || slides.length === 0) return;

  let startX = 0;
  let currentTranslate = 0;
  let prevTranslate = 0;
  let isDragging = false;
  let animationID;

  // Create dots
  dotsContainer.innerHTML = "";
  slides.forEach((_, i) => {
    const dot = document.createElement("div");
    dot.className = `dot ${i === 0 ? "active" : ""}`;
    dot.onclick = () => goToSlide(i);
    dotsContainer.appendChild(dot);
  });

  // Touch + Mouse Support
  track.addEventListener("touchstart", startDrag, { passive: true });
  track.addEventListener("touchmove", drag, { passive: true });
  track.addEventListener("touchend", endDrag, { passive: true });

  track.addEventListener("mousedown", startDrag);
  track.addEventListener("mousemove", drag);
  track.addEventListener("mouseup", endDrag);
  track.addEventListener("mouseleave", endDrag);

  function startDrag(e) {
    isDragging = true;
    startX = getPositionX(e);
    animationID = requestAnimationFrame(animation);
    track.style.transition = "none";
  }

  function drag(e) {
    if (!isDragging) return;
    const currentPosition = getPositionX(e);
    currentTranslate = prevTranslate + currentPosition - startX;
  }

  function endDrag() {
    if (!isDragging) return;
    cancelAnimationFrame(animationID);
    isDragging = false;

    const movedBy = currentTranslate - prevTranslate;

    if (movedBy < -80 && currentSlide < slides.length - 1) {
      currentSlide++;
    }
    if (movedBy > 80 && currentSlide > 0) {
      currentSlide--;
    }

    updateCarousel(true);
  }

  function getPositionX(e) {
    return e.type.includes("mouse") ? e.pageX : e.touches[0].clientX;
  }

  function animation() {
    track.style.transform = `translateX(${currentTranslate}px)`;
    if (isDragging) requestAnimationFrame(animation);
  }

  function updateCarousel(animate = false) {
    track.style.transition = animate ? "transform 0.5s cubic-bezier(.22,.61,.36,1)" : "none";
    track.style.transform = `translateX(-${currentSlide * container.offsetWidth}px)`;
    prevTranslate = -currentSlide * container.offsetWidth;
    currentTranslate = prevTranslate;

    document.querySelectorAll(".dot").forEach((d, i) => {
      d.classList.toggle("active", i === currentSlide);
    });

    slides.forEach((slide, i) => {
      slide.classList.toggle("active-slide", i === currentSlide);
    });

    // Charts are now only rendered once when data is loaded, 
    // preventing re-animation on every swipe/touch.

    updateHeight();
  }

  function updateHeight() {
    const activeSlide = slides[currentSlide];
    if (activeSlide && container) {
      container.style.height = activeSlide.offsetHeight + "px";
    }
  }

  // Expose for dynamic content changes (like histogram expansion)
  window.syncCarouselHeight = updateHeight;

  function goToSlide(index) {
    currentSlide = index;
    updateCarousel(true);
  }

  // Adjust on window resize
  window.addEventListener("resize", () => updateCarousel(false));

  updateCarousel();
}

/* ===============================
   TOAST NOTIFICATION HELPER
================================ */
function showToast(message, type = "error") {
  // 1. Play Beep Sound (Short, subtle alert)
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      gain.gain.setValueAtTime(0.05, ctx.currentTime); // Low volume

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start();
      osc.stop(ctx.currentTime + 0.15); // 150ms duration
    }
  } catch (e) {
    // Ignore audio context errors
  }

  // 2. Create toast element if it doesn't exist
  let toast = document.getElementById("toast-notification");

  if (!toast) {
    toast = document.createElement("div");
    toast.id = "toast-notification";
    document.body.appendChild(toast);
  }

  // Always re-apply responsive styling to adapt to orientation / viewport size
  Object.assign(toast.style, {
    position: "fixed",
    bottom: "28px",
    left: "50%",
    transform: "translateX(-50%) translateY(20px)",
    backdropFilter: "blur(14px)",
    webkitBackdropFilter: "blur(14px)",
    border: "1px solid rgba(255, 255, 255, 0.25)",
    color: "#fff",
    padding: "10px 16px",
    borderRadius: "14px",
    fontSize: "0.88rem",
    fontWeight: "500",
    zIndex: "999999",
    opacity: "0",
    transition: "all 0.35s cubic-bezier(0.175, 0.885, 0.32, 1.275)",
    pointerEvents: "auto",
    whiteSpace: "normal",
    wordBreak: "break-word",
    maxWidth: "min(92vw, 420px)",
    width: "max-content",
    boxSizing: "border-box",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "10px",
    textAlign: "left",
    lineHeight: "1.4"
  });

  // Update style based on type
  if (type === "success") {
    toast.style.background = "rgba(34, 197, 94, 0.92)";
    toast.style.boxShadow = "0 8px 30px rgba(34, 197, 94, 0.35)";
  } else if (type === "info") {
    toast.style.background = "rgba(14, 165, 233, 0.92)";
    toast.style.boxShadow = "0 8px 30px rgba(14, 165, 233, 0.35)";
  } else if (type === "warning") {
    toast.style.background = "rgba(245, 158, 11, 0.92)";
    toast.style.boxShadow = "0 8px 30px rgba(245, 158, 11, 0.35)";
  } else {
    toast.style.background = "rgba(220, 38, 38, 0.92)";
    toast.style.boxShadow = "0 8px 30px rgba(220, 38, 38, 0.35)";
  }

  // 3. Clear timeout and populate text + OK button
  if (toast.hideTimeout) clearTimeout(toast.hideTimeout);

  toast.innerHTML = "";
  const textSpan = document.createElement("span");
  textSpan.style.cssText = "flex: 1; word-break: break-word;";
  textSpan.innerText = message;
  toast.appendChild(textSpan);

  const okBtn = document.createElement("button");
  okBtn.innerText = "OK";
  okBtn.style.cssText = "margin-left: auto; background: rgba(255,255,255,0.22); border: 1px solid rgba(255,255,255,0.5); color: white; padding: 4px 10px; border-radius: 6px; cursor: pointer; font-size: 0.8rem; font-weight: bold; flex-shrink: 0;";
  okBtn.onclick = () => {
    toast.style.opacity = "0";
    toast.style.transform = "translateX(-50%) translateY(20px)";
    if (toast.hideTimeout) clearTimeout(toast.hideTimeout);
  };
  toast.appendChild(okBtn);

  requestAnimationFrame(() => {
    toast.style.opacity = "1";
    toast.style.transform = "translateX(-50%) translateY(0)";
  });

  toast.hideTimeout = setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateX(-50%) translateY(20px)";
  }, 3000);
}

/* ===============================
   PDF GENERATION – MONTHLY REPORT
================================ */

/**
 * Convert image URL to Base64 for jsPDF
 */
async function toDataURL(url) {
  const response = await fetch(url);
  const blob = await response.blob();

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Creates a circular version of an image URL
 */
async function toCircularDataURL(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const size = Math.min(img.width, img.height);
      canvas.width = size;
      canvas.height = size;

      // Draw circular clip
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
      ctx.clip();

      // Draw image centered
      ctx.drawImage(img, (img.width - size) / 2, (img.height - size) / 2, size, size, 0, 0, size, size);

      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = reject;
    img.src = url;
  });
}

async function downloadMonthlyReport(options = {}) {
  const returnBase64 = Boolean(options && options.returnBase64 === true);
  const hasExpenses = Array.isArray(currentMonthExpenses) && currentMonthExpenses.length > 0;
  const hasIncomes = Array.isArray(currentMonthIncomes) && currentMonthIncomes.length > 0;

  if (returnBase64) {
    if (!hasExpenses && !hasIncomes) {
      const [y0, m0] = currentMonth.split("-");
      const mLabel = new Date(Number(y0), Number(m0) - 1, 1).toLocaleString("en-IN", { month: "long" });
      showToast(`No transactions for ${mLabel}.`, "info");
      return null;
    }
  } else if (!hasExpenses) {
    showToast("No transactions to download");
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ compress: true });

  // 1. Fetch User Info for Cover
  let userName = "User";
  let avatarBase64 = null;
  try {
    const userRes = await apiRequest('/auth/me', 'GET', null, { skipLoader: true });
    if (userRes.data) {
      userName = userRes.data.name || "User";
      const userAvatar = userRes.data.avatar || localStorage.getItem("userAvatar");
      if (userAvatar) {
        // Use circular converter
        avatarBase64 = await toCircularDataURL(userAvatar);
      }
    }
  } catch (err) {
    console.warn("Could not fetch user info for PDF", err);
  }

  // 2. Prepare Data for Enhancements
  const incomeVal = parseFloat(document.getElementById("monthlyIncome").innerText.replace(/₹|,/g, "")) || 0;
  const expenseVal = parseFloat(document.getElementById("monthlyExpense").innerText.replace(/₹|,/g, "")) || 0;
  const balanceVal = incomeVal - expenseVal;


  // Top 5 Expenses
  const topExpenses = [...currentMonthExpenses]
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5);

  // Category Color Map (Match Pie Chart colors - spent categories only)
  const colors = ["#7C7CFF", "#22C55E", "#FACC15", "#EF4444", "#38BDF8", "#A78BFA", "#FB923C", "#EC4899"];
  const catColorMap = {};
  currentMonthCategories.filter(c => c.total > 0).forEach((c, i) => {
    catColorMap[c.category] = colors[i % colors.length];
  });

  const [year, month] = currentMonth.split("-");
  const dateObj = new Date(year, month - 1);
  const monthName = dateObj.toLocaleString("en-IN", { month: "long" });

  // Watermark Helper
  const addWatermark = (pDoc) => {
    pDoc.saveGraphicsState();
    pDoc.setFontSize(40);
    pDoc.setTextColor(230, 230, 230);
    pDoc.setFont("helvetica", "bold");
    pDoc.setGState(new pDoc.GState({ opacity: 0.1 }));
    pDoc.text("DHANREKHA VERIFIED", 105, 150, { align: "center", angle: 45 });
    pDoc.restoreGraphicsState();
  };

  /* =========================================
     PAGE 1: PREMIUM COVER PAGE (ENHANCED)
  ========================================= */

  // Background
  doc.setFillColor(15, 32, 39);
  doc.rect(0, 0, 210, 297, "F");

  // Decorative Accent
  doc.setFillColor(34, 197, 94);
  doc.triangle(170, 297, 210, 297, 210, 250, "F");

  // App Logo
  try {
    const logo = await toDataURL("assets/logo1.png");
    doc.addImage(logo, "PNG", 85, 40, 40, 40, "dr_logo", "FAST");
  } catch { }

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(40);
  doc.text("DhanRekha", 105, 100, { align: "center" });

  doc.setFontSize(16);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(34, 197, 94);
  doc.text("MONTHLY FINANCIAL STATEMENT", 105, 112, { align: "center" });

  doc.setDrawColor(255, 255, 255, 0.2);
  doc.setLineWidth(0.5);
  doc.line(60, 120, 150, 120);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(28);
  doc.setFont("helvetica", "bold");
  doc.text(`${monthName.toUpperCase()} ${year}`, 105, 140, { align: "center" });

  // User Section
  const avatarY = 195;
  if (avatarBase64) {
    // Outer white ring
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(1.5);
    doc.circle(105, avatarY, 26, "S");
    // Image 
    try {
      // Just add the image (it's already cropped to a circle by canvas)
      doc.addImage(avatarBase64, "PNG", 81, avatarY - 24, 48, 48, "dr_avatar", "FAST");
    } catch (e) {
      doc.setDrawColor(255, 255, 255);
      doc.setLineWidth(1.5);
      doc.circle(105, avatarY, 26, "S");
      // Draw a manual vector silhouette 
      doc.setFillColor(200, 200, 200);
      doc.circle(105, avatarY - 8, 8, "F"); // Head
      doc.ellipse(105, avatarY + 12, 16, 10, "F"); // Body
    }
  } else {
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(1.5);
    doc.circle(105, avatarY, 26, "S");
    // Draw a manual vector silhouette 
    doc.setFillColor(200, 200, 200);
    doc.circle(105, avatarY - 8, 8, "F"); // Head
    doc.ellipse(105, avatarY + 12, 16, 10, "F"); // Body
  }

  doc.setFontSize(22);
  doc.setTextColor(255, 255, 255);
  doc.text(userName, 105, avatarY + 45, { align: "center" });

  doc.setFontSize(12);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(160, 160, 160);
  doc.text("Monthly Report", 105, avatarY + 55, { align: "center" });

  // Footer on cover
  doc.setFontSize(10);
  doc.setTextColor(100, 100, 100);
  doc.text(`Generated on ${new Date().toLocaleDateString("en-IN")}`, 105, 280, { align: "center" });
  doc.text("DhanRekha • Where Your Money Tells a Story", 105, 287, { align: "center" });

  // Start actual report on next page
  doc.addPage();

  /* ===============================
     PAGE 2+: REPORT CONTENT
  ================================ */

  doc.setFillColor(15, 32, 39);
  doc.rect(0, 0, 210, 40, "F");

  // Logo
  try {
    const logo = await toDataURL("assets/logo1.png");
    doc.addImage(logo, "PNG", 14, 8, 24, 24, "dr_logo", "FAST");
  } catch { }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.setTextColor(34, 197, 94);
  doc.text("DhanRekha", 44, 20);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(12);
  doc.setTextColor(255);
  doc.text("Monthly Report", 44, 30);

  doc.setFontSize(16);
  doc.text(`${monthName} ${year}`, 196, 25, { align: "right" });

  addWatermark(doc);

  /* ===============================
     SUMMARY
  ================================ */


  const incomeText = formatINR(incomeVal);
  const expenseText = formatINR(expenseVal);
  const balanceText = formatINR(balanceVal);

  doc.setFontSize(11);
  doc.setTextColor(0);
  doc.setFont("helvetica", "bold");
  doc.text("PURSE SUMMARY", 14, 48);
  doc.setFont("helvetica", "normal");

  doc.text(`Total Income: ${incomeText}`, 14, 54);
  doc.text(`Total Expense: ${expenseText}`, 80, 54);

  doc.setTextColor(balanceVal < 0 ? 220 : 22, balanceVal < 0 ? 38 : 163, balanceVal < 0 ? 38 : 74);
  doc.text(`Balance: ${balanceText}`, 150, 54);
  doc.setTextColor(0);

  /* ===============================
     PREPARED FOR 
  ================================ */

  doc.setFontSize(10);
  doc.setTextColor(80);
  doc.text(`Prepared for: ${userName}`, 14, 60);
  doc.setTextColor(0);

  doc.setFont("helvetica", "bold");
  doc.text("TOP 5 EXPENSES", 14, 70);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);

  let txY = 76;
  topExpenses.forEach((tx, i) => {
    const color = catColorMap[tx.category] || "#9ca3af";
    doc.setFillColor(color);
    doc.circle(16, txY - 1, 1, "F"); // Category color dot

    doc.text(`${tx.description || tx.category}`, 20, txY);
    doc.text(`${formatINR(tx.amount)}`, 130, txY, { align: "right" });
    doc.setFontSize(8);
    doc.setTextColor(100);
    doc.text(`${tx.category} • ${new Date(tx.date).toLocaleDateString("en-IN")}`, 140, txY);
    doc.setFontSize(10);
    doc.setTextColor(0);
    txY += 6;
  });




  /* ===============================
     JOURNEY OF YOUR MONEY (Ledger)
  =============================== */
  let journeyY = 135;
  doc.setFont("helvetica", "bold");
  doc.text("JOURNEY OF YOUR MONEY", 14, journeyY);
  doc.setFont("helvetica", "normal");
  journeyY += 6;

  const drawLedgerRow = (label, amount, symbol, color) => {
    doc.setTextColor(100);
    doc.text(label, 20, journeyY);
    doc.setTextColor(...color);
    doc.text(`${symbol} ${formatINR(Math.abs(amount))}`, 130, journeyY, { align: "right" });
    journeyY += 6;
  };

  drawLedgerRow("Total Monthly Earnings", incomeVal, "(+)", [34, 197, 94]);
  drawLedgerRow("Total Monthly Spending", expenseVal, "(-)", [239, 68, 68]);

  doc.setDrawColor(200);
  journeyY += 2; // Add a bit of space before the line
  doc.line(20, journeyY, 130, journeyY);
  journeyY += 6; // Add space after the line before the final row

  doc.setFont("helvetica", "bold");
  drawLedgerRow("Final Closing Balance", balanceVal, "(=)", balanceVal < 0 ? [239, 68, 68] : [34, 197, 94]);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(0);

  /* ===============================
     CATEGORY SUMMARY (8)
  ================================ */

  const categoryTotals = {};
  currentMonthExpenses.forEach(tx => {
    categoryTotals[tx.category] =
      (categoryTotals[tx.category] || 0) + tx.amount;
  });

  /* ===============================
     CHART GENERATION
  ================================ */

  let chartImg = null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1200; // High resolution for print
    canvas.height = 600;
    const ctx = canvas.getContext("2d");

    const sortedCats = Object.entries(categoryTotals).sort(([, a], [, b]) => b - a);
    const chartLabels = sortedCats.map(([k, v]) => `${k} - ${formatINR(v)}`);
    const chartData = sortedCats.map(([, v]) => v);

    new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: chartLabels,
        datasets: [{
          data: chartData,
          backgroundColor: ["#7C7CFF", "#22C55E", "#FACC15", "#EF4444", "#38BDF8", "#A78BFA", "#FB923C", "#EC4899"],
          borderWidth: 2,
          borderColor: '#ffffff'
        }]
      },
      options: {
        responsive: false,
        animation: false,
        cutout: '45%',
        plugins: {
          legend: { position: 'right', labels: { color: '#1f2937', font: { size: 24, family: 'Helvetica' }, padding: 30, boxWidth: 30 } },
          title: { display: true, text: 'Expense Distribution', color: '#111827', font: { size: 32, weight: 'bold', family: 'Helvetica' }, padding: { bottom: 30 } }
        },
        layout: { padding: 40 }
      }
    });

    // Fill background white (Chart.js is transparent by default)
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    chartImg = canvas.toDataURL("image/jpeg", 0.78);
  } catch (err) { console.warn("Chart generation failed:", err); }

  let nextY = journeyY + 10;
  if (chartImg) {
    const pageHeight = doc.internal.pageSize.getHeight();
    if (nextY + 80 > pageHeight - 20) { doc.addPage(); nextY = 20; }
    doc.addImage(chartImg, 'JPEG', 15, nextY, 180, 80, undefined, 'FAST');
    nextY += 90;
  }

  /* ===============================
     DAY OF WEEK BAR CHART
  ================================ */
  let barChartImg = null;
  const dayOfWeekTotals = new Array(7).fill(0);
  currentMonthExpenses.forEach(tx => {
    const day = new Date(tx.date).getDay(); // 0=Sun, 1=Mon, ...
    dayOfWeekTotals[day] += tx.amount;
  });

  try {
    const barCanvas = document.createElement("canvas");
    barCanvas.width = 1200;
    barCanvas.height = 600;
    const barCtx = barCanvas.getContext("2d");

    new Chart(barCtx, {
      type: 'bar',
      data: {
        labels: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        datasets: [{
          label: 'Total Spending',
          data: dayOfWeekTotals,
          backgroundColor: 'rgba(34, 197, 94, 0.7)',
          borderColor: 'rgba(34, 197, 94, 1)',
          borderWidth: 2,
          borderRadius: 6,
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: false,
        animation: false,
        plugins: {
          legend: { display: false },
          title: { display: true, text: 'Spending by Day of the Week', color: '#111827', font: { size: 32, weight: 'bold', family: 'Helvetica' }, padding: { bottom: 30 } }
        },
        scales: {
          x: { beginAtZero: true, ticks: { color: '#374151', font: { size: 20, family: 'Helvetica' }, callback: (value) => `${formatINR(value)}` }, grid: { color: '#e5e7eb' } },
          y: { ticks: { color: '#1f2937', font: { size: 24, family: 'Helvetica' } }, grid: { display: false } }
        },
        layout: { padding: 40 }
      }
    });

    barCtx.globalCompositeOperation = 'destination-over';
    barCtx.fillStyle = '#ffffff';
    barCtx.fillRect(0, 0, barCanvas.width, barCanvas.height);
    barChartImg = barCanvas.toDataURL("image/jpeg", 0.78);
  } catch (err) { console.warn("Bar chart generation failed:", err); }

  if (barChartImg) {
    const pageHeight = doc.internal.pageSize.getHeight();
    if (nextY + 90 > pageHeight - 20) { doc.addPage(); nextY = 20; }

    // Chart on Left (Reduced width to make room for text)
    doc.addImage(barChartImg, 'JPEG', 15, nextY, 120, 70, undefined, 'FAST');

    // Calculations on Right
    doc.setFontSize(10);
    doc.setTextColor(0);
    doc.setFont("helvetica", "bold");
    doc.text("Weekly Breakdown", 145, nextY + 10);

    doc.setFont("helvetica", "normal");
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    let textY = nextY + 20;
    days.forEach((day, index) => {
      const amount = dayOfWeekTotals[index];
      doc.text(`${day}: ${formatINR(amount)}`, 145, textY);
      textY += 7;
    });

    nextY += 85;
  }

  // Always start Transactions Table on a new page
  doc.addPage();
  nextY = 20;

  /* ===============================
     TRANSACTIONS TABLE (CR + DR, 01 -> Last)
  ================================ */

  const fmtPdfDate = (raw) => {
    const s = String(raw || "");
    const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) return `${isoMatch[3]}-${isoMatch[2]}-${isoMatch[1]}`;
    const d = new Date(raw);
    if (isNaN(d.getTime())) return "-";
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    return `${dd}-${mm}-${d.getFullYear()}`;
  };

  const mergedPdfTxns = [
    ...(Array.isArray(currentMonthExpenses) ? currentMonthExpenses : []).map(tx => ({
      ts: new Date(tx.date).getTime() || 0,
      date: fmtPdfDate(tx.date),
      type: "DR",
      amount: formatINR(tx.amount),
      category: tx.category || "-"
    })),
    ...(Array.isArray(currentMonthIncomes) ? currentMonthIncomes : []).map(inc => ({
      ts: new Date(inc.date).getTime() || 0,
      date: fmtPdfDate(inc.date),
      type: "CR",
      amount: formatINR(inc.amount),
      category: inc.source || "Income"
    }))
  ].sort((a, b) => a.ts - b.ts);

  const tableData = mergedPdfTxns.map(row => [
    row.date,
    row.type,
    row.amount,
    row.category
  ]);

  doc.autoTable({
    startY: nextY,
    head: [["Date", "Type", "Amount", "Category"]],
    body: tableData,
    theme: "grid",
    headStyles: { fillColor: [20, 83, 45], textColor: 255 },
    columnStyles: {
      0: { halign: "center", cellWidth: 28 },
      1: { halign: "center", fontStyle: "bold", cellWidth: 18 },
      2: { halign: "right", fontStyle: "bold", cellWidth: 38 }
    },
    didParseCell: (data) => {
      if (data.section !== "body") return;
      const rowType = mergedPdfTxns[data.row.index]?.type;
      const isCredit = rowType === "CR";
      if (isCredit) {
        data.cell.styles.fillColor = [240, 253, 244];
      }
      if (data.column.index === 1 || data.column.index === 2) {
        data.cell.styles.textColor = isCredit ? [22, 163, 74] : [220, 38, 38];
      }
    },

    /* ===============================
       PAGE HEADER + FOOTER (6)
    ================================ */

    didDrawPage: data => {
      const h = doc.internal.pageSize.getHeight();
      const w = doc.internal.pageSize.getWidth();



      // Footer
      doc.setFontSize(8);
      doc.text(
        "DhanRekha • Where Your Money Tells a Story",
        w / 2,
        h - 5,
        { align: "center" }
      );

      doc.text(`Page ${data.pageNumber}`, w - 14, h - 10, { align: "right" });
      addWatermark(doc);
      doc.text(new Date().toLocaleString("en-IN"), 14, h - 10);
    }
  });

  /* ===============================
     SAVE OR RETURN BASE64
  ================================ */

  const pdfFilename = `DhanRekha_Monthly_Report_${userName}_${monthName}_${year}.pdf`;
  if (returnBase64) {
    return {
      pdfBase64: doc.output("datauristring"),
      pdfFilename,
      monthName,
      month: Number(month),
      year: Number(year)
    };
  }

  doc.save(pdfFilename);
  notifyActivityEvent('report_downloaded', { label: `Monthly Report PDF • ${monthName} ${year}`, url: '/monthly' });
  showToast("Downloading report...", "success");
}

function closeEmailStatementModal() {
  if (emailStatementModal) emailStatementModal.classList.remove("open");
}

async function openEmailStatementModal() {
  if (isSendingStatementEmail) return;

  const [yStr, mStr] = (currentMonth || "").split("-");
  const yNum = Number(yStr);
  const mNum = Number(mStr);
  const monthLabel = (yNum && mNum)
    ? new Date(yNum, mNum - 1, 1).toLocaleString("en-IN", { month: "long" })
    : "this month";

  const hasExpenses = Array.isArray(currentMonthExpenses) && currentMonthExpenses.length > 0;
  const hasIncomes = Array.isArray(currentMonthIncomes) && currentMonthIncomes.length > 0;

  // Fetch user profile to check demo / emailVerified status
  let user = cachedStatementUser;
  if (!user) {
    try {
      const userRes = await apiRequest('/auth/me', 'GET', null, { skipLoader: true });
      user = userRes?.data || null;
      if (user) cachedStatementUser = user;
    } catch (err) {
      showToast(err.message || "Could not verify your account email.", "error");
      return;
    }
  }

  const emailLower = String(user?.email || "").trim().toLowerCase();
  if (user?.isDemo === true || emailLower === "demouser@mail.com") {
    showToast("This is a demo account. Sign up to email statements.", "info");
    return;
  }

  if (user?.emailVerified !== true || !emailLower) {
    showToast("Please verify your email in Profile first.", "error");
    return;
  }

  if (!hasExpenses && !hasIncomes) {
    showToast(`No transactions for ${monthLabel}.`, "info");
    return;
  }

  if (emailStatementPeriod) emailStatementPeriod.textContent = `${monthLabel} ${yNum}`;
  if (emailStatementRecipient) emailStatementRecipient.textContent = user.email;
  if (emailStatementModal) emailStatementModal.classList.add("open");
}

function setEmailBtnSending(sending) {
  isSendingStatementEmail = sending;
  if (emailStatementBtn) {
    emailStatementBtn.classList.toggle("is-sending", sending);
    emailStatementBtn.disabled = sending;
    emailStatementBtn.setAttribute("aria-busy", sending ? "true" : "false");
    emailStatementBtn.innerHTML = sending
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"></path></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"></rect><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"></path></svg>`;
  }
  if (emailStatementSendBtn) {
    emailStatementSendBtn.disabled = sending;
    emailStatementSendBtn.textContent = sending ? "Sending..." : "Send Email";
  }
  if (emailStatementCancelBtn) emailStatementCancelBtn.disabled = sending;
}

async function confirmSendEmailStatement() {
  if (isSendingStatementEmail) return;

  setEmailBtnSending(true);
  try {
    const built = await downloadMonthlyReport({ returnBase64: true });
    if (!built || !built.pdfBase64) {
      closeEmailStatementModal();
      return;
    }

    const res = await apiRequest('/expenses/email-statement', 'POST', {
      month: built.month,
      year: built.year,
      pdfBase64: built.pdfBase64
    }, { skipLoader: true });

    closeEmailStatementModal();
    showToast(res?.message || `${built.monthName} ${built.year} statement & PDF sent.`, "success");
    notifyActivityEvent('report_downloaded', { label: `Statement Emailed • ${built.monthName} ${built.year}`, url: '/monthly' });
  } catch (err) {
    showToast(err.message || "Could not send statement email.", "error");
  } finally {
    setEmailBtnSending(false);
  }
}

/* ===============================
   ADD EXPENSE LOGIC (Dynamic)
================================ */

async function populateCategorySelect() {
  const select = document.getElementById("expenseCategory");
  if (!select) return;

  try {
    let res;
    try {
      res = await apiRequest("/categories");
    } catch (e) {
      res = await apiRequest("/expenses/categories");
    }

    select.innerHTML = '<option value="" disabled selected>Select Category</option>';
    if (res.data && Array.isArray(res.data)) {
      allUserCategoryItems = res.data.map(c => (
        typeof c === 'string'
          ? { name: c, icon: '🏷️' }
          : { _id: c._id, name: c.name, icon: c.icon || '🏷️', isSystem: !!c.isSystem }
      ));
      res.data.forEach(c => {
        const catName = typeof c === 'string' ? c : c.name;
        const option = document.createElement("option");
        option.value = catName;
        option.textContent = catName;
        select.appendChild(option);
      });
    }
  } catch (err) {
    console.error("Failed to load categories", err);
  }
}

window.resetMonthlyExpenseForm = function () {
  const amtInput = document.getElementById("expenseAmount");
  const descInput = document.getElementById("expenseDesc");
  const catInput = document.getElementById("expenseCategory");
  const editIdInput = document.getElementById("editExpenseId");
  const dateInput = document.getElementById("expenseDate");
  const patchCheckbox = document.getElementById("saveAsPatchCheckbox");
  const patchNameWrapper = document.getElementById("savePatchNameWrapper");
  const patchCustomName = document.getElementById("savePatchCustomName");
  const titleEl = document.getElementById("expenseModalTitle");
  const saveBtn = document.getElementById("saveExpenseBtn");

  if (amtInput) {
    amtInput.value = "";
    amtInput.classList.remove("field-patch-glow");
  }
  if (descInput) {
    descInput.value = "";
    descInput.classList.remove("field-patch-glow");
  }
  if (catInput) {
    catInput.selectedIndex = 0;
    catInput.value = "";
    catInput.disabled = false;
    catInput.classList.remove("field-patch-glow");
  }
  if (editIdInput) editIdInput.value = "";
  if (patchCheckbox) {
    patchCheckbox.checked = false;
    delete patchCheckbox.dataset.patchName;
  }
  if (patchNameWrapper) patchNameWrapper.style.display = "none";
  if (patchCustomName) patchCustomName.value = "";

  // Reset to current date (today) in local YYYY-MM-DD
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  const todayIso = `${year}-${month}-${day}`;
  if (dateInput) {
    dateInput.value = todayIso;
    dateInput.disabled = false;
    dateInput.style.cursor = "pointer";
  }

  if (titleEl) titleEl.innerText = "Add Expense";
  if (saveBtn) {
    saveBtn.innerText = "Save";
    saveBtn.style.background = "";
    saveBtn.style.color = "";
    saveBtn.classList.remove("btn-save-patch-pulse");
  }
  if (window.clearActivePatch) window.clearActivePatch();
};

let categoriesLoadedOnce = false;
async function ensureCategoriesLoaded() {
  if (categoriesLoadedOnce) return;
  await populateCategorySelect();
  const select = document.getElementById("expenseCategory");
  if (select && select.options.length > 1) {
    categoriesLoadedOnce = true;
  }
}
window.ensureCategoriesLoaded = ensureCategoriesLoaded;

window.openAddExpenseModal = function (dateStr) {
  if (isActiveMonthLocked()) {
    window.promptAuditUnlock();
    return;
  }
  window._activeExpenseSource = null;
  ensureCategoriesLoaded();
  const modal = document.getElementById("expenseModal");
  const dateInput = document.getElementById("expenseDate");

  if (!modal || !dateInput) return;

  window.resetMonthlyExpenseForm();

  // Scope date picker min/max to the currently viewed month
  const titleText = document.getElementById("pageMonthTitle")?.innerText || "";
  const parsedView = titleText ? new Date(`${titleText} 1`) : new Date();
  const viewDate = isNaN(parsedView.getTime()) ? new Date() : parsedView;
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const lastDay = new Date(year, month + 1, 0).getDate();

  dateInput.min = `${year}-${String(month + 1).padStart(2, "0")}-01`;
  dateInput.max = `${year}-${String(month + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

  // Resolve target date: explicit arg > selected calendar cell > active mobile bubble > today / 1st of month
  let valStr = "";
  if (typeof dateStr === "string" && dateStr.trim()) {
    valStr = dateStr.trim();
  } else {
    const selectedCell = document.querySelector(".calendar-day.selected");
    const activeMobileBubble = document.querySelector(".day-bubble.active");
    if (selectedCell && selectedCell.dataset.date) {
      valStr = selectedCell.dataset.date;
    } else if (activeMobileBubble && activeMobileBubble.dataset.date) {
      valStr = activeMobileBubble.dataset.date;
    } else {
      const today = new Date();
      const initialDate = (today.getFullYear() === year && today.getMonth() === month) ? today : viewDate;
      valStr = `${initialDate.getFullYear()}-${String(initialDate.getMonth() + 1).padStart(2, "0")}-${String(initialDate.getDate()).padStart(2, "0")}`;
    }
  }

  dateInput.value = valStr;
  dateInput.disabled = false;
  dateInput.style.cursor = "pointer";
  document.getElementById("expenseCategory").disabled = false;
  document.getElementById("expenseDesc").disabled = false;
  document.getElementById("expenseModalTitle").innerText = "Add Expense";
  document.getElementById("editExpenseId").value = "";
  resetAttachmentPicker(null);

  // Show patches row for Add Expense
  const patchesWrapper = document.getElementById("expensePatchesWrapper");
  if (patchesWrapper) patchesWrapper.style.display = "";
  const savePatchRow = document.querySelector(".save-as-patch-row");
  if (savePatchRow) savePatchRow.style.display = "";
  const patchCheckbox = document.getElementById("saveAsPatchCheckbox");
  if (patchCheckbox) {
    patchCheckbox.checked = false;
    delete patchCheckbox.dataset.patchName;
  }
  const patchNameWrapper = document.getElementById("savePatchNameWrapper");
  if (patchNameWrapper) patchNameWrapper.style.display = "none";
  const patchCustomName = document.getElementById("savePatchCustomName");
  if (patchCustomName) patchCustomName.value = "";
  if (window.renderExpensePatches) window.renderExpensePatches();

  const btn = document.getElementById("saveExpenseBtn");
  if (btn) {
    btn.innerText = "Save";
    btn.style.background = "";
    btn.style.color = "";
  }

  modal.classList.remove("hidden");
  document.body.classList.add("modal-open");
};

window.closeExpenseModal = function () {
  if (typeof window.cancelPatchFlow === "function") {
    window.cancelPatchFlow({ reason: "silent" });
  }
  window._activeExpenseSource = null;
  const modal = document.getElementById("expenseModal");
  if (modal) {
    modal.classList.add("hidden");
    document.body.classList.remove("modal-open");
    window.resetMonthlyExpenseForm();
  }
};

/* ===============================
   ADD INCOME LOGIC
================================ */
window.openAddIncomeModal = function (dateStr) {
  const modal = document.getElementById("incomeModal");
  const dateInput = document.getElementById("incomeDate");

  if (!dateStr) {
    const title = document.getElementById("pageMonthTitle")?.innerText;
    let viewDate = title ? new Date(title + " 1") : new Date();
    const today = new Date();
    if (today.getFullYear() === viewDate.getFullYear() && today.getMonth() === viewDate.getMonth()) {
      viewDate = today;
    }
    const y = viewDate.getFullYear();
    const m = String(viewDate.getMonth() + 1).padStart(2, "0");
    const d = String(viewDate.getDate()).padStart(2, "0");
    dateStr = `${y}-${m}-${d}`;

    if (dateInput) {
      const lastDay = new Date(y, viewDate.getMonth() + 1, 0).getDate();
      dateInput.min = `${y}-${m}-01`;
      dateInput.max = `${y}-${m}-${String(lastDay).padStart(2, "0")}`;
    }
  }

  if (modal && dateInput) {
    dateInput.value = dateStr;
    modal.classList.remove("hidden");
    document.body.classList.add("modal-open");
  }
};

window.closeIncomeModal = function () {
  const modal = document.getElementById("incomeModal");
  if (modal) {
    modal.classList.add("hidden");
    document.body.classList.remove("modal-open");
    document.getElementById("incomeAmount").value = "";
    document.getElementById("incomeSource").value = "";
  }
};

window.saveIncome = async function () {
  const amount = document.getElementById("incomeAmount").value;
  const source = document.getElementById("incomeSource").value;
  const date = document.getElementById("incomeDate").value;

  if (!amount || !date) {
    showToast("Amount and date are required", "error");
    return;
  }

  try {
    await apiRequest("/income", "POST", { amount, source, date });
    showToast("Income added successfully", "success");
    closeIncomeModal();
    loadMonthlyData();
  } catch (err) {
    showToast(err.message, "error");
  }
};

window.openEditExpenseModal = async function (id) {
  const tx = currentMonthExpenses.find(e => e._id === id);
  if (!tx) return;

  await ensureCategoriesLoaded();
  const modal = document.getElementById("expenseModal");

  document.getElementById("expenseAmount").value = tx.amount;
  document.getElementById("expenseCategory").value = tx.category;
  // Format date for input type="date" (YYYY-MM-DD)
  document.getElementById("expenseDate").value = new Date(tx.date).toISOString().split('T')[0];
  document.getElementById("expenseDesc").value = tx.description || "";
  document.getElementById("editExpenseId").value = tx._id;
  resetAttachmentPicker(tx.attNo || null);

  document.getElementById("expenseModalTitle").innerText = "Edit Expense";
  const patchesWrapper = document.getElementById("expensePatchesWrapper");
  if (patchesWrapper) patchesWrapper.style.display = "none";
  const savePatchRow = document.querySelector(".save-as-patch-row");
  if (savePatchRow) savePatchRow.style.display = "none";
  const patchNameWrapper = document.getElementById("savePatchNameWrapper");
  if (patchNameWrapper) patchNameWrapper.style.display = "none";
  if (document.getElementById("saveExpenseBtn")) {
    const btn = document.getElementById("saveExpenseBtn");
    btn.innerText = "Update";
    btn.style.background = "#3b82f6"; // Blue color for Update
    btn.style.color = "white";
  }

  // Edit Mode
  document.getElementById("expenseCategory").disabled = true;
  document.getElementById("expenseDate").disabled = true;
  document.getElementById("expenseDesc");
  document.getElementById("expenseDate").style.cursor = "not-allowed";

  modal.classList.remove("hidden");
  document.body.classList.add("modal-open");
};

window.saveExpense = async function () {
  if (typeof window.shouldBlockOrPausePatchSave === "function" && window.shouldBlockOrPausePatchSave()) {
    return;
  }
  const amount = document.getElementById("expenseAmount").value;
  const category = document.getElementById("expenseCategory").value;
  const date = document.getElementById("expenseDate").value;
  const description = document.getElementById("expenseDesc").value;
  const editId = document.getElementById("editExpenseId").value;
  const saveBtn = document.getElementById("saveExpenseBtn");

  if (!amount || !category || !date) {
    showToast("Amount and category are required", "error");
    return;
  }

  try {
    // Disable button to prevent double-click duplicates
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerText = "Saving...";
    }

    const expenseSource = window._activeExpenseSource || 'monthly';
    window._activeExpenseSource = null;

    const attNo = await resolveAttachmentBeforeSave(date);

    if (editId) {
      // Update in place via PUT so budget check runs and only one "Expense Updated" notification fires
      const updateBody = { amount, category, date, description };
      if (attNo !== undefined) updateBody.attNo = attNo;
      await apiRequest(`/expenses/${editId}`, "PUT", updateBody);
      showToast("Expense updated successfully", "success");
    } else {
      // Create new expense
      const createBody = { amount, category, date, description, source: expenseSource };
      if (attNo !== undefined) createBody.attNo = attNo;
      await apiRequest("/expenses", "POST", createBody);
      const saveAsPatch = document.getElementById("saveAsPatchCheckbox")?.checked;
      if (saveAsPatch && window.saveCurrentAsPatch) {
        const customPatchName = document.getElementById("savePatchCustomName")?.value?.trim()
          || document.getElementById("saveAsPatchCheckbox")?.dataset?.patchName
          || description
          || category;
        window.saveCurrentAsPatch(customPatchName, amount, category, description);
      }
      showToast("Expense added successfully", "success");
    }

    closeExpenseModal();
    loadMonthlyData();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    // Re-enable button
    if (saveBtn) {
      saveBtn.disabled = false;
      // If editId is still present (error case), keep "Update", otherwise "Save"
      saveBtn.innerText = document.getElementById("editExpenseId").value ? "Update" : "Save";
    }
  }
};


/* ===============================
   DELETE TRANSACTION LOGIC
================================ */

window.openDeleteConfirmation = function (id) {
  const tx = currentMonthExpenses.find(t => t._id === id);
  if (!tx) return;

  const modal = document.getElementById("deleteConfirmModal");
  const details = document.getElementById("deleteDetails");
  const confirmBtn = document.getElementById("confirmDeleteBtn");

  // Calculate projected balance (Current + Expense Amount)
  const balanceText = document.getElementById("monthlyBalance").innerText.replace(/[^\d.-]/g, '');
  const currentBalance = parseFloat(balanceText) || 0;
  const newBalance = currentBalance + tx.amount;

  details.innerHTML = `
    <div style="margin-bottom: 8px;"><strong>Transaction:</strong> ${tx.category} (₹${formatINR(tx.amount)})</div>
    <div style="margin-bottom: 8px;"><strong>Date:</strong> ${new Date(tx.date).toLocaleDateString('en-IN')}</div>
    <div style="margin-top: 15px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.1); font-size: 0.9rem;">
      Current Balance: <span style="color: #fff;">₹${formatINR(currentBalance)}</span><br>
      <span style="color: #34d399; font-weight:bold;">New Balance after delete: ₹${formatINR(newBalance)}</span>
    </div>
  `;

  confirmBtn.onclick = () => executeDelete(id);
  modal.classList.remove("hidden");
};

async function executeDelete(id) {
  const idx = currentMonthExpenses.findIndex(t => t._id === id);
  const snapshot = idx !== -1 ? currentMonthExpenses[idx] : null;
  document.getElementById("deleteConfirmModal")?.classList.add("hidden");

  if (!snapshot) {
    try {
      await apiRequest(`/expenses/${id}`, "DELETE");
      loadMonthlyData();
    } catch (err) {
      showToast("Failed to delete: " + err.message, "error");
    }
    return;
  }

  // Optimistically hide row locally — DO NOT call DELETE or send any notification until 5s Undo expires!
  currentMonthExpenses.splice(idx, 1);
  const activeDateStr = document.querySelector(".calendar-day.selected")?.dataset.date
    || new Date(snapshot.date).toISOString().split("T")[0];
  const refreshActiveDateView = () => {
    if (typeof renderMobileTransactions === "function") renderMobileTransactions(activeDateStr);
    const desktopCell = document.querySelector(`.calendar-day[data-date="${activeDateStr}"]`);
    if (desktopCell && typeof selectDate === "function") selectDate(activeDateStr, desktopCell);
  };
  refreshActiveDateView();

  showUndoToast(
    `Deleting ₹${formatINR(snapshot.amount)} • ${snapshot.category}`,
    {
      duration: 5000,
      onUndo: () => {
        // Restore cleanly in memory — ZERO DELETE, ZERO POST, ZERO false notification!
        if (!currentMonthExpenses.some(t => t._id === snapshot._id)) {
          currentMonthExpenses.splice(Math.min(idx, currentMonthExpenses.length), 0, snapshot);
        }
        refreshActiveDateView();
      },
      onCommit: async () => {
        // Actually delete from MongoDB only after the 5-second Undo window finishes
        await apiRequest(`/expenses/${id}`, "DELETE");
        loadMonthlyData();
      }
    }
  );
}

/* ===============================
   DRAG AND DROP LOGIC (Desktop)
================================ */

let draggedTxId = null;

window.handleDragStart = function (e, id) {
  draggedTxId = id;
  e.dataTransfer.effectAllowed = "copy";
  e.dataTransfer.setData("text/plain", id);
};

window.allowDrop = function (e) {
  e.preventDefault();
  const cell = e.target.closest('.calendar-day');
  if (cell && !cell.classList.contains('disabled')) {
    cell.classList.add('drag-over');
    e.dataTransfer.dropEffect = "copy";
  }
};

window.handleDragLeave = function (e) {
  const cell = e.target.closest('.calendar-day');
  if (cell) {
    cell.classList.remove('drag-over');
  }
};

window.handleDrop = function (e) {
  e.preventDefault();
  const cell = e.target.closest('.calendar-day');
  if (!cell) return;

  cell.classList.remove('drag-over');

  const targetDate = cell.dataset.date;
  if (!draggedTxId || !targetDate) return;
  if (isActiveMonthLocked()) {
    showToast("This month is locked. Unlock to edit or delete.", "error");
    return;
  }

  // Find transaction details
  const tx = currentMonthExpenses.find(t => t._id === draggedTxId);
  if (!tx) return;

  // Check if moving to same date
  const sourceDate = new Date(tx.date).toISOString().split('T')[0];
  if (sourceDate === targetDate) return;

  openCopyConfirmation(tx, targetDate);
};

function openCopyConfirmation(tx, targetDate) {
  const modal = document.getElementById("copyConfirmModal");
  const details = document.getElementById("copyDetails");
  const confirmBtn = document.getElementById("confirmCopyBtn");

  // Calculate remaining purse (Monthly Balance)
  // Note: Moving within the same month doesn't change the total balance, 
  // but we show it for validation/context.
  const balanceText = document.getElementById("monthlyBalance").innerText;

  details.innerHTML = `
    <div style="margin-bottom: 8px;"><strong>Transaction:</strong> ${tx.category} (₹${formatINR(tx.amount)})</div>
    <div style="margin-bottom: 8px;"><strong>From:</strong> ${new Date(tx.date).toLocaleDateString('en-IN')}</div>
    <div style="margin-bottom: 8px; color: #34d399;"><strong>To:</strong> ${new Date(targetDate).toLocaleDateString('en-IN')}</div>
    <div style="margin-top: 15px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.1); font-size: 0.9rem;">
      Current Monthly Balance: <span style="color: #fff;">${balanceText}</span><br>
      <span style="opacity: 0.6; font-size: 0.8rem;">(Balance will update after copy)</span>
    </div>
  `;

  confirmBtn.onclick = () => executeCopy(tx, targetDate);
  modal.classList.remove("hidden");
}

async function executeCopy(tx, targetDate) {
  try {
    // 1. Create new transaction on target date
    await apiRequest("/expenses", "POST", {
      amount: tx.amount,
      category: tx.category,
      date: targetDate,
      description: tx.description,
      source: 'monthly'
    });

    document.getElementById("copyConfirmModal").classList.add("hidden");
    alert("Transaction copied successfully");
    showToast("Transaction copied successfully", "success");
    loadMonthlyData();
  } catch (err) {
    showToast("Failed to copy transaction: " + err.message, "error");
  }
}

/* ===============================
   CARRY FORWARD LOGIC (Clean 1-Tap Decision)
================================ */
const CF_FINALIZED_KEY = "dr_cf_finalized_months";

function getFinalizedPurseMonths() {
  try {
    const raw = JSON.parse(localStorage.getItem(CF_FINALIZED_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch (_) {
    return [];
  }
}

function setFinalizedPurseMonth(monthKey, finalized) {
  const set = new Set(getFinalizedPurseMonths());
  if (finalized) set.add(monthKey);
  else set.delete(monthKey);
  try {
    localStorage.setItem(CF_FINALIZED_KEY, JSON.stringify([...set]));
  } catch (_) {}
}

function refreshActiveDateLists(dateStr) {
  const target = dateStr
    || document.querySelector(".calendar-day.selected")?.dataset.date
    || (() => {
      const b = document.querySelector(".day-bubble.active");
      return b && currentMonth ? `${currentMonth}-${String(b.dataset.day || "1").padStart(2, "0")}` : "";
    })();
  if (!target) return;
  if (typeof renderMobileTransactions === "function") renderMobileTransactions(target);
  const cell = document.querySelector(`.calendar-day[data-date="${target}"]`);
  if (cell && typeof selectDate === "function") selectDate(target, cell);
}

function ensureCfChipStyles() {
  if (document.getElementById("dr-cf-chip-styles")) return;
  const st = document.createElement("style");
  st.id = "dr-cf-chip-styles";
  st.textContent = `
    .dr-cf-modal {
      align-items: center;
      justify-content: center;
      padding: 16px;
      background: rgba(3, 6, 14, 0.82);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
    }
    .dr-cf-shell {
      position: relative;
      width: 100%;
      max-width: 680px;
      border-radius: 24px;
      background:
        radial-gradient(circle at 92% 6%, rgba(16, 185, 129, 0.16), transparent 44%),
        radial-gradient(circle at 6% 96%, rgba(6, 182, 212, 0.1), transparent 42%),
        linear-gradient(180deg, rgba(13, 20, 34, 0.98), rgba(8, 12, 22, 0.99));
      border: 1px solid rgba(52, 211, 153, 0.24);
      box-shadow: 0 32px 80px rgba(0, 0, 0, 0.82), inset 0 1px 0 rgba(255, 255, 255, 0.06);
      overflow: hidden;
      animation: drCfEnter 0.28s cubic-bezier(0.22, 1, 0.36, 1);
      box-sizing: border-box;
    }
    @keyframes drCfEnter {
      from { opacity: 0; transform: translateY(-18px) scale(0.97); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    .dr-cf-mobile-bar { display: none; }
    .dr-cf-body { padding: 22px 32px 18px; }
    .dr-cf-header {
      display: flex;
      align-items: center;
      gap: 14px;
      margin-bottom: 14px;
      position: relative;
    }
    .dr-cf-badge {
      width: 48px;
      height: 48px;
      border-radius: 15px;
      background: rgba(16, 185, 129, 0.16);
      border: 1px solid rgba(52, 211, 153, 0.34);
      color: #34d399;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .dr-cf-head-text { flex: 1; min-width: 0; }
    .dr-cf-head-text h3 {
      margin: 0;
      font-size: 1.32rem;
      font-weight: 800;
      color: #f8fafc;
      letter-spacing: -0.01em;
    }
    .dr-cf-head-text p {
      margin: 2px 0 0;
      font-size: 0.84rem;
      color: #94a3b8;
    }
    .dr-cf-close-desktop,
    .dr-cf-icon-btn {
      width: 36px;
      height: 36px;
      border-radius: 11px;
      border: 1px solid rgba(255, 255, 255, 0.1);
      background: rgba(255, 255, 255, 0.05);
      color: #cbd5e1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
      transition: background 0.15s ease, color 0.15s ease;
    }
    .dr-cf-close-desktop:hover,
    .dr-cf-icon-btn:hover { background: rgba(255, 255, 255, 0.12); color: #f8fafc; }

    /* 2-col balance banner */
    .dr-cf-summary-card {
      display: flex;
      align-items: center;
      border-radius: 16px;
      padding: 14px 22px;
      background: linear-gradient(135deg, rgba(16, 185, 129, 0.1), rgba(6, 182, 212, 0.06));
      border: 1px solid rgba(52, 211, 153, 0.2);
      margin-bottom: 14px;
    }
    .dr-cf-sum-col { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
    .dr-cf-sum-div {
      width: 1px;
      align-self: stretch;
      background: rgba(148, 163, 184, 0.22);
      margin: 0 18px;
      flex-shrink: 0;
    }
    .dr-cf-sum-label { font-size: 0.76rem; color: #94a3b8; font-weight: 600; }
    .dr-cf-sum-val {
      font-size: 1.4rem;
      font-weight: 800;
      color: #f8fafc;
      font-variant-numeric: tabular-nums;
      line-height: 1.15;
    }
    .dr-cf-sum-val.accent { color: #34d399; }

    .dr-cf-section-label {
      font-size: 0.86rem;
      font-weight: 700;
      color: #e2e8f0;
      margin-bottom: 10px;
    }
    /* Desktop: 4-col horizontal cards */
    .dr-cf-chips {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 10px;
    }
    .cf-pct-chip {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 12px 8px;
      border-radius: 14px;
      border: 1.5px solid rgba(255, 255, 255, 0.11);
      background: rgba(255, 255, 255, 0.035);
      color: #cbd5e1;
      cursor: pointer;
      transition: background 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
    }
    .cf-chip-text { display: flex; flex-direction: column; align-items: center; gap: 2px; }
    .cf-chip-pct { font-size: 0.96rem; font-weight: 800; color: #f1f5f9; }
    .cf-chip-amt { font-size: 0.78rem; font-weight: 600; color: #94a3b8; font-variant-numeric: tabular-nums; }
    .cf-chip-check {
      position: absolute;
      top: -7px;
      right: -7px;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: #10b981;
      color: #031512;
      border: 2px solid #0b1220;
      display: none;
      align-items: center;
      justify-content: center;
      box-shadow: 0 4px 12px rgba(16, 185, 129, 0.45);
    }
    .cf-pct-chip:hover {
      background: rgba(16, 185, 129, 0.1);
      border-color: rgba(52, 211, 153, 0.4);
    }
    .cf-pct-chip.active {
      background: rgba(16, 185, 129, 0.16);
      border-color: #34d399;
      box-shadow: 0 0 0 1px rgba(52, 211, 153, 0.3), 0 8px 20px rgba(16, 185, 129, 0.16);
    }
    .cf-pct-chip.active .cf-chip-pct { color: #f8fafc; }
    .cf-pct-chip.active .cf-chip-amt { color: #6ee7b7; font-weight: 700; }
    .cf-pct-chip.active .cf-chip-check { display: inline-flex; }

    /* Custom amount row */
    .dr-cf-custom-row {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-top: 12px;
      padding: 8px 12px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.1);
    }
    .dr-cf-custom-label { font-size: 0.78rem; font-weight: 700; color: #94a3b8; flex-shrink: 0; }
    .dr-cf-input-wrap { display: flex; align-items: center; gap: 4px; flex: 1; min-width: 0; }
    .dr-cf-rupee { color: #34d399; font-weight: 800; font-size: 0.98rem; }
    #cfAmount {
      width: 100%;
      min-width: 0;
      background: transparent;
      border: none;
      outline: none;
      color: #f8fafc;
      font-weight: 800;
      font-size: 1rem;
      padding: 2px 0;
      font-variant-numeric: tabular-nums;
      -moz-appearance: textfield;
      appearance: textfield;
    }
    #cfAmount::-webkit-outer-spin-button,
    #cfAmount::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
    .dr-cf-error { margin-top: 6px; font-size: 0.76rem; color: #f87171; font-weight: 600; }

    /* Flow preview strip */
    .dr-cf-flow-strip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-top: 14px;
      padding: 12px 14px;
      border-radius: 14px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .dr-cf-flow-item { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0; }
    .dr-cf-flow-ico {
      width: 30px;
      height: 30px;
      border-radius: 9px;
      background: rgba(255, 255, 255, 0.07);
      color: #94a3b8;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .dr-cf-flow-ico.ok {
      border-radius: 50%;
      background: #10b981;
      color: #031512;
    }
    .dr-cf-flow-text { display: flex; flex-direction: column; min-width: 0; }
    .dr-cf-flow-label { font-size: 0.7rem; color: #94a3b8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .dr-cf-flow-val { font-size: 0.94rem; font-weight: 800; color: #f8fafc; font-variant-numeric: tabular-nums; }
    .dr-cf-flow-val.accent { color: #34d399; }
    .dr-cf-flow-arrow { color: #34d399; font-weight: 800; font-size: 1rem; flex-shrink: 0; }

    /* Buttons */
    .dr-cf-actions { display: flex; flex-direction: column; gap: 10px; margin-top: 16px; }
    .dr-cf-btn-primary {
      width: 100%;
      padding: 13px 16px;
      border: none;
      border-radius: 999px;
      background: linear-gradient(135deg, #10b981, #06b6d4);
      color: #031512;
      font-size: 0.96rem;
      font-weight: 800;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      cursor: pointer;
      box-shadow: 0 10px 24px rgba(16, 185, 129, 0.28);
      transition: transform 0.12s ease, filter 0.16s ease;
    }
    .dr-cf-btn-primary:hover:not(:disabled) { filter: brightness(1.06); }
    .dr-cf-btn-primary:active:not(:disabled) { transform: scale(0.98); }
    .dr-cf-btn-secondary {
      width: 100%;
      padding: 11px 16px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.04);
      color: #f1f5f9;
      font-size: 0.9rem;
      font-weight: 700;
      cursor: pointer;
      transition: background 0.16s ease;
    }
    .dr-cf-btn-secondary:hover { background: rgba(255, 255, 255, 0.1); }
    .dr-cf-btn-cancel {
      width: 100%;
      padding: 6px 10px 2px;
      border: none;
      background: transparent;
      color: #94a3b8;
      font-size: 0.86rem;
      font-weight: 700;
      cursor: pointer;
    }
    .dr-cf-btn-cancel:hover { color: #e2e8f0; }

    /* Mobile: Full-page native app view matching mockup */
    @media (max-width: 640px) {
      .dr-cf-modal { padding: 0; align-items: stretch; }
      .dr-cf-shell {
        max-width: none;
        height: 100dvh;
        border-radius: 0;
        border: none;
        display: flex;
        flex-direction: column;
        animation: drCfSlideUp 0.28s cubic-bezier(0.22, 1, 0.36, 1);
      }
      @keyframes drCfSlideUp {
        from { opacity: 0; transform: translateY(28px); }
        to { opacity: 1; transform: translateY(0); }
      }
      .dr-cf-mobile-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: calc(env(safe-area-inset-top, 0px) + 12px) 14px 10px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.06);
        flex-shrink: 0;
      }
      .dr-cf-mobile-title { font-size: 1rem; font-weight: 800; color: #f8fafc; }
      .dr-cf-body {
        flex: 1;
        overflow-y: auto;
        padding: 12px 15px calc(env(safe-area-inset-bottom, 0px) + 18px);
        display: flex;
        flex-direction: column;
      }
      .dr-cf-close-desktop { display: none; }
      .dr-cf-header {
        flex-direction: row;
        align-items: center;
        justify-content: center;
        text-align: left;
        gap: 10px;
        margin-bottom: 12px;
      }
      .dr-cf-badge { width: 38px; height: 38px; border-radius: 12px; }
      .dr-cf-badge svg { width: 20px; height: 20px; }
      .dr-cf-head-text { flex: 0 1 auto; }
      .dr-cf-head-text h3 { display: none; }
      .dr-cf-head-text p { margin: 0; font-size: 0.82rem; color: #cbd5e1; }
      .dr-cf-sum-val { font-size: 1.16rem; }
      .dr-cf-sum-div { margin: 0 12px; }
      .dr-cf-summary-card { padding: 11px 14px; margin-bottom: 12px; }
      .dr-cf-section-label { margin-bottom: 8px; font-size: 0.82rem; }
      /* Compact single-line stacked cards on phone */
      .dr-cf-chips { grid-template-columns: 1fr; gap: 7px; }
      .cf-pct-chip {
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        padding: 10px 14px;
        min-height: 42px;
        border-radius: 12px;
      }
      .cf-chip-text {
        flex-direction: row;
        align-items: baseline;
        gap: 10px;
      }
      .cf-chip-pct { font-size: 0.9rem; min-width: 34px; text-align: left; }
      .cf-chip-amt { font-size: 0.84rem; }
      .cf-chip-check {
        position: static;
        width: 22px;
        height: 22px;
        border: none;
        display: inline-flex;
        visibility: hidden;
      }
      .cf-pct-chip.active .cf-chip-check { visibility: visible; }
      .dr-cf-custom-row { margin-top: 9px; padding: 7px 12px; }
      .dr-cf-flow-strip { margin-top: 10px; padding: 10px 12px; gap: 8px; }
      .dr-cf-flow-val { font-size: 0.86rem; }
      .dr-cf-actions { margin-top: 16px; padding-top: 0; gap: 8px; }
      .dr-cf-btn-secondary {
        border: none;
        background: transparent;
        color: #34d399;
        padding: 7px 10px;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .dr-cf-shell { animation: none; }
    }
  `;
  document.head.appendChild(st);
}

let cfMaxBalance = 0;

function renderRemainingPurseCard(dateStr) {
  if (!currentMonth || currentMonthBalance <= 0) return "";
  const [y, m] = currentMonth.split("-");
  const lastDay = new Date(y, m, 0).getDate();
  const lastDateStr = `${y}-${m}-${String(lastDay).padStart(2, "0")}`;
  if (dateStr !== lastDateStr) return "";

  const isFinalized = getFinalizedPurseMonths().includes(currentMonth);
  if (isFinalized) {
    const monthName = new Date(+y, +m - 1, 1).toLocaleString("en-IN", { month: "long" });
    return `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-top:8px; padding:8px 12px; border-radius:12px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.07); font-size:0.74rem; color:#94a3b8;">
        <span>Kept in ${monthName} (<span class="dr-tx-amt" style="color:#cbd5e1; font-weight:700;">₹${formatINR(currentMonthBalance)}</span>)</span>
        <button type="button" onclick="window.undoFinalizePurseMonth('${currentMonth}')" style="border:none; background:transparent; color:#94a3b8; font-size:0.72rem; font-weight:600; cursor:pointer; padding:2px 4px; text-decoration:underline; text-underline-offset:2px;">Carry forward</button>
      </div>
    `;
  }

  return `
    <div class="dr-tx-card" onclick="openCarryForwardModal(${currentMonthBalance})" style="margin-top:8px; background:rgba(16, 185, 129, 0.08); border:1px dashed rgba(52, 211, 153, 0.42); cursor:pointer;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
        <div style="display:flex; align-items:center; gap:8px; min-width:0;">
          <span class="dr-tx-amt" style="color:#34d399; font-weight:800; font-size:0.98rem;">₹${formatINR(currentMonthBalance)}</span>
          <span style="color:#f8fafc; font-weight:700; font-size:0.88rem;">Remaining Purse</span>
        </div>
        <span style="color:#34d399; font-size:1.15rem; flex-shrink:0;">→</span>
      </div>
      <div style="opacity:0.74; font-size:0.78rem; color:#cbd5e1; margin-top:4px;">
        Tap to carry forward or finalize
      </div>
    </div>
  `;
}

window.closeCarryForwardModal = function () {
  document.getElementById("carryForwardModal")?.classList.add("hidden");
  document.body.classList.remove("modal-open");
};

window.setCarryForwardPercent = function (pct) {
  const amtInput = document.getElementById("cfAmount");
  if (!amtInput || cfMaxBalance <= 0) return;
  const val = pct >= 1
    ? Math.round(cfMaxBalance * 100) / 100
    : Math.round(cfMaxBalance * pct * 100) / 100;
  amtInput.value = val;
  window.updateCarryForwardPreview();
};

window.updateCarryForwardPreview = function () {
  const amtInput = document.getElementById("cfAmount");
  const confirmBtn = document.getElementById("cfConfirmBtn");
  const confirmBtnText = document.getElementById("cfConfirmBtnText");
  const keepBtn = document.getElementById("cfKeepBtn");
  const preview = document.getElementById("cfSplitPreview");
  const stayLabel = document.getElementById("cfStayLabel");
  const stayVal = document.getElementById("cfStayVal");
  const maxVal = document.getElementById("cfMaxVal");
  const nextLabel = document.getElementById("cfNextLabel");
  const nextVal = document.getElementById("cfNextVal");
  const movedVal = document.getElementById("cfMovedVal");
  if (!amtInput || !currentMonth) return;

  const [year, month] = currentMonth.split("-").map(Number);
  const currentMonthName = new Date(year, month - 1, 1).toLocaleString("en-IN", { month: "long" });
  const nextMonthName = new Date(year, month, 1).toLocaleString("en-IN", { month: "long" });

  const raw = parseFloat(amtInput.value);
  const maxRounded = Math.round(cfMaxBalance * 100) / 100;
  const minAllowed = maxRounded >= 1 ? 1 : 0.01;
  const val = Number.isFinite(raw) ? Math.round(raw * 100) / 100 : NaN;
  const isValid = Number.isFinite(val) && val >= minAllowed && val <= maxRounded;

  if (maxVal) maxVal.textContent = `₹${formatINR(maxRounded)}`;
  if (keepBtn) keepBtn.textContent = `Keep in ${currentMonthName}`;
  if (stayLabel) stayLabel.textContent = `${currentMonthName} Remaining`;
  if (nextLabel) nextLabel.textContent = `${nextMonthName} Balance`;

  // Populate live ₹ values on every preset card & mark matching active card
  document.querySelectorAll("#cfQuickChips .cf-pct-chip").forEach(btn => {
    const p = parseFloat(btn.dataset.pct);
    const target = p >= 1 ? maxRounded : Math.round(maxRounded * p * 100) / 100;
    const amtEl = btn.querySelector("[data-chip-amt]");
    if (amtEl) amtEl.textContent = `₹${formatINR(target)}`;
    btn.classList.toggle("active", isValid && Math.abs(val - target) < 0.01);
  });

  if (!isValid) {
    if (stayVal) stayVal.textContent = `₹${formatINR(maxRounded)}`;
    if (nextVal) nextVal.textContent = `₹0`;
    if (movedVal) movedVal.textContent = `₹0`;
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.style.opacity = "0.45";
      confirmBtn.style.cursor = "not-allowed";
    }
    if (confirmBtnText) confirmBtnText.textContent = `Move to ${nextMonthName}`;
    if (preview) {
      preview.style.display = "block";
      preview.textContent = `Enter ₹${formatINR(minAllowed)} – ₹${formatINR(maxRounded)}`;
    }
    return;
  }

  const stay = Math.max(0, Math.round((maxRounded - val) * 100) / 100);
  if (stayVal) stayVal.textContent = `₹${formatINR(stay)}`;
  if (nextVal) nextVal.textContent = `₹${formatINR(val)}`;
  if (movedVal) movedVal.textContent = `₹${formatINR(val)}`;
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.style.opacity = "1";
    confirmBtn.style.cursor = "pointer";
  }
  if (confirmBtnText) confirmBtnText.textContent = `Move ₹${formatINR(val)} to ${nextMonthName}`;
  if (preview) {
    preview.style.display = "none";
    preview.textContent = "";
  }
};

window.openCarryForwardModal = function (amount) {
  const modal = document.getElementById("carryForwardModal");
  if (!modal) return;
  ensureCfChipStyles();

  cfMaxBalance = Math.max(0, Math.round(Number(amount || 0) * 100) / 100);
  const amtInput = document.getElementById("cfAmount");
  amtInput.value = cfMaxBalance;
  amtInput.max = String(cfMaxBalance);
  amtInput.dataset.value = String(cfMaxBalance);

  window.updateCarryForwardPreview();
  modal.classList.remove("hidden");
  document.body.classList.add("modal-open");
};

window.keepRemainingPurseOnly = function () {
  if (!currentMonth) return;
  const [year, month] = currentMonth.split("-").map(Number);
  const currentMonthName = new Date(year, month - 1, 1).toLocaleString("en-IN", { month: "long" });
  setFinalizedPurseMonth(currentMonth, true);
  window.closeCarryForwardModal();
  refreshActiveDateLists();
  showToast(`Kept as ${currentMonthName} remaining purse.`, "success");
};

window.undoFinalizePurseMonth = function (monthKey) {
  if (!monthKey) return;
  setFinalizedPurseMonth(monthKey, false);
  refreshActiveDateLists();
};

window.executeCarryForward = async function () {
  const amtInput = document.getElementById("cfAmount");
  const confirmBtn = document.getElementById("cfConfirmBtn");
  const raw = parseFloat(amtInput?.value);
  const amount = Number.isFinite(raw) ? Math.round(raw * 100) / 100 : 0;
  const maxRounded = Math.round(cfMaxBalance * 100) / 100;
  const minAllowed = maxRounded >= 1 ? 1 : 0.01;
  const category = "Carry Forward";

  if (!amount || amount < minAllowed || amount > maxRounded) {
    showToast(`Enter an amount between ₹${formatINR(minAllowed)} and ₹${formatINR(maxRounded)}`, "error");
    return;
  }

  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.style.opacity = "0.6";
  }

  let createdExpenseId = null;
  try {
    const [year, month] = currentMonth.split("-").map(Number);

    // Calculate next month
    let nextYear = year;
    let nextMonth = month + 1;
    if (nextMonth > 12) {
      nextMonth = 1;
      nextYear++;
    }

    // Get Month Names for Description
    const currentMonthName = new Date(year, month - 1).toLocaleString('default', { month: 'long' });
    const nextMonthName = new Date(nextYear, nextMonth - 1).toLocaleString('default', { month: 'long' });

    const lastDay = new Date(year, month, 0).getDate();
    const expenseDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    const incomeDate = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;

    // Pre-check against today's IST date BEFORE creating expense to prevent orphan deductions
    const todayIst = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date());

    if (incomeDate > todayIst) {
      showToast(`Available from 1 ${nextMonthName.slice(0, 3)} ${nextYear}.`, "error");
      return;
    }

    // 1. Expense in Current Month (Last Day)
    const expRes = await apiRequest("/expenses", "POST", {
      amount: amount,
      category: category,
      date: expenseDate,
      description: `Balance forward (To ${nextMonthName})`,
      source: 'monthly'
    });
    createdExpenseId = expRes?.data?._id || expRes?._id || null;

    // 2. Income in Next Month (1st Day)
    await apiRequest("/income", "POST", {
      amount: amount,
      source: `${category} (From ${currentMonthName})`,
      date: incomeDate
    });

    createdExpenseId = null; // Both succeeded — no rollback needed
    setFinalizedPurseMonth(currentMonth, false);
    window.closeCarryForwardModal();
    showToast("Balance forward successfully!", "success");

    // Auto-navigate to next month to show the moved funds
    const today = new Date();
    const nextMonthDate = new Date(year, month, 1);
    const currentRealMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);

    if (nextMonthDate <= currentRealMonthStart) {
      changeMonth(1);
    } else {
      loadMonthlyData();
    }

  } catch (err) {
    // Roll back Step 1 expense if Step 2 income fails so balances never go out of sync
    if (createdExpenseId) {
      try {
        await apiRequest(`/expenses/${createdExpenseId}`, "DELETE", null, { skipLoader: true });
      } catch (_) {
        // Ignore rollback failure — original error is shown below
      }
    }
    showToast(err.message, "error");
  } finally {
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.style.opacity = "1";
    }
  }
};

window.openTabularTransactions = function () {
  const [year, month] = currentMonth.split("-");
  window.open(`/transactions?year=${year}&month=${parseInt(month)}`, "_blank");
};

/* ===============================
   CATEGORY-WISE BUDGET & GRAPH
================================ */
function escapeBudgetHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getCurrentMonthLabel() {
  const [year, month] = currentMonth.split("-");
  const dateObj = new Date(+year, +month - 1, 1);
  return dateObj.toLocaleString("en-IN", { month: "long", year: "numeric" });
}

function renderCategoryBudgetSummaryStrip() {
  const strip = document.getElementById("catBudgetSummaryStrip");
  if (!strip) return;

  const { totalBudget, totalBudgetSpent, totalBudgetRemaining } = currentMonthBudgetSummary || {};
  if (!totalBudget || totalBudget <= 0) {
    strip.style.display = "none";
    strip.innerHTML = "";
    return;
  }

  const pct = Number(((totalBudgetSpent / totalBudget) * 100).toFixed(1));
  const isOver = totalBudgetRemaining < 0;
  const statusClass = isOver ? "over" : pct >= 80 ? "warning" : "safe";

  strip.style.display = "flex";
  strip.innerHTML = `
    <div class="cat-strip-item">
      <span class="cat-strip-label">Total Budget</span>
      <span class="cat-strip-val">₹${formatINR(totalBudget)}</span>
    </div>
    <div class="cat-strip-item">
      <span class="cat-strip-label">Spent (Budgeted)</span>
      <span class="cat-strip-val cat-rem-${statusClass}">₹${formatINR(totalBudgetSpent)} <small>(${pct}%)</small></span>
    </div>
    <div class="cat-strip-item">
      <span class="cat-strip-label">${isOver ? "Over Budget" : "Remaining"}</span>
      <span class="cat-strip-val cat-rem-${statusClass}">₹${formatINR(Math.abs(totalBudgetRemaining))}</span>
    </div>
  `;
}

window.switchCategoryView = function (view) {
  activeCategoryView = view === "graph" ? "graph" : "bars";

  const barsBtn = document.getElementById("catViewBarsBtn");
  const graphBtn = document.getElementById("catViewGraphBtn");
  const histEl = document.getElementById("expenseHistogram");
  const graphWrap = document.getElementById("categoryBudgetGraphWrap");

  if (barsBtn) barsBtn.classList.toggle("active", activeCategoryView === "bars");
  if (graphBtn) graphBtn.classList.toggle("active", activeCategoryView === "graph");

  if (activeCategoryView === "graph") {
    if (histEl) histEl.style.display = "none";
    if (graphWrap) graphWrap.style.display = "block";
    renderCategoryBudgetGraph(currentMonthCategories);
  } else {
    if (graphWrap) graphWrap.style.display = "none";
    if (histEl) histEl.style.display = "";
  }

  if (window.syncCarouselHeight) setTimeout(window.syncCarouselHeight, 80);
};

window.setCategoryGraphFilter = function (filter) {
  categoryGraphFilter = filter === "budgeted" ? "budgeted" : "all";
  const allBtn = document.getElementById("catGraphFilterAllBtn");
  const budgetedBtn = document.getElementById("catGraphFilterBudgetedBtn");

  if (allBtn) allBtn.classList.toggle("active", categoryGraphFilter === "all");
  if (budgetedBtn) budgetedBtn.classList.toggle("active", categoryGraphFilter === "budgeted");

  renderCategoryBudgetGraph(currentMonthCategories);
  if (window.syncCarouselHeight) setTimeout(window.syncCarouselHeight, 80);
};

function renderCategoryBudgetGraph(categories) {
  const container = document.getElementById("categoryBudgetChartContainer");
  if (!container) return;

  if (categoryBudgetChart) {
    categoryBudgetChart.destroy();
    categoryBudgetChart = null;
  }

  const source = Array.isArray(categories) ? categories : [];
  let rows = categoryGraphFilter === "budgeted"
    ? source.filter(c => (c.budget || 0) > 0)
    : source.filter(c => c.total > 0 || (c.budget || 0) > 0);

  if (rows.length === 0) {
    container.style.height = "180px";
    container.innerHTML = `
      <div class="empty-state-placeholder" style="padding: 28px 14px;">
        <div class="placeholder-icon">📊</div>
        <div class="placeholder-text">${categoryGraphFilter === "budgeted"
        ? "No category budgets set yet. Click 'Set Budgets' to compare spent vs limit."
        : "No category expenses for this month yet."
      }</div>
      </div>
    `;
    return;
  }

  // Ensure canvas exists (in case empty placeholder replaced it earlier)
  let canvas = document.getElementById("categoryBudgetChart");
  if (!canvas) {
    container.innerHTML = `<canvas id="categoryBudgetChart"></canvas>`;
    canvas = document.getElementById("categoryBudgetChart");
  }

  // Sort by highest actual spend (tie-break by highest budget)
  rows = [...rows].sort((a, b) => (b.total - a.total) || ((b.budget || 0) - (a.budget || 0)));

  const hasAnyBudget = rows.some(r => (r.budget || 0) > 0);
  const dynamicHeight = Math.max(260, rows.length * (hasAnyBudget ? 52 : 40));
  container.style.height = `${dynamicHeight}px`;

  const labels = rows.map(r => r.category);
  const actualData = rows.map(r => Number((r.total || 0).toFixed(2)));
  const budgetData = rows.map(r => Number((r.budget || 0).toFixed(2)));
  const actualColors = rows.map(r => {
    if (!r.budget || r.budget <= 0) return "rgba(56, 189, 248, 0.85)";
    if (r.status === "over") return "rgba(239, 68, 68, 0.9)";
    if (r.status === "warning") return "rgba(245, 158, 11, 0.9)";
    return "rgba(34, 197, 94, 0.9)";
  });

  const datasets = [];
  if (hasAnyBudget) {
    datasets.push({
      label: "Budget",
      data: budgetData,
      backgroundColor: "rgba(148, 163, 184, 0.28)",
      borderColor: "rgba(148, 163, 184, 0.72)",
      borderWidth: 1,
      borderRadius: 6,
      barPercentage: 0.75,
      categoryPercentage: 0.72
    });
  }
  datasets.push({
    label: "Actual Spent",
    data: actualData,
    backgroundColor: actualColors,
    borderColor: actualColors.map(c => c.replace(/0\.\d+\)$/, "1)")),
    borderWidth: 1,
    borderRadius: 6,
    barPercentage: 0.75,
    categoryPercentage: 0.72
  });

  categoryBudgetChart = new Chart(canvas, {
    type: "bar",
    data: { labels, datasets },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      scales: {
        x: {
          beginAtZero: true,
          grid: { color: "rgba(255, 255, 255, 0.06)" },
          ticks: {
            color: "#94a3b8",
            font: { size: 11 },
            callback: (val) => `₹${Number(val).toLocaleString("en-IN")}`
          }
        },
        y: {
          grid: { display: false },
          ticks: {
            color: "#f1f5f9",
            font: { size: 12, weight: "600" }
          }
        }
      },
      plugins: {
        legend: {
          display: hasAnyBudget,
          position: "top",
          labels: { color: "#e2e8f0", boxWidth: 12, padding: 14, font: { size: 11 } }
        },
        tooltip: {
          backgroundColor: "rgba(15, 23, 42, 0.96)",
          borderColor: "rgba(255, 255, 255, 0.14)",
          borderWidth: 1,
          padding: 12,
          titleColor: "#fff",
          bodyColor: "#e2e8f0",
          callbacks: {
            afterBody: (items) => {
              if (!items || items.length === 0) return [];
              const row = rows[items[0].dataIndex];
              if (!row) return [];
              const lines = [`Transactions: ${row.count}`];
              if (row.budget > 0) {
                const rem = Number((row.budget - row.total).toFixed(2));
                const scopeText = row.budgetSource === "override" ? "This month override" : "Default limit";
                lines.push(`Limit Type: ${scopeText}`);
                lines.push(rem < 0 ? `Over by: ₹${formatINR(Math.abs(rem))}` : `Remaining: ₹${formatINR(rem)}`);
              }
              return lines;
            }
          }
        }
      }
    }
  });
}

/* --- QUICK BUDGET MODAL --- */
window.openQuickBudgetModal = function (categoryName) {
  const modal = document.getElementById("quickBudgetModal");
  if (!modal) return;

  const entry = currentMonthCategories.find(c => c.category === categoryName) || {
    category: categoryName,
    total: 0,
    budget: 0,
    budgetId: null,
    budgetSource: "none",
    defaultAmount: null
  };

  const monthLabel = getCurrentMonthLabel();
  document.getElementById("quickBudgetCategory").value = categoryName;
  document.getElementById("quickBudgetId").value = entry.budgetId || "";
  document.getElementById("quickBudgetTitle").innerText = `${categoryName} Budget`;
  document.getElementById("quickBudgetSubtitle").innerText =
    `Spent in ${monthLabel}: ₹${formatINR(entry.total || 0)}` +
    (entry.defaultAmount ? ` · Default limit: ₹${formatINR(entry.defaultAmount)}` : "");
  document.getElementById("quickBudgetMonthLabel").innerText = `${monthLabel} only`;
  document.getElementById("quickBudgetAmount").value = entry.budget > 0 ? entry.budget : "";

  const scopeValue = entry.budgetSource === "override" ? "month" : "default";
  const radio = document.querySelector(`input[name="quickBudgetScope"][value="${scopeValue}"]`);
  if (radio) radio.checked = true;

  const removeBtn = document.getElementById("deleteQuickBudgetBtn");
  if (removeBtn) {
    removeBtn.style.display = entry.budgetId ? "inline-flex" : "none";
    removeBtn.innerText = entry.budgetSource === "override" ? "Revert Override" : "Remove";
  }

  modal.classList.remove("hidden");
  document.body.classList.add("modal-open");
  setTimeout(() => document.getElementById("quickBudgetAmount")?.focus(), 80);
};

window.closeQuickBudgetModal = function () {
  const modal = document.getElementById("quickBudgetModal");
  if (modal) modal.classList.add("hidden");
  document.body.classList.remove("modal-open");
};

window.saveQuickBudget = async function () {
  const category = document.getElementById("quickBudgetCategory")?.value?.trim();
  const rawAmount = document.getElementById("quickBudgetAmount")?.value;
  const scope = document.querySelector('input[name="quickBudgetScope"]:checked')?.value || "default";
  const [year, month] = currentMonth.split("-");
  const saveBtn = document.getElementById("saveQuickBudgetBtn");

  if (!category) return;
  const amount = rawAmount === "" ? 0 : Number(rawAmount);
  if (!Number.isFinite(amount) || amount < 0) {
    showToast("Please enter a valid budget amount (>= 0)", "error");
    return;
  }

  try {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerText = "Saving...";
    }
    await apiRequest("/budgets", "PUT", {
      category,
      amount,
      scope,
      month: scope === "month" ? Number(month) : null,
      year: scope === "month" ? Number(year) : null
    });
    closeQuickBudgetModal();
    showToast(amount === 0 ? `Budget removed for ${category}` : `Budget saved for ${category}`, "success");
    await loadMonthlyData();
  } catch (err) {
    showToast(err.message || "Failed to save budget", "error");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerText = "Save Budget";
    }
  }
};

window.deleteQuickBudget = async function () {
  const budgetId = document.getElementById("quickBudgetId")?.value;
  if (!budgetId) return;

  try {
    await apiRequest(`/budgets/${budgetId}`, "DELETE");
    closeQuickBudgetModal();
    showToast("Budget removed", "success");
    await loadMonthlyData();
  } catch (err) {
    showToast(err.message || "Failed to remove budget", "error");
  }
};

/* --- BULK SET BUDGETS MODAL --- */
window.openBulkBudgetModal = async function () {
  const modal = document.getElementById("bulkBudgetModal");
  if (!modal) return;

  await ensureCategoriesLoaded();
  bulkBudgetScope = "default";
  updateBulkScopeUI();
  modal.classList.remove("hidden");
  document.body.classList.add("modal-open");
  await renderBulkBudgetRows();
};

window.closeBulkBudgetModal = function () {
  const modal = document.getElementById("bulkBudgetModal");
  if (modal) modal.classList.add("hidden");
  document.body.classList.remove("modal-open");
};

function updateBulkScopeUI() {
  const defBtn = document.getElementById("bulkScopeDefaultBtn");
  const monthBtn = document.getElementById("bulkScopeMonthBtn");
  if (defBtn) defBtn.classList.toggle("active", bulkBudgetScope === "default");
  if (monthBtn) {
    monthBtn.classList.toggle("active", bulkBudgetScope === "month");
    monthBtn.innerText = `${getCurrentMonthLabel()} Only`;
  }
}

window.setBulkBudgetScope = async function (scope) {
  bulkBudgetScope = scope === "month" ? "month" : "default";
  updateBulkScopeUI();
  await renderBulkBudgetRows();
};

function updateBulkTotalDisplay() {
  const inputs = document.querySelectorAll(".cat-bulk-amount-input");
  let total = 0;
  inputs.forEach(inp => {
    const raw = inp.value.trim();
    if (raw !== "") {
      const val = Number(raw);
      if (Number.isFinite(val) && val > 0) total += val;
    } else if (bulkBudgetScope === "month") {
      const def = Number(inp.getAttribute("data-default-amount") || 0);
      if (Number.isFinite(def) && def > 0) total += def;
    }
  });
  const totalEl = document.getElementById("bulkBudgetTotalAmount");
  if (totalEl) totalEl.innerText = `₹${formatINR(Number(total.toFixed(2)))}`;
}

async function renderBulkBudgetRows() {
  const listEl = document.getElementById("bulkBudgetList");
  if (!listEl) return;

  listEl.innerHTML = `<div style="text-align:center; padding: 24px; color:#94a3b8; font-size:0.88rem;">Loading budgets...</div>`;

  const [year, month] = currentMonth.split("-");
  const query = bulkBudgetScope === "month"
    ? `/budgets?month=${Number(month)}&year=${Number(year)}`
    : `/budgets`;

  let budgetMap = {};
  try {
    const res = await apiRequest(query);
    if (res && Array.isArray(res.data)) {
      res.data.forEach(b => {
        budgetMap[b.category] = b;
      });
    }
  } catch (err) {
    console.warn("Could not fetch existing budgets", err);
  }

  // Merge category list from populateCategorySelect + any currently displayed categories
  const catMap = new Map();
  allUserCategoryItems.forEach(c => {
    if (c.name && c.name !== "Carry Forward") catMap.set(c.name, c.icon || "🏷️");
  });
  currentMonthCategories.forEach(c => {
    if (c.category && c.category !== "Carry Forward" && !catMap.has(c.category)) {
      catMap.set(c.category, "🏷️");
    }
  });
  Object.keys(budgetMap).forEach(name => {
    if (name !== "Carry Forward" && !catMap.has(name)) {
      catMap.set(name, "🏷️");
    }
  });

  const sortedNames = Array.from(catMap.keys()).sort((a, b) => a.localeCompare(b));
  listEl.innerHTML = sortedNames.map(name => {
    const icon = catMap.get(name) || "🏷️";
    const info = budgetMap[name];
    const isMonthOverride = bulkBudgetScope === "month" && info && info.scope === "override";
    const isMonthDefault = bulkBudgetScope === "month" && info && info.scope === "default";
    const currentVal = (bulkBudgetScope === "default" && info) || isMonthOverride ? info.amount : "";
    const placeholder = isMonthDefault ? `${info.amount} (default)` : "0";
    const tag = isMonthOverride
      ? `<span class="cat-override-pill">Override</span>`
      : isMonthDefault
        ? `<span class="cat-default-hint">Default</span>`
        : "";
    return `
      <div class="cat-bulk-row">
        <div class="cat-bulk-cat">
          <span class="cat-bulk-icon">${icon}</span>
          <span class="cat-bulk-name">${escapeBudgetHtml(name)}</span>
          ${tag}
        </div>
        <div class="cat-bulk-input-wrap">
          <span class="cat-bulk-rupee">₹</span>
          <input
            type="number"
            min="0"
            step="0.01"
            class="cat-bulk-amount-input"
            data-category="${escapeBudgetHtml(name)}"
            data-default-amount="${isMonthDefault ? info.amount : ""}"
            placeholder="${placeholder}"
            value="${currentVal !== "" ? currentVal : ""}"
          />
        </div>
      </div>
    `;
  }).join("");

  listEl.querySelectorAll(".cat-bulk-amount-input").forEach(inp => {
    inp.addEventListener("input", updateBulkTotalDisplay);
  });
  updateBulkTotalDisplay();
}

window.saveBulkBudgets = async function () {
  const inputs = document.querySelectorAll(".cat-bulk-amount-input");
  const saveBtn = document.getElementById("saveBulkBudgetBtn");
  const [year, month] = currentMonth.split("-");

  const budgets = [];
  inputs.forEach(inp => {
    const category = inp.getAttribute("data-category");
    const val = inp.value.trim();
    if (category && val !== "") {
      budgets.push({ category, amount: Number(val) });
    }
  });

  try {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerText = "Saving...";
    }
    await apiRequest("/budgets/bulk", "PUT", {
      scope: bulkBudgetScope,
      month: bulkBudgetScope === "month" ? Number(month) : null,
      year: bulkBudgetScope === "month" ? Number(year) : null,
      budgets
    });
    closeBulkBudgetModal();
    showToast("Category budgets updated", "success");
    await loadMonthlyData();
  } catch (err) {
    showToast(err.message || "Failed to save budgets", "error");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerText = "Save All";
    }
  }
};
