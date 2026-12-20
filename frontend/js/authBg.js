/* Ambient floating expense-category pills for Auth pages (Login & Sign Up) */
(function initAuthExpenseBg() {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return;
  }

  const ITEMS = [
    { label: 'Food', amount: '₹240', color: '#f59e0b' },
    { label: 'Transport', amount: '₹120', color: '#38bdf8' },
    { label: 'Rent', amount: '₹8,500', color: '#a855f7' },
    { label: 'Groceries', amount: '₹680', color: '#10b981' },
    { label: 'Chai & Snacks', amount: '₹45', color: '#fb923c' },
    { label: 'Electric Bill', amount: '₹1,150', color: '#eab308' },
    { label: 'Internet', amount: '₹699', color: '#06b6d4' },
    { label: 'Health', amount: '₹450', color: '#f43f5e' },
    { label: 'Shopping', amount: '₹1,299', color: '#ec4899' },
    { label: 'Fuel', amount: '₹500', color: '#60a5fa' },
    { label: 'Movies', amount: '₹320', color: '#c084fc' },
    { label: 'Salary', amount: '+₹45,000', color: '#4ade80' },
    { label: 'Water Bill', amount: '₹180', color: '#0ea5e9' },
    { label: 'Books', amount: '₹350', color: '#818cf8' },
    { label: 'Metro', amount: '₹60', color: '#38bdf8' },
    { label: 'Uber', amount: '₹185', color: '#94a3b8' },
    { label: 'Gym', amount: '₹1,200', color: '#34d399' },
    { label: 'Coffee', amount: '₹110', color: '#f97316' },
    { label: 'EMI', amount: '₹4,500', color: '#d946ef' },
    { label: 'Cylinder', amount: '₹920', color: '#fb7185' },
    { label: 'Mobile Bill', amount: '₹299', color: '#22d3ee' },
    { label: 'Freelance', amount: '+₹8,500', color: '#4ade80' },
    { label: 'Stationery', amount: '₹95', color: '#a3e635' },
    { label: 'Savings', amount: '+₹5,000', color: '#22c55e' },
    { label: 'Gifts', amount: '₹750', color: '#f472b6' },
    { label: 'Lunch', amount: '₹160', color: '#fbbf24' }
  ];

  function mount() {
    if (document.querySelector('.auth-float-layer')) return;

    const layer = document.createElement('div');
    layer.className = 'auth-float-layer';
    layer.setAttribute('aria-hidden', 'true');

    const isMobile = window.innerWidth < 640;
    const count = isMobile ? 12 : 24;
    const selected = ITEMS.slice(0, count);

    selected.forEach((item, idx) => {
      const chip = document.createElement('div');
      chip.className = 'auth-float-chip';

      // Spread evenly across horizontal slots with jitter so pills fill both sides nicely
      const slotWidth = 100 / count;
      const leftPct = Math.min(92, (slotWidth * idx) + (Math.random() * Math.max(1.5, slotWidth)));
      const duration = 13 + Math.random() * 11; // 13s – 24s lively smooth drift
      const delay = -(Math.random() * duration); // immediately visible across screen
      const driftX = (Math.random() - 0.5) * 110;
      const scale = 0.82 + Math.random() * 0.34;
      const opacity = isMobile ? (0.16 + Math.random() * 0.12) : (0.22 + Math.random() * 0.16);

      chip.style.left = `${leftPct.toFixed(1)}%`;
      chip.style.setProperty('--dur', `${duration.toFixed(1)}s`);
      chip.style.setProperty('--delay', `${delay.toFixed(1)}s`);
      chip.style.setProperty('--drift-x', `${driftX.toFixed(0)}px`);
      chip.style.setProperty('--chip-scale', scale.toFixed(2));
      chip.style.setProperty('--chip-opacity', opacity.toFixed(2));

      chip.innerHTML = `
        <span class="auth-float-dot" style="background:${item.color}; box-shadow: 0 0 8px ${item.color}88;"></span>
        <span class="auth-float-label">${item.label}</span>
        <span class="auth-float-amt">${item.amount}</span>
      `;
      layer.appendChild(chip);
    });

    document.body.prepend(layer);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();
