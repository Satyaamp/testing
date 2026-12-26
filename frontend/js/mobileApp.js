/* =============================================================
   DHANREKHA NATIVE MOBILE APP SHELL (BOTTOM TAB BAR + FAB SHEET)
   Activates visually strictly on phone screens (<= 768px).
============================================================= */
(function initMobileAppShell() {
  const path = window.location.pathname.toLowerCase();

  function activeKey() {
    if (path.includes('monthly')) return 'monthly';
    if (path.includes('yearly')) return 'yearly';
    if (path.includes('profile')) return 'profile';
    if (path.includes('history')) return 'history';
    if (path.includes('patches')) return 'patches';
    return 'home';
  }

  function closeSheet() {
    const backdrop = document.getElementById('drMobSheetBackdrop');
    const fab = document.getElementById('drMobFabBtn');
    if (backdrop) backdrop.classList.remove('open');
    if (fab) fab.classList.remove('open');
  }

  function toggleSheet() {
    const backdrop = document.getElementById('drMobSheetBackdrop');
    const fab = document.getElementById('drMobFabBtn');
    if (!backdrop) return;
    const isOpen = backdrop.classList.toggle('open');
    if (fab) fab.classList.toggle('open', isOpen);
  }

  function runAction(action) {
    closeSheet();

    if (action === 'expense') {
      if (typeof window.openExpense === 'function') return window.openExpense();
      if (typeof window.openAddExpenseModal === 'function') return window.openAddExpenseModal();
      window.location.href = '/dashboard?action=add-expense';
    } else if (action === 'income') {
      if (typeof window.openIncome === 'function') return window.openIncome();
      if (typeof window.openAddIncomeModal === 'function') return window.openAddIncomeModal();
      window.location.href = '/dashboard?action=add-income';
    } else if (action === 'history') {
      window.location.href = '/history';
    } else if (action === 'bulk') {
      if (typeof window.openScanModal === 'function') return window.openScanModal();
      window.location.href = '/dashboard?action=bulk';
    } else if (action === 'categories') {
      if (typeof window.openCategoryManager === 'function') return window.openCategoryManager();
      if (typeof window.openBulkBudgetModal === 'function') return window.openBulkBudgetModal();
      window.location.href = '/dashboard?action=categories';
    } else if (action === 'patches') {
      window.location.href = '/patches';
    }
  }

  function mount() {
    if (document.getElementById('drMobTabbar')) return;

    const current = activeKey();

    // 1. Floating Glass Bottom Tab Bar
    const tabbar = document.createElement('nav');
    tabbar.id = 'drMobTabbar';
    tabbar.className = 'dr-mob-tabbar';
    tabbar.setAttribute('aria-label', 'Mobile Navigation');
    tabbar.innerHTML = `
      <a href="/dashboard" class="dr-mob-tab ${current === 'home' ? 'active' : ''}" aria-label="Dashboard">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
          <polyline points="9 22 9 12 15 12 15 22"></polyline>
        </svg>
        <span>Home</span>
      </a>
      <a href="/monthly" class="dr-mob-tab ${current === 'monthly' ? 'active' : ''}" aria-label="Monthly">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
          <line x1="16" y1="2" x2="16" y2="6"></line>
          <line x1="8" y1="2" x2="8" y2="6"></line>
          <line x1="3" y1="10" x2="21" y2="10"></line>
        </svg>
        <span>Monthly</span>
      </a>
      <div class="dr-mob-fab-wrap">
        <button type="button" id="drMobFabBtn" class="dr-mob-fab" aria-label="Quick Actions">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round">
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
        </button>
      </div>
      <a href="/yearly" class="dr-mob-tab ${current === 'yearly' ? 'active' : ''}" aria-label="Yearly">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="18" y1="20" x2="18" y2="10"></line>
          <line x1="12" y1="20" x2="12" y2="4"></line>
          <line x1="6" y1="20" x2="6" y2="14"></line>
        </svg>
        <span>Yearly</span>
      </a>
      <a href="/profile" class="dr-mob-tab ${current === 'profile' ? 'active' : ''}" id="drMobProfileTab" aria-label="Profile">
        <span class="dr-mob-profile-slot" id="drMobProfileSlot">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
            <circle cx="12" cy="7" r="4"></circle>
          </svg>
        </span>
        <span>Profile</span>
      </a>
    `;

    // 2. Quick Actions Bottom Sheet
    const sheetBackdrop = document.createElement('div');
    sheetBackdrop.id = 'drMobSheetBackdrop';
    sheetBackdrop.className = 'dr-mob-sheet-backdrop';
    sheetBackdrop.innerHTML = `
      <div class="dr-mob-sheet" role="dialog" aria-modal="true" aria-label="Quick Actions">
        <div class="dr-mob-sheet-handle"></div>
        <div class="dr-mob-sheet-title">Quick Actions</div>
        <div class="dr-mob-sheet-grid">
          <button type="button" class="dr-mob-action" data-action="expense">
            <span class="dr-mob-action-icon green">−</span>
            <span>Add Expense</span>
          </button>
          <button type="button" class="dr-mob-action" data-action="income">
            <span class="dr-mob-action-icon blue">+</span>
            <span>Add Income</span>
          </button>
          <button type="button" class="dr-mob-action" data-action="history">
            <span class="dr-mob-action-icon pink">🕒</span>
            <span>History</span>
          </button>
          <button type="button" class="dr-mob-action" data-action="bulk">
            <span class="dr-mob-action-icon amber">📄</span>
            <span>Bulk / Scan</span>
          </button>
          <button type="button" class="dr-mob-action" data-action="categories">
            <span class="dr-mob-action-icon purple">◈</span>
            <span>Budgets</span>
          </button>
          <button type="button" class="dr-mob-action" data-action="patches">
            <span class="dr-mob-action-icon slate">⚡</span>
            <span>Patches</span>
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(tabbar);
    document.body.appendChild(sheetBackdrop);

    tabbar.querySelector('#drMobFabBtn')?.addEventListener('click', toggleSheet);
    sheetBackdrop.addEventListener('click', (e) => {
      if (e.target === sheetBackdrop) closeSheet();
    });
    sheetBackdrop.querySelectorAll('.dr-mob-action').forEach(btn => {
      btn.addEventListener('click', () => runAction(btn.dataset.action));
    });

    // Ensure Android Chrome / iOS Safari display "dd-mm-yyyy" inside empty filter date inputs
    const syncDatePlaceholders = () => {
      document.querySelectorAll('.filters input[type="date"]').forEach(input => {
        input.classList.toggle('dr-date-empty', !input.value);
      });
    };
    syncDatePlaceholders();
    document.querySelectorAll('.filters input[type="date"]').forEach(input => {
      input.addEventListener('change', syncDatePlaceholders);
      input.addEventListener('input', syncDatePlaceholders);
      input.addEventListener('focus', () => input.classList.remove('dr-date-empty'));
      input.addEventListener('blur', syncDatePlaceholders);
    });
    document.querySelectorAll('.btn-reset').forEach(btn => {
      btn.addEventListener('click', () => setTimeout(syncDatePlaceholders, 30));
    });

    // Sync real user profile photo into mobile bottom-dock Profile tab (falls back to SVG)
    const PROFILE_SVG = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
        <circle cx="12" cy="7" r="4"></circle>
      </svg>`;
    const syncProfileTabAvatar = () => {
      const slot = document.getElementById('drMobProfileSlot');
      if (!slot) return;
      let avatarUrl = '';
      try { avatarUrl = (localStorage.getItem('userAvatar') || '').trim(); } catch (_) {}
      if (!avatarUrl || avatarUrl === 'null' || avatarUrl === 'undefined') {
        slot.innerHTML = PROFILE_SVG;
        return;
      }
      if (avatarUrl.startsWith('/')) {
        const base = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
          ? 'http://localhost:5000'
          : 'https://dhanrekhabackend.onrender.com';
        avatarUrl = base + avatarUrl;
      }
      const img = document.createElement('img');
      img.className = 'dr-mob-avatar';
      img.src = avatarUrl;
      img.alt = 'Profile';
      img.onerror = () => { slot.innerHTML = PROFILE_SVG; };
      slot.innerHTML = '';
      slot.appendChild(img);
    };
    syncProfileTabAvatar();
    window.addEventListener('avatarUpdated', syncProfileTabAvatar);
    window.addEventListener('storage', (e) => {
      if (e.key === 'userAvatar') syncProfileTabAvatar();
    });

    // Support deep-link actions from other pages on mobile
    if (path.includes('dashboard')) {
      const action = new URLSearchParams(window.location.search).get('action');
      if (action === 'add-income' || action === 'bulk' || action === 'categories' || action === 'voice') {
        setTimeout(() => {
          if (action === 'add-income' && typeof window.openIncome === 'function') window.openIncome();
          if (action === 'bulk' && typeof window.openScanModal === 'function') window.openScanModal();
          if (action === 'categories' && typeof window.openCategoryManager === 'function') window.openCategoryManager();
          if (action === 'voice' && typeof window.openVoiceExpenseAssistant === 'function') window.openVoiceExpenseAssistant();
          window.history.replaceState({}, document.title, window.location.pathname);
        }, 450);
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();
