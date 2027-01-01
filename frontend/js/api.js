const API_BASE = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
  ? "http://localhost:5000/api"
  : "https://dhanrekhabackend.onrender.com/api";

// 03-Sep-2026 SATYAM KUMAR
export const APP_VERSION = "v1.0.22";

// Inject Global Loader CSS (matches #page-loader Dhan₹ekha Gold Coin & Ring)
const loaderStyle = document.createElement('style');
loaderStyle.textContent = `
  #global-loader {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    background-color: rgba(5, 8, 17, 0.94);
    background-image: radial-gradient(circle at 50% 44%, rgba(16, 185, 129, 0.14) 0%, rgba(9, 16, 31, 0.96) 54%, #050811 100%);
    z-index: 9999;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 18px;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.22s ease;
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
  }
  #global-loader.visible { opacity: 1; pointer-events: all; }
  #global-loader .global-coin-loader {
    position: relative;
    width: 84px;
    height: 84px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  #global-loader .global-coin-loader::before {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: conic-gradient(from 0deg, #10b981, #38bdf8, transparent 62%, transparent 100%);
    -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 3.5px), #000 calc(100% - 3px));
    mask: radial-gradient(farthest-side, transparent calc(100% - 3.5px), #000 calc(100% - 3px));
    animation: drGlobalRingSpin 1.05s linear infinite;
    filter: drop-shadow(0 0 12px rgba(56, 189, 248, 0.45));
  }
  #global-loader .global-coin-loader::after {
    content: "₹";
    position: relative;
    z-index: 1;
    width: 58px;
    height: 58px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: "Segoe UI", system-ui, sans-serif;
    font-size: 1.9rem;
    font-weight: 800;
    color: #3b1d00;
    background: radial-gradient(circle at 32% 28%, #fef08a 0%, #f59e0b 58%, #b45309 100%);
    box-shadow: 0 0 26px rgba(250, 204, 21, 0.42), inset 0 2px 6px rgba(255, 255, 255, 0.55);
    animation: drGlobalCoinPulse 1.8s ease-in-out infinite;
  }
  #global-loader .global-bar {
    position: relative;
    width: 112px;
    height: 3px;
    border-radius: 999px;
    background: rgba(148, 163, 184, 0.2);
    overflow: hidden;
  }
  #global-loader .global-bar::before {
    content: "";
    position: absolute;
    inset: 0;
    width: 44%;
    border-radius: 999px;
    background: linear-gradient(90deg, #10b981, #38bdf8);
    animation: drGlobalBarSlide 1.15s ease-in-out infinite;
  }
  @keyframes drGlobalRingSpin { to { transform: rotate(360deg); } }
  @keyframes drGlobalCoinPulse {
    0%, 100% {
      transform: scale(0.95);
      box-shadow: 0 0 18px rgba(250, 204, 21, 0.34), inset 0 2px 6px rgba(255, 255, 255, 0.5);
    }
    50% {
      transform: scale(1.04);
      box-shadow: 0 0 34px rgba(250, 204, 21, 0.62), inset 0 2px 8px rgba(255, 255, 255, 0.68);
    }
  }
  @keyframes drGlobalBarSlide {
    0% { transform: translateX(-110%); }
    100% { transform: translateX(250%); }
  }
`;
document.head.appendChild(loaderStyle);

// Create Global Loader DOM
const loaderDiv = document.createElement('div');
loaderDiv.id = 'global-loader';
loaderDiv.innerHTML = '<div class="global-coin-loader"></div><div class="global-bar"></div>';
document.body.appendChild(loaderDiv);

let activeRequests = 0;

// In-flight GET deduplication + short-lived cache (auto-cleared on any mutation)
const GET_CACHE_TTL_MS = 30000;
const getCache = new Map();
const inFlightGets = new Map();

function cloneResponse(val) {
  if (val == null || typeof val !== "object" || val instanceof Blob) return val;
  if (typeof structuredClone === "function") {
    try { return structuredClone(val); } catch (_) { /* fallback */ }
  }
  return JSON.parse(JSON.stringify(val));
}

export function clearApiCache() {
  getCache.clear();
  inFlightGets.clear();
}

export async function apiRequest(endpoint, method = "GET", body = null, { skipLoader = false, fresh = false, keepCache = false } = {}) {
  const upperMethod = String(method || "GET").toUpperCase();
  let token = localStorage.getItem("token");

  // Validate token (Fix for [object Object] or malformed strings)
  if (token && (token.startsWith('[object') || token === 'undefined' || token === 'null')) {
    localStorage.removeItem("token");
    localStorage.removeItem("userAvatar");
    clearApiCache();
    token = null;
    const currentPath = window.location.pathname + window.location.search;
    window.location.href = `/login?redirect=${encodeURIComponent(currentPath)}`;
    return;
  }

  // Deduplicate & serve short-lived cache for GET requests
  const isGet = upperMethod === "GET";
  const cacheKey = `${token || "anon"}|${endpoint}`;
  if (isGet && !fresh) {
    const cached = getCache.get(cacheKey);
    if (cached && (Date.now() - cached.ts) < GET_CACHE_TTL_MS) {
      return cloneResponse(cached.data);
    }
    if (inFlightGets.has(cacheKey)) {
      const shared = await inFlightGets.get(cacheKey);
      if (!shared || !shared.res.ok) {
        let msg = shared?.data?.message || "Request failed";
        if (typeof msg === 'string' && msg.trim().startsWith('<')) {
          msg = `Request failed: ${shared?.res?.status} ${shared?.res?.statusText}`;
        }
        throw new Error(msg);
      }
      return cloneResponse(shared.data);
    }
  }

  if (!skipLoader) {
    activeRequests++;
    loaderDiv.classList.add('visible');
  }

  const isFormData = body instanceof FormData;
  const headers = {
    ...(token && { Authorization: `Bearer ${token}` }),
    ...(!isFormData && { "Content-Type": "application/json" })
  };

  const executeFetch = async (overrideToken = null) => {
    const activeTok = overrideToken || token;
    const reqHeaders = {
      ...(activeTok && { Authorization: `Bearer ${activeTok}` }),
      ...(!isFormData && { "Content-Type": "application/json" })
    };
    let res, data;
    res = await fetch(API_BASE + endpoint, {
      method: upperMethod,
      headers: reqHeaders,
      credentials: "include",
      body: isFormData ? body : (body ? JSON.stringify(body) : null)
    });

    // Handle 204 No Content (common for DELETE requests)
    if (res.status === 204) {
      return { res, data: null };
    }

    // Check if response is JSON
    const contentType = res.headers.get("content-type");
    if (contentType && contentType.includes("application/json")) {
      data = await res.json();
    } else if (contentType && (contentType.includes("zip") || contentType.includes("octet-stream"))) {
      data = await res.blob();
    } else {
      // Fallback for non-JSON (e.g. HTML error pages)
      data = { message: await res.text() };
    }
    return { res, data };
  };

  let res, data;
  try {
    const promise = isGet
      ? executeFetch().then(result => {
          if (result.res.ok && !(result.data instanceof Blob)) {
            getCache.set(cacheKey, { ts: Date.now(), data: result.data });
          }
          return result;
        })
      : executeFetch();

    if (isGet && !fresh) {
      inFlightGets.set(cacheKey, promise);
    }

    const result = await promise;
    res = result.res;
    data = result.data;
  } finally {
    if (isGet && !fresh) {
      inFlightGets.delete(cacheKey);
    }
    if (!skipLoader) {
      activeRequests--;
      if (activeRequests <= 0) {
        activeRequests = 0;
        loaderDiv.classList.remove('visible');
      }
    }
  }

  // Handle Token Expiry (401 Unauthorized): try ONE silent refresh via HttpOnly cookie first
  if (
    res.status === 401 &&
    !endpoint.startsWith('/auth/login') &&
    !endpoint.startsWith('/auth/refresh') &&
    !endpoint.startsWith('/auth/logout') &&
    !window.location.pathname.includes('/login') &&
    !window.location.pathname.includes('/signup')
  ) {
    try {
      if (!window.__drRefreshPromise) {
        window.__drRefreshPromise = fetch(`${API_BASE}/auth/refresh`, {
          method: 'POST',
          credentials: 'include'
        })
          .then(r => (r.ok ? r.json() : null))
          .catch(() => null)
          .finally(() => {
            setTimeout(() => { window.__drRefreshPromise = null; }, 200);
          });
      }
      const refreshData = await window.__drRefreshPromise;
      if (refreshData && refreshData.token) {
        localStorage.setItem("token", refreshData.token);
        const retryResult = await executeFetch(refreshData.token);
        res = retryResult.res;
        data = retryResult.data;
      }
    } catch (_) {
      // fall through to login redirect
    }
  }

  if (res.status === 401 && !window.location.pathname.includes('/login') && !window.location.pathname.includes('/signup')) {
    localStorage.removeItem("token");
    localStorage.removeItem("userAvatar");
    clearApiCache();
    const currentPath = window.location.pathname + window.location.search;
    window.location.href = `/login?redirect=${encodeURIComponent(currentPath)}&expired=true`;
    return;
  }

  if (!res.ok) {
    let msg = data?.message || "Request failed";
    // If the error message looks like HTML, use the status text instead
    if (typeof msg === 'string' && msg.trim().startsWith('<')) {
      msg = `Request failed: ${res.status} ${res.statusText}`;
    }
    throw new Error(msg);
  }

  // Any successful write invalidates cached GET responses so UI is always fresh
  if (!isGet && !keepCache) {
    clearApiCache();
    triggerInstantActivityNotification(upperMethod, endpoint, body, data);
  }

  return isGet ? cloneResponse(data) : data;
}

// Instant local browser/SW notification (0ms on active device; deduped via tag with backend Web Push)
function fmtLocalINR(amount) {
  const n = Number(amount) || 0;
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export async function showLocalNotification({ title, body, url = '/dashboard', tag = 'dr-activity' } = {}) {
  try {
    if (!title) return;
    if (localStorage.getItem('dr_activity_alerts') === '0') return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    const options = {
      body: body || '',
      icon: '/assets/icons/icon-192.png',
      badge: '/assets/icons/icon-72.png',
      tag,
      renotify: true,
      vibrate: [100, 50, 100],
      data: { url }
    };

    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return;
      }
    }
    new Notification(title, options);
  } catch (err) {
    console.warn('[Local Notification] skipped:', err.message);
  }
}

function triggerInstantActivityNotification(method, endpoint, reqBody, resData) {
  const cleanPath = String(endpoint || '').split('?')[0];
  const item = (resData && resData.data && typeof resData.data === 'object') ? resData.data : (reqBody || {});
  const src = (reqBody && typeof reqBody === 'object' && !(reqBody instanceof FormData)) ? reqBody : {};

  let payload = null;

  if (cleanPath === '/expenses' && method === 'POST') {
    const amt = item.amount ?? src.amount;
    const cat = item.category || src.category || 'Expense';
    const desc = item.description || src.description || '';
    const over = item.isOverBudget ? ' (⚠️ Over monthly balance)' : '';
    payload = {
      title: `💸 Expense Added • ${fmtLocalINR(amt)}`,
      body: `${cat}${desc ? ` • ${desc}` : ''}${over}`,
      url: '/monthly',
      tag: 'dr-activity-expense_created'
    };
  } else if (/^\/expenses\/[^/]+$/.test(cleanPath) && method === 'PUT') {
    payload = {
      title: `✏️ Expense Updated • ${fmtLocalINR(item.amount ?? src.amount)}`,
      body: `${item.category || src.category || 'Expense'}`,
      url: '/monthly',
      tag: 'dr-activity-expense_updated'
    };
  } else if (/^\/expenses\/[^/]+$/.test(cleanPath) && method === 'DELETE') {
    payload = {
      title: `🗑️ Expense Deleted • ${fmtLocalINR(item.amount)}`,
      body: `${item.category || 'Expense'} removed.`,
      url: '/monthly',
      tag: 'dr-activity-expense_deleted'
    };
  } else if (cleanPath === '/expenses/bulk' && method === 'POST') {
    const added = Array.isArray(resData?.results?.added) ? resData.results.added : [];
    const total = added.reduce((s, e) => s + Number(e.amount || 0), 0);
    if (added.length > 0) {
      payload = {
        title: `🧾 ${added.length} Expenses Added • ${fmtLocalINR(total)}`,
        body: 'Saved via Bulk Entry.',
        url: '/dashboard',
        tag: 'dr-activity-expense_bulk'
      };
    }
  } else if (cleanPath === '/income' && method === 'POST') {
    payload = {
      title: `💰 Income Added • +${fmtLocalINR(item.amount ?? src.amount)}`,
      body: `${item.source || src.source || 'Income'}`,
      url: '/monthly',
      tag: 'dr-activity-income_created'
    };
  } else if (/^\/income\/[^/]+$/.test(cleanPath) && method === 'PUT') {
    payload = {
      title: `✏️ Income Updated • +${fmtLocalINR(item.amount ?? src.amount)}`,
      body: `${item.source || src.source || 'Income'}`,
      url: '/monthly',
      tag: 'dr-activity-income_updated'
    };
  } else if (/^\/income\/[^/]+$/.test(cleanPath) && method === 'DELETE') {
    payload = {
      title: `🗑️ Income Deleted • ${fmtLocalINR(item.amount)}`,
      body: `${item.source || 'Income'} removed.`,
      url: '/monthly',
      tag: 'dr-activity-income_deleted'
    };
  } else if (cleanPath === '/patches' && method === 'POST') {
    payload = {
      title: `⚡ Patch Saved • ${item.name || src.name || 'Template'}`,
      body: `${fmtLocalINR(item.amount ?? src.amount)} • ${item.category || src.category || 'General'}`,
      url: '/patches',
      tag: 'dr-activity-patch_created'
    };
  } else if (/^\/patches\/[^/]+$/.test(cleanPath) && method === 'PUT') {
    payload = {
      title: `⚡ Patch Updated • ${item.name || src.name || 'Template'}`,
      body: `${fmtLocalINR(item.amount ?? src.amount)} • ${item.category || src.category || 'General'}`,
      url: '/patches',
      tag: 'dr-activity-patch_updated'
    };
  } else if (/^\/patches\/[^/]+$/.test(cleanPath) && method === 'DELETE') {
    payload = {
      title: `🗑️ Patch Deleted`,
      body: 'Removed from your quick-fill patches.',
      url: '/patches',
      tag: 'dr-activity-patch_deleted'
    };
  } else if (cleanPath === '/categories' && method === 'POST') {
    payload = {
      title: `🏷️ Category Added • ${item.name || src.name || 'Category'}`,
      body: 'Ready to use in expenses & budgets.',
      url: '/dashboard',
      tag: 'dr-activity-category_created'
    };
  } else if (/^\/categories\/[^/]+$/.test(cleanPath) && method === 'PUT') {
    payload = {
      title: `🏷️ Category Updated • ${item.name || src.name || 'Category'}`,
      body: 'Updated across your dashboard & budgets.',
      url: '/dashboard',
      tag: 'dr-activity-category_updated'
    };
  } else if (/^\/categories\/[^/]+$/.test(cleanPath) && method === 'DELETE') {
    payload = {
      title: `🗑️ Category Removed`,
      body: 'Category removed from your list.',
      url: '/dashboard',
      tag: 'dr-activity-category_deleted'
    };
  } else if (cleanPath === '/budgets' && method === 'PUT') {
    const cat = item.category || src.category || 'Category';
    payload = item.deleted
      ? { title: `🎯 Budget Cleared • ${cat}`, body: 'Monthly limit removed.', url: '/monthly', tag: 'dr-activity-budget_deleted' }
      : { title: `🎯 Budget Set • ${cat}`, body: `Limit set to ${fmtLocalINR(item.amount ?? src.amount)}.`, url: '/monthly', tag: 'dr-activity-budget_updated' };
  } else if (cleanPath === '/budgets/bulk' && method === 'PUT') {
    const saved = item.saved ?? 0;
    const removed = item.removed ?? 0;
    payload = {
      title: `🎯 Budgets Updated`,
      body: `${saved} saved${removed ? `, ${removed} cleared` : ''}.`,
      url: '/monthly',
      tag: 'dr-activity-budget_bulk'
    };
  } else if (/^\/budgets\/[^/]+$/.test(cleanPath) && method === 'DELETE') {
    payload = {
      title: `🎯 Budget Cleared • ${item.category || 'Category'}`,
      body: 'Monthly limit removed.',
      url: '/monthly',
      tag: 'dr-activity-budget_deleted'
    };
  }

  if (payload) {
    showLocalNotification(payload);
  }
}

// Fire-and-forget client event ping (e.g. PDF report downloads)
export function notifyActivityEvent(type, details = {}) {
  if (type === 'report_downloaded') {
    showLocalNotification({
      title: '📄 Report Downloaded',
      body: details.label || 'Your Dhan₹ekha report PDF is ready.',
      url: details.url || '/dashboard',
      tag: 'dr-activity-report_downloaded'
    });
  }
  apiRequest('/notifications/event', 'POST', { type, ...details }, { skipLoader: true, keepCache: true })
    .catch(() => {});
}

/* ===============================
   TOAST NOTIFICATION HELPER
================================ */
export function showToast(message, type = "error") {
  // 1. Play Beep Sound (Short, subtle alert)
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) {
      const ctx = new AudioContext();
      // Chrome requires user gesture or resumed state
      if (ctx.state === 'running' || ctx.state === 'suspended') {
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

  // Always re-apply responsive styling (top drop-down toast for all viewports)
  Object.assign(toast.style, {
    position: "fixed",
    top: "calc(env(safe-area-inset-top, 0px) + 18px)",
    bottom: "auto",
    left: "50%",
    transform: "translateX(-50%) translateY(-28px)",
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

  // 3. Apply Dynamic Colors based on Type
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

  // 4. Set text and show with OK button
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
    toast.style.transform = "translateX(-50%) translateY(-28px)";
    if (toast.hideTimeout) clearTimeout(toast.hideTimeout);
  };
  toast.appendChild(okBtn);

  requestAnimationFrame(() => {
    toast.style.opacity = "1";
    toast.style.transform = "translateX(-50%) translateY(0)";
  });

  toast.hideTimeout = setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateX(-50%) translateY(-28px)";
  }, 3000);
}

/* ===============================
   5-SECOND DEFERRED UNDO TOAST HELPER
   Supports both:
   - showUndoToast(msg, { onUndo, onCommit, duration })  [deferred delete: zero API/push on Undo!]
   - showUndoToast(msg, onUndoFn, duration)              [legacy callback form]
================================ */
let undoToastTimer = null;
let pendingCommitFn = null;

window.addEventListener("beforeunload", () => {
  if (typeof pendingCommitFn === "function") {
    const fn = pendingCommitFn;
    pendingCommitFn = null;
    try { fn(); } catch (_) {}
  }
});

export function showUndoToast(message, optionsOrUndo, durationArg = 5000) {
  const opts = typeof optionsOrUndo === "function"
    ? { onUndo: optionsOrUndo, onCommit: null, duration: durationArg }
    : (optionsOrUndo || {});
  const duration = Number(opts.duration || durationArg || 5000);
  const onUndo = opts.onUndo;
  const onCommit = opts.onCommit;

  // Flush any previously queued deferred delete immediately before starting a new one
  if (typeof pendingCommitFn === "function") {
    const prevCommit = pendingCommitFn;
    pendingCommitFn = null;
    if (undoToastTimer) {
      clearTimeout(undoToastTimer);
      undoToastTimer = null;
    }
    Promise.resolve(prevCommit()).catch(() => {});
  }

  let toast = document.getElementById("dr-undo-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "dr-undo-toast";
    document.body.appendChild(toast);
  }

  const isMobile = window.matchMedia("(max-width: 768px)").matches;
  Object.assign(toast.style, {
    position: "fixed",
    left: "50%",
    bottom: isMobile ? "calc(92px + env(safe-area-inset-bottom, 0px))" : "28px",
    transform: "translateX(-50%) translateY(16px)",
    display: "flex",
    alignItems: "center",
    gap: "12px",
    maxWidth: "92vw",
    padding: "11px 14px 13px",
    borderRadius: "14px",
    background: "rgba(15, 23, 42, 0.96)",
    border: "1px solid rgba(255, 255, 255, 0.14)",
    boxShadow: "0 16px 38px rgba(0, 0, 0, 0.55)",
    backdropFilter: "blur(14px)",
    webkitBackdropFilter: "blur(14px)",
    color: "#f8fafc",
    fontSize: "0.86rem",
    fontWeight: "600",
    zIndex: "999999",
    overflow: "hidden",
    opacity: "0",
    transition: "opacity 0.24s ease, transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)"
  });

  toast.innerHTML = "";

  const textEl = document.createElement("span");
  textEl.textContent = message;
  textEl.style.whiteSpace = "nowrap";
  textEl.style.overflow = "hidden";
  textEl.style.textOverflow = "ellipsis";
  toast.appendChild(textEl);

  const undoBtn = document.createElement("button");
  undoBtn.type = "button";
  undoBtn.textContent = "Undo";
  Object.assign(undoBtn.style, {
    padding: "5px 12px",
    borderRadius: "8px",
    border: "1px solid rgba(56, 189, 248, 0.5)",
    background: "rgba(56, 189, 248, 0.18)",
    color: "#7dd3fc",
    fontSize: "0.8rem",
    fontWeight: "700",
    cursor: "pointer",
    flexShrink: "0"
  });

  const bar = document.createElement("div");
  Object.assign(bar.style, {
    position: "absolute",
    left: "0",
    bottom: "0",
    height: "3px",
    width: "100%",
    background: "linear-gradient(90deg, #38bdf8, #22c55e)",
    transformOrigin: "left center",
    transform: "scaleX(1)",
    transition: `transform ${duration}ms linear`
  });

  const hideToast = () => {
    if (undoToastTimer) {
      clearTimeout(undoToastTimer);
      undoToastTimer = null;
    }
    toast.style.opacity = "0";
    toast.style.transform = "translateX(-50%) translateY(16px)";
  };

  pendingCommitFn = typeof onCommit === "function" ? onCommit : null;

  undoBtn.addEventListener("click", async () => {
    undoBtn.disabled = true;
    // Cancel pending delete so neither DELETE nor POST nor push notification fires!
    pendingCommitFn = null;
    if (undoToastTimer) {
      clearTimeout(undoToastTimer);
      undoToastTimer = null;
    }
    try {
      if (typeof onUndo === "function") await onUndo();
      hideToast();
      showToast(typeof onCommit === "function" ? "Delete cancelled" : "Restored successfully!", "success");
    } catch (err) {
      hideToast();
      showToast(err.message || "Could not restore item", "error");
    }
  });

  toast.appendChild(undoBtn);
  toast.appendChild(bar);

  if (undoToastTimer) clearTimeout(undoToastTimer);

  requestAnimationFrame(() => {
    toast.style.opacity = "1";
    toast.style.transform = "translateX(-50%) translateY(0)";
    requestAnimationFrame(() => {
      bar.style.transform = "scaleX(0)";
    });
  });

  undoToastTimer = setTimeout(async () => {
    const commit = pendingCommitFn;
    pendingCommitFn = null;
    hideToast();
    if (typeof commit === "function") {
      try {
        await commit();
      } catch (err) {
        if (typeof onUndo === "function") {
          try { await onUndo(); } catch (_) {}
        }
        showToast("Failed to delete: " + (err.message || "Unknown error"), "error");
      }
    }
  }, duration);
}

/* ===============================
   CUSTOM APP-STYLE CONFIRM MODAL
   Replaces ugly browser confirm() dialogs across Dhan₹ekha
================================ */
export function showConfirmModal({
  title = "Confirm Action",
  message = "Are you sure you want to continue?",
  itemLabel = "",
  confirmText = "Delete",
  cancelText = "Cancel",
  danger = true,
  icon = null
} = {}) {
  return new Promise((resolve) => {
    let backdrop = document.getElementById("dr-confirm-backdrop");
    if (!backdrop) {
      backdrop = document.createElement("div");
      backdrop.id = "dr-confirm-backdrop";
      Object.assign(backdrop.style, {
        position: "fixed",
        inset: "0",
        zIndex: "999998",
        display: "none",
        alignItems: "center",
        justifyContent: "center",
        padding: "20px",
        background: "rgba(3, 6, 14, 0.78)",
        backdropFilter: "blur(10px)",
        webkitBackdropFilter: "blur(10px)",
        opacity: "0",
        transition: "opacity 0.2s ease"
      });
      document.body.appendChild(backdrop);
    }

    const accentBg = danger ? "rgba(239, 68, 68, 0.14)" : "rgba(16, 185, 129, 0.14)";
    const accentBorder = danger ? "rgba(239, 68, 68, 0.55)" : "rgba(52, 211, 153, 0.55)";
    const accentBtn = danger
      ? "linear-gradient(135deg, #f43f5e, #e11d48)"
      : "linear-gradient(135deg, #10b981, #06b6d4)";
    const btnColor = danger ? "#ffffff" : "#031512";

    const resolvedIcon = icon || (danger ? "delete" : "edit");
    const ICON_SVGS = {
      edit: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1.003 1.003 0 0 0 0-1.42l-2.34-2.34a1.003 1.003 0 0 0-1.42 0l-1.83 1.83 3.75 3.75 1.84-1.82z"/></svg>`,
      delete: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
      unlock: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`
    };

    backdrop.innerHTML = "";
    const card = document.createElement("div");
    card.setAttribute("role", "alertdialog");
    card.setAttribute("aria-modal", "true");
    Object.assign(card.style, {
      width: "100%",
      maxWidth: "356px",
      padding: "24px 22px 20px",
      borderRadius: "22px",
      background: "linear-gradient(160deg, rgba(15, 23, 42, 0.98), rgba(7, 13, 27, 0.98))",
      border: "1px solid rgba(148, 163, 184, 0.22)",
      boxShadow: "0 28px 72px rgba(0, 0, 0, 0.72)",
      textAlign: "center",
      color: "#f8fafc",
      fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif",
      transform: "scale(0.94) translateY(12px)",
      transition: "transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)"
    });

    const ico = document.createElement("div");
    ico.innerHTML = ICON_SVGS[resolvedIcon] || (danger ? ICON_SVGS.delete : ICON_SVGS.edit);
    Object.assign(ico.style, {
      width: "54px",
      height: "46px",
      margin: "0 auto 14px",
      borderRadius: "14px",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      color: danger ? "#f87171" : "#34d399",
      background: accentBg,
      border: `1.5px solid ${accentBorder}`
    });
    card.appendChild(ico);

    const h = document.createElement("h3");
    h.textContent = title;
    Object.assign(h.style, {
      margin: "0 0 8px",
      fontSize: "1.12rem",
      fontWeight: "800",
      letterSpacing: "-0.01em",
      color: "#f8fafc"
    });
    card.appendChild(h);

    const p = document.createElement("p");
    p.textContent = message;
    Object.assign(p.style, {
      margin: itemLabel ? "0 0 12px" : "0 0 20px",
      fontSize: "0.88rem",
      lineHeight: "1.5",
      color: "#94a3b8"
    });
    card.appendChild(p);

    if (itemLabel) {
      const pill = document.createElement("div");
      pill.textContent = itemLabel;
      Object.assign(pill.style, {
        display: "inline-block",
        maxWidth: "100%",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        padding: "6px 13px",
        marginBottom: "20px",
        borderRadius: "999px",
        background: "rgba(255, 255, 255, 0.06)",
        border: "1px solid rgba(255, 255, 255, 0.12)",
        color: "#f1f5f9",
        fontSize: "0.84rem",
        fontWeight: "700"
      });
      card.appendChild(pill);
    }

    const actions = document.createElement("div");
    Object.assign(actions.style, {
      display: "grid",
      gridTemplateColumns: "1fr 1fr",
      gap: "10px"
    });

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = cancelText;
    Object.assign(cancelBtn.style, {
      padding: "11px 14px",
      borderRadius: "12px",
      border: "1px solid rgba(148, 163, 184, 0.24)",
      background: "rgba(255, 255, 255, 0.06)",
      color: "#e2e8f0",
      fontSize: "0.88rem",
      fontWeight: "700",
      cursor: "pointer"
    });

    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.textContent = confirmText;
    Object.assign(okBtn.style, {
      padding: "11px 14px",
      borderRadius: "12px",
      border: "none",
      background: accentBtn,
      color: btnColor,
      fontSize: "0.88rem",
      fontWeight: "800",
      cursor: "pointer",
      boxShadow: danger ? "0 8px 22px rgba(244, 63, 94, 0.35)" : "0 8px 22px rgba(16, 185, 129, 0.3)"
    });

    actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);
    card.appendChild(actions);
    backdrop.appendChild(card);

    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey);
      backdrop.style.opacity = "0";
      card.style.transform = "scale(0.94) translateY(10px)";
      setTimeout(() => {
        backdrop.style.display = "none";
        resolve(val);
      }, 180);
    };

    const onKey = (e) => {
      if (e.key === "Escape") finish(false);
      else if (e.key === "Enter") finish(true);
    };

    cancelBtn.addEventListener("click", () => finish(false));
    okBtn.addEventListener("click", () => finish(true));
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) finish(false); }, { once: false });
    document.addEventListener("keydown", onKey);

    backdrop.style.display = "flex";
    requestAnimationFrame(() => {
      backdrop.style.opacity = "1";
      card.style.transform = "scale(1) translateY(0)";
      okBtn.focus();
    });
  });
}

window.showConfirmModal = showConfirmModal;
