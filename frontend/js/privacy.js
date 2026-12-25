/* Global Privacy Blur / "Hide Amounts" Eye Toggle (persisted via localStorage) */
(function initPrivacyToggle() {
  const STORAGE_KEY = 'dr_privacy_blur';
  let pillTimer = null;
  let animTimer = null;
  let splashTimer = null;

  const EYE_OPEN_SVG = `
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
      <circle cx="12" cy="12" r="3"></circle>
    </svg>`;

  const EYE_OFF_SVG = `
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path>
      <line x1="1" y1="1" x2="23" y2="23"></line>
    </svg>`;

  function isHidden() {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function showStatusPill(hidden) {
    let pill = document.getElementById('drPrivacyPill');
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'drPrivacyPill';
      pill.className = 'dr-privacy-pill';
      pill.setAttribute('role', 'status');
      pill.setAttribute('aria-live', 'polite');
      document.body.appendChild(pill);
    }

    pill.classList.remove('show', 'hidden-mode', 'visible-mode');
    pill.innerHTML = hidden
      ? `<span>🔒</span><span>Amounts Hidden</span>`
      : `<span>👁</span><span>Amounts Visible</span>`;
    pill.classList.add(hidden ? 'hidden-mode' : 'visible-mode');

    // Trigger slide-in transition
    void pill.offsetWidth;
    pill.classList.add('show');

    if (pillTimer) clearTimeout(pillTimer);
    pillTimer = setTimeout(() => {
      pill.classList.remove('show');
    }, 1250);
  }

  function playScreenSplash(hidden) {
    let splash = document.getElementById('drPrivacySplash');
    if (!splash) {
      splash = document.createElement('div');
      splash.id = 'drPrivacySplash';
      splash.className = 'dr-privacy-splash';
      splash.setAttribute('aria-hidden', 'true');
      document.body.appendChild(splash);
    }

    const label = hidden ? 'Switching on privacy mode' : 'Switching off privacy mode';
    splash.innerHTML = `
      <span class="dr-impulse-ring r1"></span>
      <span class="dr-impulse-ring r2"></span>
      <span class="dr-impulse-ring r3"></span>
      <span class="dr-impulse-ring r4"></span>
      <p class="dr-impulse-text">${label}</p>
    `;

    splash.classList.remove('splash-hide', 'splash-show');
    void splash.offsetWidth;
    splash.classList.add(hidden ? 'splash-hide' : 'splash-show');

    if (splashTimer) clearTimeout(splashTimer);
    splashTimer = setTimeout(() => {
      splash.classList.remove('splash-hide', 'splash-show');
    }, hidden ? 1100 : 1020);
  }

  function playPrivacySound(hidden) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume();

      const now = ctx.currentTime;
      const notes = hidden ? [660, 494] : [523.25, 783.99]; // soft descending lock / ascending reveal

      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.09);

        gain.gain.setValueAtTime(0.0001, now + i * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.075, now + i * 0.09 + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.09 + 0.34);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.09);
        osc.stop(now + i * 0.09 + 0.38);
      });

      setTimeout(() => { try { ctx.close(); } catch (_) {} }, 900);
    } catch (_) {
      // Silently ignore if browser blocks audio
    }

    try {
      if (navigator.vibrate) navigator.vibrate(hidden ? [12, 30, 12] : 16);
    } catch (_) {}
  }

  function playToggleEffects(hidden) {
    // 0. Subtle glass chime + light haptic tap
    playPrivacySound(hidden);

    // 1. Full-screen concentric impulse ripple splash
    playScreenSplash(hidden);

    // 1. Trigger kinetic blur/unblur pulse on monetary elements
    document.body.classList.remove('dr-privacy-animating');
    void document.body.offsetWidth;
    document.body.classList.add('dr-privacy-animating');
    if (animTimer) clearTimeout(animTimer);
    animTimer = setTimeout(() => {
      document.body.classList.remove('dr-privacy-animating');
    }, 520);

    // 2. Blink + ripple ring on the eye button
    const btn = document.getElementById('drPrivacyToggleBtn');
    if (btn) {
      btn.classList.remove('dr-eye-blink', 'dr-ripple-hide', 'dr-ripple-show');
      void btn.offsetWidth;
      btn.classList.add('dr-eye-blink', hidden ? 'dr-ripple-hide' : 'dr-ripple-show');
    }
  }

  function applyState(hidden, { animate = false } = {}) {
    document.body.classList.toggle('dr-privacy-on', hidden);
    const btn = document.getElementById('drPrivacyToggleBtn');
    if (btn) {
      btn.classList.toggle('active', hidden);
      btn.innerHTML = hidden ? EYE_OFF_SVG : EYE_OPEN_SVG;
      btn.title = hidden ? 'Show amounts (Shift+H)' : 'Hide amounts (Shift+H)';
      btn.setAttribute('aria-label', hidden ? 'Show amounts' : 'Hide amounts');
      btn.setAttribute('aria-pressed', hidden ? 'true' : 'false');
    }
    if (animate) {
      playToggleEffects(hidden);
    }
  }

  function togglePrivacy() {
    const next = !document.body.classList.contains('dr-privacy-on');
    try {
      localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
    } catch (_) {}
    applyState(next, { animate: true });
  }

  function mountButton() {
    // Always apply persisted state immediately (without toggle animation) so amounts never flash
    const hidden = isHidden();
    document.body.classList.toggle('dr-privacy-on', hidden);

    if (document.getElementById('drPrivacyToggleBtn')) {
      applyState(hidden, { animate: false });
      return;
    }

    const navActions = document.querySelector('.navbar .nav-actions');
    if (!navActions) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'drPrivacyToggleBtn';
    btn.className = 'dr-privacy-btn';
    btn.addEventListener('click', togglePrivacy);
    navActions.prepend(btn);
    applyState(hidden, { animate: false });
  }

  // Keyboard shortcut: Shift + H (ignored while typing inside inputs/textareas/selects)
  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) {
      return;
    }
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'H' || e.key === 'h')) {
      togglePrivacy();
    }
  });

  window.togglePrivacyBlur = togglePrivacy;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountButton);
  } else {
    mountButton();
  }
})();
