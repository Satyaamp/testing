import { apiRequest, showToast } from './api.js';

// Complete tour covering every Dashboard nav item, action, card, utility, chart, and table
const TOUR_STEPS = [
  {
    selector: '.balance-card',
    title: 'Remaining Balance',
    body: 'Your live monthly purse (Income − Expense). Liquid fill reacts immediately — tap anytime for yearly & monthly breakdown.'
  },
  {
    selector: 'button[onclick="openExpense()"]',
    title: 'New Expense',
    body: 'Log daily spending in seconds. You can also save recurring bills as Patches for 1-tap auto-fill with countdown save.'
  },
  {
    selector: 'button[onclick="openIncome()"]',
    title: 'Monthly Budget (Income)',
    body: 'Add salary, freelance, or any inflow here so Dhan₹ekha calculates your safe remaining balance.'
  },
  {
    selector: '.dock-categories',
    title: 'Categories & Default Limits',
    body: 'Create custom categories, pick theme colors, and set default monthly budgets once — they apply automatically every month.'
  },
  {
    selector: '.dock-reports',
    title: 'Statement & Reports',
    body: 'Open your full authenticated statement with date filters, running balance, and clean PDF / Excel exports.'
  },
  {
    selector: 'div[onclick="openBreakdownModal(\'income\')"]',
    title: 'Total Income Card',
    body: 'Shows total money earned across the active period. Tap to inspect year-wise and month-wise income breakdown.'
  },
  {
    selector: 'div[onclick="openBreakdownModal(\'expense\')"]',
    title: 'Total Expense Card',
    body: 'Shows total money spent with live % ratio against your income. Tap to drill down by year and month.'
  },
  {
    selector: '#navReminderBtn',
    title: 'Daily Reminder Bell',
    body: 'Enable smart daily WebPush reminders at your preferred time so you never forget to log an expense.'
  },
  {
    selector: '.mobile-reminder-inline-btn',
    title: 'Daily Reminder Bell',
    body: 'Enable smart daily WebPush reminders at your preferred time so you never forget to log an expense.'
  },
  {
    selector: '.nav-btn-monthly',
    title: 'Monthly View & Budget Graph',
    body: 'Explore Expenses by Category bars, Budget vs Actual Chart.js graph, daily calendar log, and monthly PDF reports.'
  },
  {
    selector: '.nav-btn-notes',
    title: 'Bulk Notes & Receipt Scan',
    body: 'Paste multiple expense lines at once or upload a receipt image — OCR parses dates, amounts, and categories automatically.'
  },
  {
    selector: '.nav-btn-yearly',
    title: 'Yearly Overview',
    body: 'Compare your income, expenses, and savings trends across full years at a single glance.'
  },
  {
    selector: '.nav-btn-profile',
    title: 'Profile, WhatsApp & Backup',
    body: 'Link your WhatsApp number to log expenses by chat, download full backups, or replay this tour anytime.'
  },
  {
    selector: '.analytics-carousel',
    title: 'Analytics Carousel',
    body: 'Swipe through Spending by Category, Last 7 Days Trend, Yearly Income vs Expense, and Busiest Spending Days charts.'
  },
  {
    selector: '#recentExpensesContainer',
    title: 'Recent Expenses (Live Demo)',
    body: 'Right now you are seeing sample records from the DemoData table — once you add entries, your real expenses appear here!'
  }
];

let activeUserId = null;
let activeFirstName = 'there';
let isReplayMode = false;
let currentSteps = [];
let currentStepIdx = 0;

let overlayEl = null;
let ringEl = null;
let tooltipEl = null;
let demoBannerEl = null;
let demoSnapshot = null;
let resizeHandler = null;
let keyHandler = null;

function getFirstName(fullName) {
  const clean = String(fullName || '').trim();
  if (!clean) return 'there';
  return clean.split(/\s+/)[0];
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatINR(num) {
  return Number(Number(num || 0).toFixed(2)).toLocaleString('en-IN');
}

function isElementVisible(el) {
  if (!el) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

/* ===============================
   DEMO DATA SNAPSHOT & HYDRATION
================================ */
function captureRealDashboardSnapshot() {
  if (demoSnapshot) return; // Already captured

  const el = (id) => document.getElementById(id);
  demoSnapshot = {
    balanceText: el('balance')?.innerText ?? '',
    balanceColor: el('balance')?.style.color ?? '',
    incomeText: el('totalIncome')?.innerText ?? '',
    expenseText: el('totalExpense')?.innerText ?? '',
    pctBalance: el('pctBalance')?.innerText ?? '',
    pctIncome: el('pctIncome')?.innerText ?? '',
    pctExpense: el('pctExpense')?.innerText ?? '',
    fillBalanceH: el('fillBalance')?.style.height ?? '',
    fillIncomeH: el('fillIncome')?.style.height ?? '',
    fillExpenseH: el('fillExpense')?.style.height ?? '',
    fillBalanceCls: el('fillBalance')?.className ?? '',
    tbodyHtml: el('expenseTableBody')?.innerHTML ?? ''
  };
}

function restoreRealDashboardSnapshot() {
  if (!demoSnapshot) return;
  const el = (id) => document.getElementById(id);

  if (el('balance')) {
    el('balance').innerText = demoSnapshot.balanceText;
    el('balance').style.color = demoSnapshot.balanceColor;
  }
  if (el('totalIncome')) el('totalIncome').innerText = demoSnapshot.incomeText;
  if (el('totalExpense')) el('totalExpense').innerText = demoSnapshot.expenseText;
  if (el('pctBalance')) el('pctBalance').innerText = demoSnapshot.pctBalance;
  if (el('pctIncome')) el('pctIncome').innerText = demoSnapshot.pctIncome;
  if (el('pctExpense')) el('pctExpense').innerText = demoSnapshot.pctExpense;
  if (el('fillBalance')) {
    el('fillBalance').style.height = demoSnapshot.fillBalanceH;
    el('fillBalance').className = demoSnapshot.fillBalanceCls;
  }
  if (el('fillIncome')) el('fillIncome').style.height = demoSnapshot.fillIncomeH;
  if (el('fillExpense')) el('fillExpense').style.height = demoSnapshot.fillExpenseH;
  if (el('expenseTableBody')) el('expenseTableBody').innerHTML = demoSnapshot.tbodyHtml;

  demoSnapshot = null;
}

function applyDemoDataToDashboard(demo) {
  if (!demo) return;
  captureRealDashboardSnapshot();

  const el = (id) => document.getElementById(id);
  const inc = Number(demo.totalIncome || 0);
  const exp = Number(demo.totalExpense || 0);
  const bal = Number(demo.remainingBalance || 0);
  const base = inc > 0 ? inc : (exp > 0 ? exp : 1);

  if (el('totalIncome')) el('totalIncome').innerText = `₹${formatINR(inc)}`;
  if (el('totalExpense')) el('totalExpense').innerText = `₹${formatINR(exp)}`;
  if (el('balance')) {
    el('balance').innerText = bal < 0 ? `-₹${formatINR(Math.abs(bal))}` : `₹${formatINR(bal)}`;
    el('balance').style.color = bal < 0 ? '#ef4444' : '';
  }

  if (el('pctIncome')) el('pctIncome').innerText = '100%';
  if (el('pctExpense')) el('pctExpense').innerText = `${((exp / base) * 100).toFixed(1)}%`;
  if (el('pctBalance')) el('pctBalance').innerText = bal < 0
    ? `Over by ₹${formatINR(Math.abs(bal))}`
    : `${((bal / base) * 100).toFixed(1)}%`;

  if (el('fillIncome')) el('fillIncome').style.height = '100%';
  if (el('fillExpense')) el('fillExpense').style.height = `${Math.min((exp / base) * 100, 100)}%`;
  if (el('fillBalance')) {
    el('fillBalance').className = bal < 0 ? 'liquid-bg liquid-red' : 'liquid-bg liquid-green';
    el('fillBalance').style.height = bal < 0 ? '25%' : `${Math.min((bal / base) * 100, 100)}%`;
  }

  const tbody = el('expenseTableBody');
  if (tbody && Array.isArray(demo.expenses)) {
    const sourceBadge = {
      patch: '⚡ Patch',
      bulk: '📄 Bulk',
      monthly: '📅 Monthly',
      whatsapp: '💬 WhatsApp',
      dashboard: '🖥️ Dashboard'
    };
    tbody.innerHTML = demo.expenses.slice(0, 6).map(row => {
      const dateStr = new Date(row.date).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      });
      const badge = sourceBadge[row.source] ? ` <span class="dr-demo-src-pill">${sourceBadge[row.source]}</span>` : '';
      return `
        <tr class="dr-demo-row">
          <td>${dateStr}</td>
          <td style="color:#fb7185; font-weight:700;">₹${formatINR(row.amount)}</td>
          <td>${escapeHtml(row.category)}${badge}</td>
          <td>${escapeHtml(row.description || '-')}</td>
        </tr>
      `;
    }).join('');
  }
}

function showDemoBanner() {
  if (demoBannerEl) return;
  demoBannerEl = document.createElement('div');
  demoBannerEl.className = 'dr-demo-banner';
  demoBannerEl.innerHTML = `
    <span class="dr-demo-dot"></span>
    <span class="dr-demo-banner-text"><strong>Demo Mode</strong> · Sample data (nothing saved)</span>
    <button type="button" class="dr-demo-shuffle-btn" id="drDemoShuffleBtn" title="Load fresh random demo data">Shuffle</button>
  `;
  document.body.appendChild(demoBannerEl);

  demoBannerEl.querySelector('#drDemoShuffleBtn')?.addEventListener('click', async () => {
    const btn = demoBannerEl?.querySelector('#drDemoShuffleBtn');
    try {
      if (btn) { btn.disabled = true; btn.innerText = '...'; }
      const res = await apiRequest('/demo/regenerate', 'POST', null, { skipLoader: true });
      if (res?.data) {
        applyDemoDataToDashboard(res.data);
        showToast('Refreshed with new random demo data!', 'info');
      }
    } catch (err) {
      showToast('Could not refresh demo data', 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.innerText = 'Shuffle'; }
    }
  });
}

function removeDemoBanner() {
  if (demoBannerEl) {
    demoBannerEl.remove();
    demoBannerEl = null;
  }
}

function cleanupTourDOM({ restoreDemo = true } = {}) {
  if (resizeHandler) {
    window.removeEventListener('resize', resizeHandler);
    window.removeEventListener('scroll', resizeHandler, true);
    resizeHandler = null;
  }
  if (keyHandler) {
    document.removeEventListener('keydown', keyHandler);
    keyHandler = null;
  }
  if (overlayEl) { overlayEl.remove(); overlayEl = null; }
  if (ringEl) { ringEl.remove(); ringEl = null; }
  if (tooltipEl) { tooltipEl.remove(); tooltipEl = null; }
  removeDemoBanner();
  if (restoreDemo) restoreRealDashboardSnapshot();
  document.body.classList.remove('modal-open');
}

function launchCelebrationConfetti() {
  const colors = ['#38bdf8', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#facc15'];
  const originX = window.innerWidth / 2;
  const originY = window.innerHeight / 2;

  for (let i = 0; i < 36; i++) {
    const piece = document.createElement('div');
    piece.className = 'dr-confetti-piece';
    const angle = (Math.PI * 2 * i) / 36 + (Math.random() - 0.5) * 0.3;
    const distance = 90 + Math.random() * 190;
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance + 60;
    const rot = (Math.random() > 0.5 ? 1 : -1) * (360 + Math.random() * 360);

    piece.style.left = `${originX}px`;
    piece.style.top = `${originY}px`;
    piece.style.backgroundColor = colors[i % colors.length];
    piece.style.setProperty('--dx', `${dx.toFixed(0)}px`);
    piece.style.setProperty('--dy', `${dy.toFixed(0)}px`);
    piece.style.setProperty('--rot', `${rot.toFixed(0)}deg`);
    piece.style.animationDelay = `${(Math.random() * 0.12).toFixed(2)}s`;

    document.body.appendChild(piece);
    setTimeout(() => piece.remove(), 1700);
  }
}

async function persistOnboardingStatus(status) {
  if (activeUserId) {
    try {
      localStorage.setItem(`dr_tour_done_${activeUserId}`, '1');
    } catch (_) {}
  }

  // Replays never overwrite the user's real DB onboarding flag
  if (isReplayMode) return;

  try {
    await apiRequest('/auth/onboarding', 'PATCH', { status }, { skipLoader: true });
  } catch (err) {
    console.warn('Could not persist onboarding status:', err);
  }
}

async function finishTour(status, celebrate = false) {
  cleanupTourDOM({ restoreDemo: true });
  await persistOnboardingStatus(status);

  if (celebrate) {
    launchCelebrationConfetti();
    showToast(`You're all set, ${activeFirstName}! Real dashboard restored.`, 'success');
  } else if (status === 'skipped') {
    showToast('Tour skipped — replay anytime from Profile.', 'info');
  }
}

function positionSpotlightAndTooltip(step) {
  const target = document.querySelector(step.selector);
  if (!target || !ringEl || !tooltipEl) return;

  const rect = target.getBoundingClientRect();
  const pad = 8;
  const top = Math.max(4, rect.top - pad);
  const left = Math.max(4, rect.left - pad);
  const width = Math.min(window.innerWidth - 8, rect.width + pad * 2);
  const height = rect.height + pad * 2;

  ringEl.style.top = `${top}px`;
  ringEl.style.left = `${left}px`;
  ringEl.style.width = `${width}px`;
  ringEl.style.height = `${height}px`;

  const ttRect = tooltipEl.getBoundingClientRect();
  const gap = 14;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let ttLeft = rect.left + rect.width / 2 - ttRect.width / 2;
  ttLeft = Math.max(12, Math.min(vw - ttRect.width - 12, ttLeft));

  const spaceBelow = vh - (top + height);
  let ttTop;
  if (spaceBelow >= ttRect.height + gap + 12) {
    ttTop = top + height + gap;
  } else if (top >= ttRect.height + gap + 56) {
    ttTop = top - ttRect.height - gap;
  } else {
    ttTop = Math.max(58, Math.min(vh - ttRect.height - 12, vh / 2 - ttRect.height / 2));
  }

  tooltipEl.style.left = `${ttLeft}px`;
  tooltipEl.style.top = `${ttTop}px`;
}

function renderTourStep(index) {
  if (!currentSteps.length) {
    finishTour('completed', true);
    return;
  }

  currentStepIdx = Math.max(0, Math.min(currentSteps.length - 1, index));
  const step = currentSteps[currentStepIdx];
  const target = document.querySelector(step.selector);

  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  const isFirst = currentStepIdx === 0;
  const isLast = currentStepIdx === currentSteps.length - 1;
  const dotsHtml = currentSteps.map((_, i) => (
    `<span class="dr-tour-dot ${i === currentStepIdx ? 'active' : ''}"></span>`
  )).join('');

  tooltipEl.innerHTML = `
    <div class="dr-tour-top">
      <span class="dr-tour-step-label">Step ${currentStepIdx + 1} of ${currentSteps.length}</span>
      <button type="button" class="dr-tour-skip-btn" id="drTourSkip">Skip Tour</button>
    </div>
    <h4 class="dr-tour-title">${escapeHtml(step.title)}</h4>
    <p class="dr-tour-body">${escapeHtml(step.body)}</p>
    <div class="dr-tour-footer">
      <div class="dr-tour-dots">${dotsHtml}</div>
      <div class="dr-tour-nav">
        ${!isFirst ? `<button type="button" class="dr-tour-btn back" id="drTourBack">Back</button>` : ''}
        <button type="button" class="dr-tour-btn next" id="drTourNext">${isLast ? 'Finish' : 'Next'}</button>
      </div>
    </div>
  `;

  tooltipEl.querySelector('#drTourSkip')?.addEventListener('click', () => finishTour('skipped', false));
  tooltipEl.querySelector('#drTourBack')?.addEventListener('click', () => renderTourStep(currentStepIdx - 1));
  tooltipEl.querySelector('#drTourNext')?.addEventListener('click', () => {
    if (isLast) {
      finishTour('completed', true);
    } else {
      renderTourStep(currentStepIdx + 1);
    }
  });

  positionSpotlightAndTooltip(step);
  setTimeout(() => positionSpotlightAndTooltip(step), 320);
}

async function startSpotlightTour() {
  cleanupTourDOM({ restoreDemo: false });

  // Load real sample data from MongoDB DemoData collection for the tour
  try {
    const demoRes = await apiRequest('/demo', 'GET', null, { skipLoader: true });
    if (demoRes?.data) {
      applyDemoDataToDashboard(demoRes.data);
      showDemoBanner();
    }
  } catch (err) {
    console.warn('DemoData fetch failed, continuing tour without demo preview:', err);
  }

  // Build visible step list for current viewport (desktop vs mobile)
  currentSteps = TOUR_STEPS.filter(s => isElementVisible(document.querySelector(s.selector)));
  if (currentSteps.length === 0) {
    finishTour('completed', false);
    return;
  }

  overlayEl = document.createElement('div');
  overlayEl.className = 'dr-onboard-overlay spotlight-mode';
  document.body.appendChild(overlayEl);

  ringEl = document.createElement('div');
  ringEl.className = 'dr-spotlight-ring';
  document.body.appendChild(ringEl);

  tooltipEl = document.createElement('div');
  tooltipEl.className = 'dr-tour-tooltip';
  document.body.appendChild(tooltipEl);

  resizeHandler = () => {
    if (currentSteps[currentStepIdx]) {
      positionSpotlightAndTooltip(currentSteps[currentStepIdx]);
    }
  };
  window.addEventListener('resize', resizeHandler);
  window.addEventListener('scroll', resizeHandler, true);

  keyHandler = (e) => {
    if (e.key === 'Escape') {
      finishTour('skipped', false);
    } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
      if (currentStepIdx === currentSteps.length - 1) {
        finishTour('completed', true);
      } else {
        renderTourStep(currentStepIdx + 1);
      }
    } else if (e.key === 'ArrowLeft' && currentStepIdx > 0) {
      renderTourStep(currentStepIdx - 1);
    }
  };
  document.addEventListener('keydown', keyHandler);

  renderTourStep(0);
}

function getTimeGreeting() {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good Morning';
  if (hr < 17) return 'Good Afternoon';
  return 'Good Evening';
}

function suppressPageLoader() {
  const loader = document.getElementById('page-loader');
  if (loader) {
    loader.style.opacity = '0';
    loader.style.display = 'none';
  }
}

function showFirstLoginSplash(onDone) {
  cleanupTourDOM({ restoreDemo: true });
  suppressPageLoader();
  document.body.classList.add('modal-open');

  const splash = document.createElement('div');
  splash.className = 'dr-splash-screen';
  splash.innerHTML = `
    <div class="dr-splash-orb one" aria-hidden="true"></div>
    <div class="dr-splash-orb two" aria-hidden="true"></div>
    <button type="button" class="dr-splash-skip" id="drSplashSkipBtn">Skip</button>
    <div class="dr-splash-inner">
      <div class="dr-splash-logo-stage">
        <div class="dr-splash-halo"></div>
        <div class="dr-splash-pulse-ring"></div>
        <img src="assets/logo1.png" alt="Dhan₹ekha" class="dr-splash-logo" />
      </div>
      <div class="dr-splash-greeting-tag">${getTimeGreeting()} · Welcome Aboard</div>
      <h1 class="dr-splash-title">Welcome, <span>${escapeHtml(activeFirstName)}</span>!</h1>
      <p class="dr-splash-sub">
        We're glad you're here. <strong>Dhan₹ekha</strong> helps you track every ₹, stay within your monthly budgets, and see where your money really goes — all in one clean space.
      </p>
      <div class="dr-splash-chips">
        <span class="dr-splash-chip">Track Expenses</span>
        <span class="dr-splash-chip">Category Budgets</span>
        <span class="dr-splash-chip">1-Tap Patches</span>
        <span class="dr-splash-chip">PDF Reports</span>
      </div>
      <button type="button" class="dr-splash-proceed-btn" id="drSplashProceedBtn">
        <span>Proceed</span>
        <span class="dr-splash-proceed-arrow">→</span>
      </button>
      <div class="dr-splash-hint">Press Enter or click Proceed when you're ready</div>
    </div>
  `;

  document.body.appendChild(splash);

  let finished = false;
  const onKey = (e) => {
    if (e.key === 'Enter') proceed();
    if (e.key === 'Escape') skip();
  };

  const exitSplash = (callback) => {
    if (finished) return;
    finished = true;
    document.removeEventListener('keydown', onKey);
    splash.classList.add('exit');
    setTimeout(() => {
      splash.remove();
      if (typeof callback === 'function') callback();
    }, 520);
  };

  const proceed = () => exitSplash(onDone);
  const skip = () => exitSplash(() => finishTour('skipped', false));

  document.addEventListener('keydown', onKey);
  splash.querySelector('#drSplashProceedBtn')?.addEventListener('click', proceed);
  splash.querySelector('#drSplashSkipBtn')?.addEventListener('click', skip);
}

function showWelcomeModal() {
  cleanupTourDOM({ restoreDemo: true });
  document.body.classList.add('modal-open');

  overlayEl = document.createElement('div');
  overlayEl.className = 'dr-onboard-overlay';
  overlayEl.innerHTML = `
    <div class="dr-welcome-card" role="dialog" aria-modal="true" aria-labelledby="drWelcomeHeading">
      <div class="dr-welcome-badge">Interactive Demo Tour</div>
      <h2 id="drWelcomeHeading" class="dr-welcome-title">
        Welcome, <span>${escapeHtml(activeFirstName)}</span>!
      </h2>
      <p class="dr-welcome-sub">
        Take a complete walkthrough of every nav &amp; feature using temporary sample data from our Demo table. Nothing is saved to your account.
      </p>

      <div class="dr-welcome-features">
        <div class="dr-feature-row">
          <span class="dr-feature-dot blue"></span>
          <div class="dr-feature-text">
            <strong>Track effortlessly</strong>
            <span>Log expenses, paste bulk notes, scan bills, or add via WhatsApp.</span>
          </div>
        </div>
        <div class="dr-feature-row">
          <span class="dr-feature-dot green"></span>
          <div class="dr-feature-text">
            <strong>Smart category budgets</strong>
            <span>Set default monthly limits once and watch live color-coded graphs.</span>
          </div>
        </div>
        <div class="dr-feature-row">
          <span class="dr-feature-dot amber"></span>
          <div class="dr-feature-text">
            <strong>Every nav covered</strong>
            <span>See live demo figures, Patches, Statements, Reminders, Monthly, Yearly &amp; Profile.</span>
          </div>
        </div>
      </div>

      <div class="dr-welcome-actions">
        <button type="button" class="dr-btn-ghost" id="drWelcomeSkipBtn">Skip for now</button>
        <button type="button" class="dr-btn-primary" id="drWelcomeStartBtn">Start Demo Tour</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlayEl);

  overlayEl.querySelector('#drWelcomeSkipBtn')?.addEventListener('click', () => finishTour('skipped', false));
  overlayEl.querySelector('#drWelcomeStartBtn')?.addEventListener('click', () => startSpotlightTour());
}

async function initOnboarding() {
  const token = localStorage.getItem('token');
  if (!token) return;

  const params = new URLSearchParams(window.location.search);
  const forcedReplay = params.get('tour') === '1';

  // Instant pre-loader splash right after first login (before "Syncing your financial overview...")
  let pendingSplashName = null;
  try {
    const rawFlag = sessionStorage.getItem('dr_show_first_login_splash');
    if (rawFlag) {
      sessionStorage.removeItem('dr_show_first_login_splash');
      const parsed = JSON.parse(rawFlag);
      pendingSplashName = parsed?.name || localStorage.getItem('userName') || '';
    }
  } catch (_) {}

  let splashAlreadyShown = false;
  if (pendingSplashName !== null || forcedReplay) {
    splashAlreadyShown = true;
    activeFirstName = getFirstName(pendingSplashName !== null ? pendingSplashName : localStorage.getItem('userName'));
    isReplayMode = forcedReplay;
    if (forcedReplay) {
      params.delete('tour');
      const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', cleanUrl);
    }
    showFirstLoginSplash(showWelcomeModal);
  }

  try {
    const res = await apiRequest('/auth/me', 'GET', null, { skipLoader: true });
    const user = res?.data;
    if (!user) return;

    activeUserId = user._id || null;
    activeFirstName = getFirstName(user.name);

    // If splash is already playing, keep name synced if welcome card hasn't opened yet
    const splashNameSpan = document.querySelector('.dr-splash-title span');
    if (splashNameSpan) splashNameSpan.textContent = activeFirstName;

    if (splashAlreadyShown) {
      return;
    }

    // Strict check: only brand-new users explicitly stored with completed === false
    const localDone = activeUserId ? localStorage.getItem(`dr_tour_done_${activeUserId}`) === '1' : false;
    if (!localDone && user.onboarding && user.onboarding.completed === false) {
      isReplayMode = false;
      showFirstLoginSplash(showWelcomeModal);
    }
  } catch (err) {
    console.warn('Onboarding check skipped:', err);
  }
}

window.startDhanRekhaTour = function () {
  isReplayMode = true;
  showFirstLoginSplash(showWelcomeModal);
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initOnboarding);
} else {
  initOnboarding();
}
