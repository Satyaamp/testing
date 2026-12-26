import { apiRequest, showToast } from './api.js';

/* =============================================================
   DHANREKHA TRANSACTION HISTORY (Strict Server-Side Pagination)
   + Paytm/GPay-Style High-DPI Canvas JPG Receipt & Native Share
============================================================= */

const state = {
  page: 1,
  limit: 15,
  type: 'all',
  search: '',
  month: '',
  year: '',
  items: [],
  totalPages: 1,
  total: 0,
  isLoadingMore: false,
  hasMore: true
};

let searchTimer = null;
let activeTx = null;
let scrollObserver = null;
let lastIsMobile = null;
let yearsLoaded = false;

function isMobileScrollMode() {
  return window.matchMedia('(max-width: 768px)').matches;
}

function fmtINR(amount, decimals = true) {
  const n = Number(amount) || 0;
  return `₹${n.toLocaleString('en-IN', decimals
    ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
    : { maximumFractionDigits: 2 })}`;
}

function fmtShortDate(dateStr) {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtGroupLabel(dateStr) {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return 'Unknown Date';
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);

  const key = (dt) => `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`;
  const formatted = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  if (key(d) === key(today)) return `Today • ${formatted}`;
  if (key(d) === key(yest)) return `Yesterday • ${formatted}`;
  return formatted;
}

function getServerTimestamp(tx) {
  if (tx.createdAt) {
    const d = new Date(tx.createdAt);
    if (!isNaN(d.getTime())) return d;
  }
  // Fallback for legacy records without createdAt: first 8 hex chars of Mongo ObjectId = Unix seconds
  if (tx._id && /^[a-fA-F0-9]{24}$/.test(String(tx._id))) {
    const secs = parseInt(String(tx._id).substring(0, 8), 16);
    if (!isNaN(secs)) return new Date(secs * 1000);
  }
  return new Date(tx.date);
}

function fmtISTDateTime(tx) {
  const d = getServerTimestamp(tx);
  if (isNaN(d.getTime())) return '-';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).formatToParts(d);
  const map = {};
  parts.forEach(p => { map[p.type] = p.value; });
  const dayPeriod = (map.dayPeriod || '').toUpperCase();
  return `${map.day}-${map.month}-${map.year} ${map.hour}:${map.minute} ${dayPeriod}`;
}

function makeFileStamp(tx) {
  return fmtISTDateTime(tx).replace(/[^0-9]/g, '').slice(0, 14) || 'receipt';
}

function getInitials(label) {
  const cleaned = String(label || 'TX').replace(/[^a-zA-Z0-9 ]/g, '').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (cleaned.slice(0, 2) || 'TX').toUpperCase();
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function populateYearFilter(years) {
  const sel = document.getElementById('histYearFilter');
  if (!sel) return;
  const currentVal = sel.value || state.year;
  const list = (Array.isArray(years) && years.length > 0)
    ? years
    : [new Date().getFullYear()];
  sel.innerHTML = '<option value="">All Years</option>' +
    list.map(y => `<option value="${y}">${y}</option>`).join('');
  if (currentVal && list.map(String).includes(String(currentVal))) {
    sel.value = String(currentVal);
  }
}

function renderSkeletons() {
  const feed = document.getElementById('histFeed');
  if (!feed) return;
  feed.innerHTML = Array.from({ length: 6 })
    .map(() => '<div class="hist-skeleton"></div>')
    .join('');
}

function setLoadMoreSkeletons(show) {
  const box = document.getElementById('histLoadMoreSkeletons');
  if (!box) return;
  box.innerHTML = show
    ? Array.from({ length: 3 }).map(() => '<div class="hist-skeleton"></div>').join('')
    : '';
}

function setMobileStatus(html = '') {
  const statusEl = document.getElementById('histMobileStatus');
  if (statusEl) statusEl.innerHTML = html;
}

async function fetchHistoryPage({ scrollTop = false, append = false } = {}) {
  const mobileMode = isMobileScrollMode();
  if (append && (!mobileMode || state.isLoadingMore || !state.hasMore)) return;

  if (append) {
    state.isLoadingMore = true;
    setMobileStatus('');
    setLoadMoreSkeletons(true);
  } else {
    state.isLoadingMore = false;
    setLoadMoreSkeletons(false);
    setMobileStatus('');
    renderSkeletons();
  }

  const targetPage = append ? state.page + 1 : state.page;
  const params = new URLSearchParams({
    page: String(targetPage),
    limit: String(state.limit),
    type: state.type,
    sortBy: 'date',
    sortOrder: 'desc'
  });
  if (state.search.trim()) params.set('search', state.search.trim());
  if (state.month) params.set('month', state.month);
  if (state.year) params.set('year', state.year);

  try {
    const res = await apiRequest(`/expenses/transactions/paginated?${params.toString()}`, 'GET', null, {
      skipLoader: true
    });
    const data = res?.data || {};
    const txns = Array.isArray(data.transactions) ? data.transactions : [];
    const pg = data.pagination || {};
    const kpis = data.kpis || {};

    // Populate year dropdown strictly from actual MongoDB years (once per session)
    if (!yearsLoaded && Array.isArray(data.availableYears) && data.availableYears.length > 0) {
      populateYearFilter(data.availableYears);
      yearsLoaded = true;
    }

    state.total = Number(pg.total || 0);
    state.totalPages = Math.max(1, Number(pg.totalPages || 1));
    state.page = Math.min(Math.max(1, Number(pg.page || targetPage)), state.totalPages);
    state.hasMore = state.page < state.totalPages;

    if (append) {
      state.items = [...state.items, ...txns];
    } else {
      state.items = txns;
    }

    // Update KPI Strip
    const kpiExp = document.getElementById('histKpiExpense');
    const kpiInc = document.getElementById('histKpiIncome');
    const kpiCnt = document.getElementById('histKpiCount');
    const kpiSplit = document.getElementById('histKpiSplit');
    if (kpiExp) kpiExp.textContent = fmtINR(kpis.totalExpense || 0, false);
    if (kpiInc) kpiInc.textContent = fmtINR(kpis.totalIncome || 0, false);
    if (kpiCnt) kpiCnt.textContent = String(kpis.totalTransactions ?? state.total);
    if (kpiSplit) {
      const drCnt = Number(kpis.expenseCount ?? 0);
      const crCnt = Number(kpis.incomeCount ?? 0);
      kpiSplit.innerHTML = `<span class="dr">${drCnt} DR</span><span class="sep">•</span><span class="cr">${crCnt} CR</span>`;
    }

    renderFeed(state.items);
    renderPagination(pg);

    if (mobileMode) {
      if (state.items.length === 0) {
        setMobileStatus('');
      } else if (!state.hasMore) {
        setMobileStatus(`You're all caught up • ${state.total} transactions`);
      } else {
        setMobileStatus('');
      }
    }

    if (scrollTop && !append) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  } catch (err) {
    if (append) {
      setMobileStatus(`<button type="button" class="hist-retry-btn" id="histRetryMoreBtn">Couldn't load more — Tap to retry</button>`);
      document.getElementById('histRetryMoreBtn')?.addEventListener('click', () => {
        fetchHistoryPage({ append: true });
      });
    } else {
      const feed = document.getElementById('histFeed');
      if (feed) {
        feed.innerHTML = `
          <div class="hist-empty">
            <div class="hist-empty-icon">⚠️</div>
            <p>Could not load history: ${escapeHtml(err.message)}</p>
          </div>`;
      }
    }
  } finally {
    state.isLoadingMore = false;
    setLoadMoreSkeletons(false);
  }
}

function setupInfiniteScroll() {
  const sentinel = document.getElementById('histScrollSentinel');
  if (!sentinel || !('IntersectionObserver' in window)) return;

  if (scrollObserver) scrollObserver.disconnect();
  scrollObserver = new IntersectionObserver((entries) => {
    if (!isMobileScrollMode()) return;
    if (entries.some(e => e.isIntersecting) && state.hasMore && !state.isLoadingMore && state.items.length > 0) {
      fetchHistoryPage({ append: true });
    }
  }, { rootMargin: '220px' });

  scrollObserver.observe(sentinel);
}

function renderFeed(txns) {
  const feed = document.getElementById('histFeed');
  if (!feed) return;

  if (!txns.length) {
    feed.innerHTML = `
      <div class="hist-empty">
        <div class="hist-empty-icon">🧾</div>
        <p style="margin:0; font-weight:700; color:#e2e8f0;">No transactions found</p>
        <p style="margin:4px 0 0; font-size:0.8rem;">Try changing your filter or search keyword.</p>
      </div>`;
    return;
  }

  // Group items by calendar day
  const groups = new Map();
  txns.forEach((tx, idx) => {
    const dKey = new Date(tx.date).toISOString().slice(0, 10);
    if (!groups.has(dKey)) groups.set(dKey, { label: fmtGroupLabel(tx.date), rows: [] });
    groups.get(dKey).rows.push({ tx, idx });
  });

  let html = '';
  for (const [, group] of groups) {
    const dayNet = group.rows.reduce((sum, { tx }) => (
      sum + (tx.type === 'income' ? Number(tx.amount || 0) : -Number(tx.amount || 0))
    ), 0);
    const netLabel = fmtINR(Math.abs(dayNet), false);

    html += `<section class="hist-group">
      <div class="hist-group-header">
        <span>${escapeHtml(group.label)}</span>
        <span class="amount-cell" style="color:${dayNet >= 0 ? '#4ade80' : '#fda4af'};">${escapeHtml(netLabel)}</span>
      </div>`;

    group.rows.forEach(({ tx, idx }) => {
      const isIncome = tx.type === 'income';
      const title = isIncome ? (tx.source || 'Income') : (tx.category || 'Expense');
      const desc = isIncome
        ? 'Received to account'
        : (tx.description && tx.description !== '-' ? tx.description : 'Expense entry');
      const originLabel = !isIncome && tx.source ? tx.source : '';

      html += `
        <div class="hist-tx-row" role="button" tabindex="0" data-idx="${idx}">
          <div class="hist-tx-avatar ${isIncome ? 'cr' : 'dr'}">${escapeHtml(getInitials(title))}</div>
          <div class="hist-tx-body">
            <div class="hist-tx-title">${escapeHtml(title)}</div>
            <div class="hist-tx-meta">
              <span style="overflow:hidden; text-overflow:ellipsis;">${escapeHtml(desc)}</span>
              ${originLabel ? `<span class="hist-origin-tag">${escapeHtml(originLabel)}</span>` : ''}
            </div>
          </div>
          <div class="hist-tx-right">
            <div class="hist-tx-amt ${isIncome ? 'cr' : 'dr'} transaction-amount">${escapeHtml(fmtINR(tx.amount, false))}</div>
            <div class="hist-tx-sub">${isIncome ? 'Credited' : 'Paid'} • Receipt ›</div>
          </div>
        </div>`;
    });

    html += `</section>`;
  }

  feed.innerHTML = html;

  feed.querySelectorAll('.hist-tx-row').forEach(row => {
    const open = () => {
      const tx = state.items[Number(row.dataset.idx)];
      if (tx) openReceiptModal(tx);
    };
    row.addEventListener('click', open);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });
}

function renderPagination(pg) {
  const prevBtn = document.getElementById('histPrevBtn');
  const nextBtn = document.getElementById('histNextBtn');
  const info = document.getElementById('histPgInfo');
  const page = Number(pg.page || state.page);
  const totalPages = Math.max(1, Number(pg.totalPages || 1));
  const total = Number(pg.total || 0);

  if (prevBtn) prevBtn.disabled = page <= 1;
  if (nextBtn) nextBtn.disabled = page >= totalPages;
  if (info) info.textContent = `Page ${page} of ${totalPages} • ${total} txns`;
}

/* =============================================================
   RECEIPT / INVOICE MODAL
============================================================= */
function openReceiptModal(tx) {
  activeTx = tx;
  const isIncome = tx.type === 'income';
  const addedAtIST = fmtISTDateTime(tx);
  const title = isIncome ? (tx.source || 'Income') : (tx.category || 'Expense');
  const desc = isIncome ? (tx.source || 'Income credited') : (tx.description && tx.description !== '-' ? tx.description : '—');
  const dateText = fmtShortDate(tx.date);
  const userName = (localStorage.getItem('userName') || 'Dhan₹ekha User').trim();

  const hero = document.getElementById('rcptHero');
  if (hero) hero.classList.toggle('is-expense', !isIncome);

  document.getElementById('rcptStatusLabel').textContent = isIncome ? 'Money Received' : 'Expense Recorded';
  document.getElementById('rcptAmount').textContent = fmtINR(tx.amount, true);
  document.getElementById('rcptDateSub').textContent = dateText;
  document.getElementById('rcptType').textContent = isIncome ? 'Credit (CR)' : 'Debit (DR)';
  document.getElementById('rcptCategory').textContent = title;
  document.getElementById('rcptDesc').textContent = desc;
  document.getElementById('rcptStatus').textContent = tx.isOverBudget ? 'Over Monthly Balance' : 'Completed';
  document.getElementById('rcptStatus').style.color = tx.isOverBudget ? '#dc2626' : '#059669';
  document.getElementById('rcptOrigin').textContent = isIncome ? 'Income Entry' : (tx.source || 'Dashboard').replace(/^./, c => c.toUpperCase());
  document.getElementById('rcptUser').textContent = userName;
  document.getElementById('rcptAddedAt').textContent = addedAtIST;

  const backdrop = document.getElementById('rcptBackdrop');
  if (backdrop) {
    backdrop.classList.add('open');
    document.body.classList.add('modal-open');
  }
}

function closeReceiptModal() {
  const backdrop = document.getElementById('rcptBackdrop');
  if (backdrop) backdrop.classList.remove('open');
  document.body.classList.remove('modal-open');
}

/* =============================================================
   HIGH-DPI CANVAS JPG RECEIPT GENERATOR (100% Offline, No CDN)
============================================================= */
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function generateReceiptCanvas(tx) {
  const W = 840;
  const H = 1120;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const isIncome = tx.type === 'income';
  const addedAtIST = fmtISTDateTime(tx);
  const title = isIncome ? (tx.source || 'Income') : (tx.category || 'Expense');
  const desc = isIncome ? (tx.source || 'Income credited') : (tx.description && tx.description !== '-' ? tx.description : '—');
  const userName = (localStorage.getItem('userName') || 'Dhan₹ekha User').trim();
  const originText = isIncome ? 'Income Entry' : (tx.source || 'Dashboard').replace(/^./, c => c.toUpperCase());

  // Soft outer backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#0b1222');
  bgGrad.addColorStop(1, '#111827');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // White receipt card
  const cx = 56, cy = 56, cw = W - 112, ch = H - 112;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 18;
  roundRectPath(ctx, cx, cy, cw, ch, 40);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Clip header inside rounded card
  ctx.save();
  roundRectPath(ctx, cx, cy, cw, ch, 40);
  ctx.clip();

  const headerH = 385;
  const hdrGrad = ctx.createLinearGradient(cx, cy, cx + cw, cy + headerH);
  if (isIncome) {
    hdrGrad.addColorStop(0, '#047857');
    hdrGrad.addColorStop(1, '#0f766e');
  } else {
    hdrGrad.addColorStop(0, '#fff1f2');
    hdrGrad.addColorStop(1, '#fecdd3');
  }
  ctx.fillStyle = hdrGrad;
  ctx.fillRect(cx, cy, cw, headerH);

  // Brand label
  ctx.fillStyle = isIncome ? 'rgba(255,255,255,0.92)' : '#881337';
  ctx.font = 'bold 26px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Dhan₹ekha  •  Transaction Receipt', W / 2, cy + 68);

  // Checkmark circle
  const chkY = cy + 148;
  ctx.beginPath();
  ctx.arc(W / 2, chkY, 54, 0, Math.PI * 2);
  ctx.fillStyle = isIncome ? 'rgba(34,197,94,0.25)' : 'rgba(225,29,72,0.16)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(W / 2, chkY, 42, 0, Math.PI * 2);
  ctx.fillStyle = isIncome ? '#22c55e' : '#e11d48';
  ctx.fill();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 17, chkY + 1);
  ctx.lineTo(W / 2 - 5, chkY + 14);
  ctx.lineTo(W / 2 + 19, chkY - 13);
  ctx.stroke();

  // Status
  ctx.fillStyle = isIncome ? 'rgba(255,255,255,0.82)' : '#9f1239';
  ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText(isIncome ? 'MONEY RECEIVED' : 'EXPENSE RECORDED', W / 2, cy + 236);

  // Big Amount
  ctx.fillStyle = isIncome ? '#ffffff' : '#be123c';
  ctx.font = '900 72px "Segoe UI", Arial, sans-serif';
  ctx.fillText(fmtINR(tx.amount, true), W / 2, cy + 312);

  // Date
  ctx.fillStyle = isIncome ? 'rgba(255,255,255,0.78)' : '#9f1239';
  ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText(fmtShortDate(tx.date), W / 2, cy + 354);

  // Dashed tear line
  const tearY = cy + headerH + 34;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.moveTo(cx + 40, tearY);
  ctx.lineTo(cx + cw - 40, tearY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Detail rows
  const rows = [
    ['Status', tx.isOverBudget ? 'Over Monthly Balance' : 'Completed', tx.isOverBudget ? '#dc2626' : '#059669'],
    ['Type', isIncome ? 'Credit (CR)' : 'Debit (DR)', isIncome ? '#059669' : '#e11d48'],
    [isIncome ? 'Source' : 'Category', title, '#0f172a'],
    ['Description', desc, '#334155'],
    ['Account', userName, '#0f172a'],
    ['Added Via', originText, '#0f172a'],
    ['Added On', addedAtIST, '#0f172a']
  ];

  let ry = tearY + 62;
  rows.forEach(([k, v, valColor], i) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748b';
    ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText(k, cx + 46, ry);

    ctx.textAlign = 'right';
    ctx.fillStyle = valColor;
    ctx.font = 'bold 24px "Segoe UI", Arial, sans-serif';
    const strVal = String(v || '—');
    const clipped = strVal.length > 28 ? strVal.slice(0, 27) + '…' : strVal;
    ctx.fillText(clipped, cx + cw - 46, ry);

    if (i < rows.length - 1) {
      ctx.strokeStyle = '#f1f5f9';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx + 46, ry + 26);
      ctx.lineTo(cx + cw - 46, ry + 26);
      ctx.stroke();
    }
    ry += 66;
  });

  // Footer strip
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(cx, cy + ch - 84, cw, 84);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy + ch - 84);
  ctx.lineTo(cx + cw, cy + ch - 84);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748b';
  ctx.font = '600 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Generated by Dhan₹ekha  •  Where Your Money Tells a Story', W / 2, cy + ch - 34);

  ctx.restore();
  return canvas;
}

function downloadReceiptJPG() {
  if (!activeTx) return;
  const canvas = generateReceiptCanvas(activeTx);
  const filename = `DhanRekha_Receipt_${makeFileStamp(activeTx)}.jpg`;
  const link = document.createElement('a');
  link.download = filename;
  link.href = canvas.toDataURL('image/jpeg', 0.94);
  link.click();
  showToast('Receipt JPG downloaded!', 'success');
}

async function shareReceiptImage() {
  if (!activeTx) return;
  const canvas = generateReceiptCanvas(activeTx);
  const stamp = makeFileStamp(activeTx);
  const addedAtIST = fmtISTDateTime(activeTx);
  const filename = `DhanRekha_Receipt_${stamp}.jpg`;
  const isIncome = activeTx.type === 'income';
  const title = isIncome ? (activeTx.source || 'Income') : (activeTx.category || 'Expense');

  try {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.94));
    if (!blob) throw new Error('Could not generate image');
    const file = new File([blob], filename, { type: 'image/jpeg' });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: `Dhan₹ekha Receipt • ${title}`,
        text: `${isIncome ? 'Received' : 'Paid'} ${fmtINR(activeTx.amount, true)} (${title}) • Added ${addedAtIST}`,
        files: [file]
      });
      return;
    }
    // Fallback for desktop browsers without file share
    downloadReceiptJPG();
    showToast('Saved JPG — ready to share anywhere!', 'success');
  } catch (err) {
    if (err && err.name === 'AbortError') return; // User closed share sheet
    downloadReceiptJPG();
  }
}

/* =============================================================
   INIT & EVENT LISTENERS
============================================================= */
function init() {
  populateYearFilter();

  const searchInput = document.getElementById('histSearch');
  const clearBtn = document.getElementById('histClearSearch');
  searchInput?.addEventListener('input', () => {
    const val = searchInput.value;
    clearBtn?.classList.toggle('visible', val.length > 0);
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = val;
      state.page = 1;
      fetchHistoryPage();
    }, 320);
  });

  clearBtn?.addEventListener('click', () => {
    if (searchInput) searchInput.value = '';
    clearBtn.classList.remove('visible');
    state.search = '';
    state.page = 1;
    fetchHistoryPage();
  });

  document.querySelectorAll('.hist-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('.hist-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      state.type = chip.dataset.type || 'all';
      state.page = 1;
      fetchHistoryPage();
    });
  });

  document.getElementById('histMonthFilter')?.addEventListener('change', (e) => {
    state.month = e.target.value;
    state.page = 1;
    fetchHistoryPage();
  });

  document.getElementById('histYearFilter')?.addEventListener('change', (e) => {
    state.year = e.target.value;
    state.page = 1;
    fetchHistoryPage();
  });

  document.getElementById('histLimitSelect')?.addEventListener('change', (e) => {
    state.limit = parseInt(e.target.value, 10) || 15;
    state.page = 1;
    fetchHistoryPage({ scrollTop: true });
  });

  document.getElementById('histPrevBtn')?.addEventListener('click', () => {
    if (state.page > 1) {
      state.page--;
      fetchHistoryPage({ scrollTop: true });
    }
  });

  document.getElementById('histNextBtn')?.addEventListener('click', () => {
    if (state.page < state.totalPages) {
      state.page++;
      fetchHistoryPage({ scrollTop: true });
    }
  });

  // Share Link panel listeners (shares active History filters as read-only snapshot)
  const shareToggleBtn = document.getElementById('histShareToggleBtn');
  const sharePanel = document.getElementById('histSharePanel');
  const genBtn = document.getElementById('histGenLinkBtn');
  const expirySelect = document.getElementById('histExpirySelect');
  const resultRow = document.getElementById('histShareResult');
  const urlInput = document.getElementById('histShareUrl');
  const copyBtn = document.getElementById('histCopyLinkBtn');
  const openBtn = document.getElementById('histOpenSharedBtn');
  const nativeShareBtn = document.getElementById('histNativeShareBtn');
  const shareMeta = document.getElementById('histShareMeta');

  const closeSharePanel = () => {
    if (!sharePanel) return;
    sharePanel.classList.remove('open');
    sharePanel.setAttribute('aria-hidden', 'true');
    shareToggleBtn?.setAttribute('aria-expanded', 'false');
  };

  shareToggleBtn?.addEventListener('click', () => {
    if (!sharePanel) return;
    const opening = !sharePanel.classList.contains('open');
    if (opening) {
      sharePanel.classList.add('open');
      sharePanel.setAttribute('aria-hidden', 'false');
      shareToggleBtn.setAttribute('aria-expanded', 'true');
      if (resultRow && shareMeta) {
        resultRow.style.display = 'none';
        shareMeta.textContent = 'Anyone with this link can view (no login needed).';
      }
    } else {
      closeSharePanel();
    }
  });

  document.getElementById('histShareCloseBtn')?.addEventListener('click', closeSharePanel);

  genBtn?.addEventListener('click', async () => {
    const payload = {
      type: state.type || 'all',
      search: (state.search || '').trim(),
      expiryOption: expirySelect?.value || '7d'
    };
    if (state.month) payload.month = Number(state.month);
    if (state.year) payload.year = Number(state.year);

    genBtn.disabled = true;
    genBtn.textContent = 'Creating...';
    try {
      const res = await apiRequest('/share', 'POST', payload, { skipLoader: true });
      const data = res?.data;
      if (!data?.path) throw new Error('Could not generate share link.');
      const fullUrl = `${window.location.origin}${data.path}`;
      if (urlInput) urlInput.value = fullUrl;
      if (openBtn) openBtn.href = fullUrl;
      if (resultRow) resultRow.style.display = 'flex';
      if (shareMeta) {
        const expText = data.expiresAt
          ? `Expires ${new Date(data.expiresAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })} IST`
          : 'Never expires (revoke anytime in Profile)';
        shareMeta.textContent = `✓ Link ready • ${expText}`;
      }
      showToast('Share link created!', 'success');
    } catch (err) {
      showToast(err.message || 'Could not create share link', 'error');
    } finally {
      genBtn.disabled = false;
      genBtn.textContent = 'Generate';
    }
  });

  copyBtn?.addEventListener('click', async () => {
    if (!urlInput?.value) return;
    try {
      await navigator.clipboard.writeText(urlInput.value);
      showToast('Link copied to clipboard!', 'success');
    } catch {
      urlInput.select();
      document.execCommand('copy');
      showToast('Link copied!', 'success');
    }
  });

  nativeShareBtn?.addEventListener('click', async () => {
    const link = urlInput?.value;
    if (!link) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Dhan₹ekha Shared History',
          text: 'View this read-only Dhan₹ekha transaction snapshot:',
          url: link
        });
        return;
      } catch (e) {
        if (e?.name === 'AbortError') return;
      }
    }
    copyBtn?.click();
  });

  // Receipt modal listeners
  document.getElementById('rcptCloseBtn')?.addEventListener('click', closeReceiptModal);
  document.getElementById('rcptBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'rcptBackdrop') closeReceiptModal();
  });
  document.getElementById('rcptDownloadBtn')?.addEventListener('click', downloadReceiptJPG);
  document.getElementById('rcptShareBtn')?.addEventListener('click', shareReceiptImage);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeReceiptModal();
      closeSharePanel();
    }
  });

  lastIsMobile = isMobileScrollMode();
  setupInfiniteScroll();
  window.addEventListener('resize', () => {
    const nowMobile = isMobileScrollMode();
    if (nowMobile !== lastIsMobile) {
      lastIsMobile = nowMobile;
      state.page = 1;
      fetchHistoryPage({ scrollTop: true });
    }
  });

  fetchHistoryPage();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
