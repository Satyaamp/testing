import { apiRequest, showToast } from './api.js';

/* =============================================================
   3-SECOND HOLD-TO-SPEAK VOICE EXPENSE ASSISTANT
   - Hold anywhere on empty Dashboard/Monthly area for 3s
   - Shows expanding ring after 450ms, plays soft chime, speaks
     friendly prompt, listens via Web Speech API (en-IN), parses
     Amount + Category + Date + Description locally in 0ms!
============================================================= */

const HOLD_DELAY_SHOW_RING_MS = 450;
const HOLD_TOTAL_MS = 3000;
const MOVE_CANCEL_PX = 14;

const KEYWORD_MAP = {
  'Transport': ['transport', 'travel', 'uber', 'ola', 'rapido', 'taxi', 'cab', 'bus', 'train', 'flight', 'metro', 'auto', 'rickshaw', 'fuel', 'petrol', 'diesel', 'cng', 'parking', 'toll', 'fare', 'bike', 'car', 'scooter', 'fastag'],
  'Food': ['food', 'lunch', 'dinner', 'breakfast', 'snack', 'snacks', 'cafe', 'restaurant', 'hotel', 'zomato', 'swiggy', 'tea', 'chai', 'coffee', 'bakery', 'meal', 'burger', 'pizza', 'dosa', 'samosa', 'maggi', 'sweets', 'dhaba', 'biryani'],
  'Groceries': ['grocery', 'groceries', 'supermarket', 'mart', 'dmart', 'blinkit', 'zepto', 'instamart', 'bigbasket', 'milk', 'vegetables', 'vegetable', 'fruits', 'fruit', 'kirana', 'ration', 'sabzi', 'atta', 'rice', 'dal', 'oil', 'masala'],
  'Rent': ['rent', 'house rent', 'room rent', 'flat rent', 'hostel', 'pg', 'maintenance', 'landlord'],
  'Electric Bill': ['electricity', 'electric', 'power bill', 'current bill', 'bijli', 'bescom', 'msedcl', 'uppcl', 'tneb', 'cesc'],
  'Water Bill': ['water bill', 'jal board', 'water tanker', 'pani bill'],
  'Cylinder': ['cylinder', 'lpg', 'gas cylinder', 'indane', 'bharat gas', 'hp gas', 'gas bill', 'cooking gas'],
  'Internet Bill': ['internet', 'wifi', 'broadband', 'fibernet', 'jio fiber', 'airtel broadband'],
  'Bills': ['bill', 'bills', 'recharge', 'mobile recharge', 'dth', 'postpaid', 'prepaid', 'airtel', 'jio', 'vodafone'],
  'Shopping': ['shopping', 'amazon', 'flipkart', 'myntra', 'meesho', 'ajio', 'clothes', 'shoes', 'dress', 'shirt', 'pants', 'tshirt', 'mall', 'fashion'],
  'Health': ['health', 'doctor', 'medicine', 'medicines', 'pharmacy', 'hospital', 'clinic', 'medical', 'lab', 'apollo', '1mg', 'dentist'],
  'Personal Care': ['salon', 'haircut', 'spa', 'cosmetics', 'shampoo', 'skincare', 'parlour', 'grooming', 'gym', 'fitness'],
  'Entertainment': ['movie', 'cinema', 'theatre', 'netflix', 'prime', 'hotstar', 'spotify', 'youtube', 'subscription', 'game', 'concert', 'party'],
  'Education': ['education', 'school', 'college', 'course', 'tuition', 'class', 'books', 'book', 'exam', 'fees', 'fee', 'udemy'],
  'Stationery': ['stationery', 'pen', 'notebook', 'pencil', 'printout', 'photocopy', 'xerox', 'diary'],
  'Investment': ['investment', 'invest', 'stocks', 'mutual fund', 'sip', 'gold', 'zerodha', 'groww'],
  'EMI': ['emi', 'loan', 'installment', 'credit card']
};

let holdShowTimer = null;
let holdTriggerTimer = null;
let holdRingEl = null;
let startX = 0;
let startY = 0;
let isHolding = false;

let overlayEl = null;
let activeRecognition = null;
let userCategoriesCache = null;
let activeVoiceLang = 'en-IN';
let silenceTimer = null;
let isManuallyStopping = false;

function clearSilenceTimer() {
  if (silenceTimer) {
    clearTimeout(silenceTimer);
    silenceTimer = null;
  }
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toIsoDate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* Soft synthesized wake chime (zero mp3 needed) */
function playChime(type = 'wake') {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = type === 'wake' ? [523.25, 659.25, 783.99] : type === 'ready' ? [659.25, 880] : [587.33, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.08 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.36);
    });
    setTimeout(() => ctx.close().catch(() => {}), 900);
  } catch (_) {}
}

function speakPrompt(text, onDone) {
  if (!('speechSynthesis' in window)) {
    if (onDone) setTimeout(onDone, 300);
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-IN';
    utter.rate = 1.02;
    utter.pitch = 1.02;
    let called = false;
    const finish = () => {
      if (called) return;
      called = true;
      if (onDone) onDone();
    };
    utter.onend = finish;
    utter.onerror = finish;
    window.speechSynthesis.speak(utter);
    // Safety timeout in case a browser never fires onend
    setTimeout(finish, 4200);
  } catch (_) {
    if (onDone) onDone();
  }
}

async function getUserCategoryNames() {
  if (userCategoriesCache) return userCategoriesCache;
  try {
    const res = await apiRequest('/categories', 'GET', null, { skipLoader: true });
    if (Array.isArray(res?.data)) {
      userCategoriesCache = res.data.map(c => (typeof c === 'string' ? c : c.name)).filter(Boolean);
      return userCategoriesCache;
    }
  } catch (_) {}
  userCategoriesCache = Object.keys(KEYWORD_MAP).concat(['Other']);
  return userCategoriesCache;
}

/* Smart Local Natural-Language Parser */
function parseSpokenExpense(rawText, availableCategories = []) {
  let working = ` ${String(rawText || '').trim()} `;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  let dateObj = new Date(today);
  let dateLabel = 'Today';

  // 1. Extract Date phrases first (so numbers in dates aren't mistaken for amounts)
  if (/\bday before yesterday\b|\bparso\b/i.test(working)) {
    dateObj.setDate(dateObj.getDate() - 2);
    dateLabel = '2 days ago';
    working = working.replace(/\bday before yesterday\b|\bparso\b/gi, ' ');
  } else if (/\byesterday\b|\bkal\b/i.test(working)) {
    dateObj.setDate(dateObj.getDate() - 1);
    dateLabel = 'Yesterday';
    working = working.replace(/\byesterday\b|\bkal\b/gi, ' ');
  } else if (/\btoday\b|\baaj\b/i.test(working)) {
    dateLabel = 'Today';
    working = working.replace(/\btoday\b|\baaj\b/gi, ' ');
  } else {
    const dmMatch = working.match(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/);
    if (dmMatch) {
      const dd = parseInt(dmMatch[1], 10);
      const mm = parseInt(dmMatch[2], 10) - 1;
      const yy = dmMatch[3] ? (dmMatch[3].length === 2 ? 2000 + parseInt(dmMatch[3], 10) : parseInt(dmMatch[3], 10)) : today.getFullYear();
      const cand = new Date(yy, mm, dd);
      if (!isNaN(cand.getTime()) && cand <= today) {
        dateObj = cand;
        dateLabel = cand.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      }
      working = working.replace(dmMatch[0], ' ');
    }
  }

  // 2. Extract Amount
  let amount = 0;
  const amtMatch = working.match(/(?:₹|rs\.?|inr|rupees?)\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)/i) ||
    working.match(/(\d+(?:,\d{3})*(?:\.\d{1,2})?)\s*(?:₹|rs\.?|inr|rupees?|bucks)?/i);
  if (amtMatch) {
    amount = Number(amtMatch[1].replace(/,/g, ''));
    working = working.replace(amtMatch[0], ' ');
  }

  // 3. Match Category (user custom categories first, then keyword dictionary)
  const lowerFull = rawText.toLowerCase();
  let matchedCategory = '';

  const customFirst = [...availableCategories].sort((a, b) => b.length - a.length);
  for (const catName of customFirst) {
    if (catName && catName.toLowerCase() !== 'other' && catName.toLowerCase() !== 'carry forward') {
      const esc = catName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${esc}\\b`, 'i').test(lowerFull)) {
        matchedCategory = catName;
        break;
      }
    }
  }

  if (!matchedCategory) {
    for (const [catName, words] of Object.entries(KEYWORD_MAP)) {
      if (words.some(w => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lowerFull))) {
        matchedCategory = catName;
        break;
      }
    }
  }

  if (!matchedCategory) matchedCategory = 'Other';

  // 4. Clean Description
  let desc = working
    .replace(/\b(spent|paid|add|added|log|record|expense|of|on|for|at|to|in|my|the|a|an|rupees|rupee|rs|inr|bucks|₹)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (desc) {
    desc = desc.charAt(0).toUpperCase() + desc.slice(1);
  } else {
    desc = matchedCategory;
  }

  return {
    amount: Number.isFinite(amount) && amount > 0 ? Number(amount.toFixed(2)) : 0,
    category: matchedCategory,
    date: toIsoDate(dateObj),
    dateLabel,
    description: desc,
    raw: rawText.trim()
  };
}

function closeVoiceOverlay() {
  isManuallyStopping = true;
  clearSilenceTimer();
  if (activeRecognition) {
    try { activeRecognition.abort(); } catch (_) {}
    activeRecognition = null;
  }
  if ('speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch (_) {}
  }
  if (overlayEl) {
    overlayEl.remove();
    overlayEl = null;
  }
  document.body.classList.remove('modal-open');
}

function setOrbState(state, statusTag, message) {
  if (!overlayEl) return;
  const stage = overlayEl.querySelector('#drVoiceOrbStage');
  const tagEl = overlayEl.querySelector('#drVoiceStatus');
  const msgEl = overlayEl.querySelector('#drVoiceMsg');
  if (stage) {
    stage.classList.remove('speaking', 'listening');
    if (state === 'speaking' || state === 'listening') stage.classList.add(state);
  }
  if (tagEl) tagEl.textContent = statusTag;
  if (msgEl) msgEl.textContent = message;
}

async function showParsedResult(rawText) {
  if (!overlayEl) return;
  const categories = await getUserCategoryNames();
  const parsed = parseSpokenExpense(rawText, categories);

  const transcriptEl = overlayEl.querySelector('#drVoiceTranscript');
  const previewEl = overlayEl.querySelector('#drVoicePreview');
  const actionsEl = overlayEl.querySelector('#drVoiceActions');

  if (transcriptEl) transcriptEl.textContent = `"${parsed.raw}"`;

  if (!parsed.amount || parsed.amount <= 0) {
    setOrbState('idle', 'Try Again', 'I couldn’t catch the amount.');
    if (previewEl) previewEl.innerHTML = '';
    if (actionsEl) {
      actionsEl.innerHTML = `
        <button type="button" class="dr-voice-btn primary" id="drVoiceRetryBtn">Speak Again</button>
        <button type="button" class="dr-voice-btn secondary" id="drVoiceCancelBtn">Close</button>
      `;
      actionsEl.querySelector('#drVoiceRetryBtn')?.addEventListener('click', beginListening);
      actionsEl.querySelector('#drVoiceCancelBtn')?.addEventListener('click', closeVoiceOverlay);
    }
    speakPrompt('Sorry, I missed the amount. Please try again.');
    return;
  }

  setOrbState('idle', 'Ready to Save', `₹${parsed.amount.toLocaleString('en-IN')} · ${parsed.category}`);
  if (previewEl) {
    previewEl.innerHTML = `
      <span class="dr-voice-chip amount">₹${parsed.amount.toLocaleString('en-IN')}</span>
      <span class="dr-voice-chip cat">${escapeHtml(parsed.category)}</span>
      <span class="dr-voice-chip">${escapeHtml(parsed.dateLabel)}</span>
      <span class="dr-voice-chip">${escapeHtml(parsed.description)}</span>
    `;
  }

  if (actionsEl) {
    actionsEl.innerHTML = `
      <button type="button" class="dr-voice-btn primary" id="drVoiceSaveBtn">Save Expense</button>
      <button type="button" class="dr-voice-btn secondary" id="drVoiceEditBtn">Edit</button>
      <button type="button" class="dr-voice-btn secondary" id="drVoiceRetryBtn">Retry</button>
    `;

    actionsEl.querySelector('#drVoiceSaveBtn')?.addEventListener('click', async () => {
      const btn = actionsEl.querySelector('#drVoiceSaveBtn');
      try {
        if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
        await apiRequest('/expenses', 'POST', {
          amount: parsed.amount,
          category: parsed.category,
          date: parsed.date,
          description: parsed.description,
          source: 'voice'
        });
        playChime('done');
        showToast(`Saved ₹${parsed.amount} (${parsed.category}) via Voice!`, 'success');
        closeVoiceOverlay();
        // Refresh current page data cleanly
        if (typeof window.location?.reload === 'function') {
          window.location.reload();
        }
      } catch (err) {
        showToast(err.message || 'Could not save expense', 'error');
        if (btn) { btn.disabled = false; btn.textContent = 'Save Expense'; }
      }
    });

    actionsEl.querySelector('#drVoiceEditBtn')?.addEventListener('click', () => {
      closeVoiceOverlay();
      window._activeExpenseSource = 'voice';
      if (typeof window.openExpense === 'function') {
        window.openExpense();
      } else if (typeof window.openAddExpenseModal === 'function') {
        window.openAddExpenseModal(parsed.date);
      }
      setTimeout(() => {
        const amtEl = document.getElementById('expenseAmount');
        const catEl = document.getElementById('expenseCategory');
        const dateEl = document.getElementById('expenseDate');
        const descEl = document.getElementById('expenseDesc');
        if (amtEl) amtEl.value = parsed.amount;
        if (catEl) catEl.value = parsed.category;
        if (dateEl && !dateEl.disabled) dateEl.value = parsed.date;
        if (descEl) descEl.value = parsed.description;
      }, 120);
    });

    actionsEl.querySelector('#drVoiceRetryBtn')?.addEventListener('click', beginListening);
  }

  speakPrompt(`Got it. ${parsed.amount} rupees for ${parsed.category}.`);
}

function beginListening() {
  if (!overlayEl) return;
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const transcriptEl = overlayEl.querySelector('#drVoiceTranscript');
  const previewEl = overlayEl.querySelector('#drVoicePreview');
  const actionsEl = overlayEl.querySelector('#drVoiceActions');

  clearSilenceTimer();
  if (previewEl) previewEl.innerHTML = '';

  if ('speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch (_) {}
  }

  if (!SpeechRec) {
    setOrbState('idle', 'Type Expense', 'Voice mic is not supported in this browser.');
    if (transcriptEl) transcriptEl.textContent = 'Type like: "spent 180 on auto yesterday"';
    if (actionsEl) actionsEl.innerHTML = '';
    overlayEl.querySelector('#drVoiceFallbackInput')?.focus();
    return;
  }

  if (activeRecognition) {
    isManuallyStopping = true;
    try { activeRecognition.abort(); } catch (_) {}
    activeRecognition = null;
  }

  // Wait briefly so speaker/TTS audio device releases cleanly before opening microphone
  setOrbState('listening', 'Listening...', 'Go ahead — say your expense');
  if (transcriptEl) transcriptEl.textContent = 'Waiting for your voice...';
  if (actionsEl) {
    actionsEl.innerHTML = `<button type="button" class="dr-voice-btn secondary" id="drVoiceStopBtn">Done Speaking</button>`;
    actionsEl.querySelector('#drVoiceStopBtn')?.addEventListener('click', () => {
      clearSilenceTimer();
      try { activeRecognition?.stop(); } catch (_) {}
    });
  }

  setTimeout(() => {
    if (!overlayEl) return;

    isManuallyStopping = false;
    const rec = new SpeechRec();
    rec.lang = activeVoiceLang || 'en-IN';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    activeRecognition = rec;

    let finalTranscript = '';
    let latestTranscript = '';
    let handledError = false;

    const showRetryUI = (tag, msg, hint) => {
      setOrbState('idle', tag, msg);
      if (transcriptEl) transcriptEl.textContent = hint || 'Or type your expense in the box below.';
      if (actionsEl) {
        actionsEl.innerHTML = `
          <button type="button" class="dr-voice-btn primary" id="drVoiceRetryBtn">Retry</button>
          <button type="button" class="dr-voice-btn secondary" id="drVoiceCloseBtn">Close</button>
        `;
        actionsEl.querySelector('#drVoiceRetryBtn')?.addEventListener('click', beginListening);
        actionsEl.querySelector('#drVoiceCloseBtn')?.addEventListener('click', closeVoiceOverlay);
      }
    };

    rec.onstart = () => {
      if (!overlayEl) return;
      setOrbState('listening', 'Listening...', 'Go ahead — say your expense');
      if (transcriptEl && !latestTranscript) {
        transcriptEl.textContent = activeVoiceLang === 'hi-IN' ? 'बोलिए... (जैसे "180 ऑटो कल")' : 'Speak now... (e.g. "spent 180 on auto yesterday")';
      }
    };

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalTranscript += piece + ' ';
        } else {
          interim += piece;
        }
      }
      latestTranscript = (finalTranscript + interim).trim();
      if (transcriptEl && latestTranscript) {
        transcriptEl.textContent = `"${latestTranscript}"`;
      }

      // Auto-stop after 1.8s of silence once user has spoken something
      clearSilenceTimer();
      if (latestTranscript) {
        silenceTimer = setTimeout(() => {
          try { rec.stop(); } catch (_) {}
        }, 1800);
      }
    };

    rec.onerror = (event) => {
      const code = event?.error || 'unknown';
      console.warn('[VoiceAssistant] SpeechRecognition error:', code, event);
      clearSilenceTimer();
      activeRecognition = null;
      if (!overlayEl || isManuallyStopping || code === 'aborted') return;

      handledError = true;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        showRetryUI('Mic Blocked', 'Microphone permission is blocked.', 'Click the lock/mic icon in your browser address bar to allow.');
      } else if (code === 'audio-capture') {
        showRetryUI('No Mic Found', 'No microphone detected or mic is busy.', 'Connect/unmute a mic, or type your expense below.');
      } else if (code === 'network') {
        showRetryUI('Network Error', 'Could not reach browser speech service.', 'Check internet/VPN, or type your expense below.');
        overlayEl.querySelector('#drVoiceFallbackInput')?.focus();
      } else if (code === 'no-speech') {
        showRetryUI('No Speech Heard', 'Didn’t catch anything. Tap Retry or the orb.', 'Make sure your mic isn’t muted, or type below.');
      } else {
        showRetryUI('Mic Issue', `Voice error: ${code}`, 'Tap Retry or type your expense below.');
      }
    };

    rec.onend = () => {
      clearSilenceTimer();
      activeRecognition = null;
      if (!overlayEl || isManuallyStopping || handledError) return;

      const cleaned = (finalTranscript.trim() || latestTranscript.trim());
      if (cleaned) {
        showParsedResult(cleaned);
      } else {
        showRetryUI('No Speech Detected', 'Tap Retry or the orb to speak.', 'Or type like: "coffee 90" below.');
      }
    };

    try {
      rec.start();
    } catch (err) {
      console.warn('[VoiceAssistant] start() failed:', err);
      activeRecognition = null;
      showRetryUI('Mic Error', 'Could not start microphone.', 'Tap Retry or type your expense below.');
    }
  }, 240);
}

function openVoiceAssistant() {
  if (overlayEl) return;
  document.body.classList.add('modal-open');

  overlayEl = document.createElement('div');
  overlayEl.className = 'dr-voice-overlay';
  overlayEl.innerHTML = `
    <button type="button" class="dr-voice-close" id="drVoiceCloseX" title="Close">&times;</button>
    <div class="dr-voice-card" role="dialog" aria-modal="true" aria-label="Voice Expense Assistant">
      <div class="dr-voice-lang-toggle" role="group" aria-label="Speech language">
        <button type="button" class="dr-voice-lang-btn ${activeVoiceLang === 'en-IN' ? 'active' : ''}" data-lang="en-IN">EN</button>
        <button type="button" class="dr-voice-lang-btn ${activeVoiceLang === 'hi-IN' ? 'active' : ''}" data-lang="hi-IN">HI</button>
      </div>

      <div class="dr-voice-orb-stage speaking" id="drVoiceOrbStage" title="Tap to start or stop listening" style="cursor:pointer;">
        <div class="dr-voice-orb-glow"></div>
        <div class="dr-voice-orb-ring"></div>
        <div class="dr-voice-orb-ring r2"></div>
        <div class="dr-voice-orb-core">
          <span class="dr-wave-bar"></span>
          <span class="dr-wave-bar"></span>
          <span class="dr-wave-bar"></span>
          <span class="dr-wave-bar"></span>
          <span class="dr-wave-bar"></span>
        </div>
      </div>

      <div class="dr-voice-status-tag" id="drVoiceStatus">Voice Assistant</div>
      <h3 class="dr-voice-message" id="drVoiceMsg">Tell me your expense to add!</h3>
      <div class="dr-voice-transcript" id="drVoiceTranscript">e.g. "spent 180 on auto yesterday"</div>
      <div class="dr-voice-preview-box" id="drVoicePreview"></div>

      <form class="dr-voice-fallback-form" id="drVoiceFallbackForm">
        <input type="text" id="drVoiceFallbackInput" class="dr-voice-fallback-input" placeholder='Or type: "coffee 90"' />
        <button type="submit" class="dr-voice-btn secondary" style="height:40px; padding:0 16px;">Parse</button>
      </form>

      <div class="dr-voice-actions" id="drVoiceActions"></div>
      <div class="dr-voice-hint">Tap the orb anytime to speak · Hold empty screen for 3s to open</div>
    </div>
  `;

  document.body.appendChild(overlayEl);

  overlayEl.querySelector('#drVoiceCloseX')?.addEventListener('click', closeVoiceOverlay);
  overlayEl.querySelector('#drVoiceOrbStage')?.addEventListener('click', () => {
    if (activeRecognition) {
      clearSilenceTimer();
      try { activeRecognition.stop(); } catch (_) {}
    } else {
      beginListening();
    }
  });
  overlayEl.querySelectorAll('.dr-voice-lang-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      activeVoiceLang = btn.dataset.lang || 'en-IN';
      overlayEl.querySelectorAll('.dr-voice-lang-btn').forEach(b => b.classList.toggle('active', b === btn));
      if (activeRecognition) {
        beginListening();
      }
    });
  });
  overlayEl.querySelector('#drVoiceFallbackForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = overlayEl.querySelector('#drVoiceFallbackInput')?.value?.trim();
    if (!val) return;
    if (activeRecognition) {
      try { activeRecognition.abort(); } catch (_) {}
      activeRecognition = null;
    }
    showParsedResult(val);
  });

  playChime('wake');
  speakPrompt('Tell me your expense to add, like spent 180 on auto yesterday.', () => {
    if (overlayEl) beginListening();
  });
}

/* ===============================
   3-SECOND LONG-PRESS DETECTOR
================================ */
function shouldIgnoreTarget(target) {
  if (!target) return true;
  if (overlayEl) return true;
  // Don't trigger while any modal is open
  if (document.querySelector('.modal:not(.hidden)')) return true;
  if (document.querySelector('.dr-splash-screen, .dr-onboard-overlay')) return true;
  return Boolean(target.closest('input, textarea, select, button, a, label, [role="button"], canvas, .modal-content, .cat-modal-card'));
}

function clearHoldTimers() {
  isHolding = false;
  if (holdShowTimer) { clearTimeout(holdShowTimer); holdShowTimer = null; }
  if (holdTriggerTimer) { clearTimeout(holdTriggerTimer); holdTriggerTimer = null; }
  if (holdRingEl) { holdRingEl.remove(); holdRingEl = null; }
}

function startHold(x, y, target) {
  if (shouldIgnoreTarget(target)) return;
  clearHoldTimers();

  isHolding = true;
  startX = x;
  startY = y;

  // Show expanding progress ring after 450ms so normal quick taps feel untouched
  holdShowTimer = setTimeout(() => {
    if (!isHolding) return;
    holdRingEl = document.createElement('div');
    holdRingEl.className = 'dr-hold-ring';
    holdRingEl.style.left = `${x}px`;
    holdRingEl.style.top = `${y}px`;
    holdRingEl.style.setProperty('--hold-dur', `${(HOLD_TOTAL_MS - HOLD_DELAY_SHOW_RING_MS) / 1000}s`);
    holdRingEl.innerHTML = `
      <svg viewBox="0 0 68 68">
        <circle class="bg" cx="34" cy="34" r="30"></circle>
        <circle class="fg" cx="34" cy="34" r="30"></circle>
      </svg>
      <span class="dr-hold-icon">🎙</span>
    `;
    document.body.appendChild(holdRingEl);
  }, HOLD_DELAY_SHOW_RING_MS);

  holdTriggerTimer = setTimeout(() => {
    if (!isHolding) return;
    clearHoldTimers();
    if (navigator.vibrate) {
      try { navigator.vibrate(40); } catch (_) {}
    }
    openVoiceAssistant();
  }, HOLD_TOTAL_MS);
}

function moveHold(x, y) {
  if (!isHolding) return;
  if (Math.hypot(x - startX, y - startY) > MOVE_CANCEL_PX) {
    clearHoldTimers();
  }
}

document.addEventListener('pointerdown', (e) => {
  if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
  startHold(e.clientX, e.clientY, e.target);
}, { passive: true });

document.addEventListener('pointermove', (e) => moveHold(e.clientX, e.clientY), { passive: true });
document.addEventListener('pointerup', clearHoldTimers, { passive: true });
document.addEventListener('pointercancel', clearHoldTimers, { passive: true });
document.addEventListener('scroll', clearHoldTimers, { passive: true, capture: true });

window.openVoiceExpenseAssistant = openVoiceAssistant;
