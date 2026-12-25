import { apiRequest } from "./api.js";

window.exportData = function () {
  try {
    const token = localStorage.getItem("token") || "";
    const today = new Date();
    const todayStr = today.toISOString().split("T")[0];
    const startStr = "1990-01-01";

    const queryParams = new URLSearchParams({
      startDate: startStr,
      endDate: todayStr,
      page: "1",
      limit: "10"
    });

    if (token) {
      queryParams.set("token", token);
    }

    window.open(`/statement?${queryParams.toString()}`, "_blank");
  } catch (err) {
    console.error("Export launch error:", err);
    window.open("/statement", "_blank");
  }
};

window.confirmExport = async function () {
  window.closeExportModal();
  try {
    const blob = await apiRequest("/auth/export", "GET");

    // Create a blob and download
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = url;
    a.download = `dhanrekha_backup_${new Date().toISOString().split('T')[0]}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast("Data exported successfully!", "success");
  } catch (err) {
    showToast("Failed to export data: " + err.message, "error");
  }
};

/* ===================================================
   HELPERS FOR PDF GENERATION
=================================================== */
function formatINR(amount) {
  return Number(amount || 0).toLocaleString("en-IN");
}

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

      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, (img.width - size) / 2, (img.height - size) / 2, size, size, 0, 0, size, size);

      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = reject;
    img.src = url;
  });
}

/* ===================================================
   LIFETIME STATEMENT PDF (UP TO CURRENT DATE)
=================================================== */
window.downloadLifetimeStatementPDF = async function () {
  try {
    if (!window.jspdf) {
      showToast("PDF engine is initializing. Please try again in a moment.", "info");
      return;
    }

    if (window.closeExportModal) {
      window.closeExportModal();
    }

    showToast("Generating account statement...", "info");

    // 1. Fetch User Data
    const userRes = await apiRequest("/auth/me", "GET", null, { skipLoader: true });
    const user = userRes?.data || {};
    const userName = user.name || "User";
    const userEmail = user.email || "";

    // 2. Set Current Date as End Date (Inclusive of all today's transactions)
    const currentDate = new Date();
    const endISO = currentDate.toISOString().split("T")[0];

    // 3. Fetch All Historical Expenses and Incomes up to Current Date
    const [expRes, incRes] = await Promise.all([
      apiRequest(`/expenses?endDate=${endISO}`, "GET", null, { skipLoader: true }),
      apiRequest(`/income?endDate=${endISO}`, "GET", null, { skipLoader: true })
    ]);

    const expenses = expRes?.data || [];
    const incomes = incRes?.data || [];

    if (expenses.length === 0 && incomes.length === 0) {
      showToast("No transactions found in your account history.", "warning");
      return;
    }

    // 4. Aggregate Data
    const combined = [];
    let totalExpense = 0;
    let totalIncome = 0;

    expenses.forEach(e => {
      const amt = Number(e.amount || 0);
      totalExpense += amt;
      combined.push({
        date: new Date(e.date),
        type: "EXPENSE",
        category: e.category || "General",
        amount: amt
      });
    });

    incomes.forEach(i => {
      const amt = Number(i.amount || 0);
      totalIncome += amt;
      combined.push({
        date: new Date(i.date),
        type: "INCOME",
        category: "Income",
        amount: amt
      });
    });

    // Sort chronologically (oldest to newest)
    combined.sort((a, b) => a.date - b.date);

    const netBalance = totalIncome - totalExpense;

    // Determine statement start date (earliest transaction date or registration date)
    let regDateRaw = user.createdAt;
    if (!regDateRaw && user._id) {
      regDateRaw = new Date(parseInt(String(user._id).substring(0, 8), 16) * 1000);
    }
    const regDate = regDateRaw ? new Date(regDateRaw) : new Date();
    const earliestTxDate = combined[0]?.date || regDate;
    const startDate = (regDate < earliestTxDate) ? regDate : earliestTxDate;

    // 5. Assets (Avatar & Logo)
    let avatarBase64 = null;
    const userAvatar = user.avatar || localStorage.getItem("userAvatar");
    if (userAvatar) {
      try {
        avatarBase64 = await toCircularDataURL(userAvatar);
      } catch (e) {
        console.warn("Avatar conversion failed", e);
      }
    }

    let logoBase64 = null;
    try {
      logoBase64 = await toDataURL("assets/logo1.png");
    } catch (e) {
      console.warn("Logo conversion failed", e);
    }

    // 6. Initialize jsPDF
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF("p", "mm", "a4");

    const addWatermark = (pDoc) => {
      pDoc.saveGraphicsState();
      pDoc.setFontSize(38);
      pDoc.setTextColor(230, 230, 230);
      pDoc.setFont("helvetica", "bold");
      pDoc.setGState(new pDoc.GState({ opacity: 0.08 }));
      pDoc.text("DHANREKHA VERIFIED", 105, 150, { align: "center", angle: 45 });
      pDoc.restoreGraphicsState();
    };

    const fmtDate = (d) => {
      const day = String(d.getDate()).padStart(2, '0');
      const month = d.toLocaleString('en-IN', { month: 'short' });
      const year = d.getFullYear();
      return `${day} ${month} ${year}`;
    };

    const periodStr = `${fmtDate(startDate)}  —  ${fmtDate(currentDate)}`;
    /* ===================================================
       PAGE 1: COVER PAGE
    =================================================== */
    doc.setFillColor(15, 32, 39);
    doc.rect(0, 0, 210, 297, "F");

    // Decorative Green Accent
    doc.setFillColor(34, 197, 94);
    doc.triangle(160, 297, 210, 297, 210, 240, "F");

    if (logoBase64) {
      try { doc.addImage(logoBase64, "PNG", 85, 38, 40, 40); } catch {}
    }

    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(38);
    doc.text("DhanRekha", 105, 96, { align: "center" });

    doc.setDrawColor(255, 255, 255, 0.2);
    doc.setLineWidth(0.5);
    doc.line(65, 106, 145, 106);

    doc.setFontSize(15);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(134, 239, 172);
    doc.text(periodStr, 105, 118, { align: "center" });

    // User Avatar Frame
    const avatarY = 175;
    doc.setDrawColor(34, 197, 94);
    doc.setLineWidth(1.5);
    doc.circle(105, avatarY, 26, "S");

    if (avatarBase64) {
      try { doc.addImage(avatarBase64, "PNG", 81, avatarY - 24, 48, 48); } catch {}
    } else {
      doc.setFillColor(200, 200, 200);
      doc.circle(105, avatarY - 8, 8, "F");
      doc.ellipse(105, avatarY + 12, 16, 10, "F");
    }

    doc.setFontSize(22);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(255, 255, 255);
    doc.text(userName, 105, avatarY + 42, { align: "center" });

    doc.setFontSize(11);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(160, 160, 160);
    doc.text(userEmail, 105, avatarY + 50, { align: "center" });

    // User joining date below email
    const joinDateStr = fmtDate(regDate);
    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(134, 239, 172); // Subtle emerald green
    doc.text(`Joined on ${joinDateStr}`, 105, avatarY + 58, { align: "center" });

    doc.setFontSize(9);
    doc.setTextColor(148, 163, 184);
    doc.text(`Generated on ${new Date().toLocaleString("en-IN")}`, 105, 275, { align: "center" });
    doc.text("DhanRekha • Where Your Money Tells a Story", 105, 282, { align: "center" });

    /* ===================================================
       PAGE 2: EXECUTIVE SUMMARY & TRANSACTION LEDGER
    =================================================== */
    doc.addPage();
    addWatermark(doc);

    // Top Header
    doc.setFillColor(15, 32, 39);
    doc.rect(0, 0, 210, 32, "F");

    if (logoBase64) {
      try { doc.addImage(logoBase64, "PNG", 14, 5, 22, 22); } catch {}
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(20);
    doc.setTextColor(34, 197, 94);
    doc.text("DhanRekha", 42, 21);

    doc.setFontSize(9.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(148, 163, 184);
    doc.text(periodStr, 196, 21, { align: "right" });

    // Summary KPI Container
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(14, 38, 182, 25, 3, 3, "FD");

    // Total Income (CR)
    doc.setFontSize(8);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("TOTAL INCOME (CR)", 22, 47);
    doc.setFontSize(11);
    doc.setTextColor(22, 163, 74);
    doc.text(`${formatINR(totalIncome)}`, 22, 56);

    // Total Debit (DR)
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text("TOTAL DEBIT (DR)", 82, 47);
    doc.setFontSize(11);
    doc.setTextColor(220, 38, 38);
    doc.text(`${formatINR(totalExpense)}`, 82, 56);

    // Net Balance (Without INR prefix)
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text("NET BALANCE", 144, 47);
    doc.setFontSize(11);
    doc.setTextColor(netBalance >= 0 ? 22 : 220, netBalance >= 0 ? 163 : 38, netBalance >= 0 ? 74 : 38);
    doc.text(`${netBalance >= 0 ? '+' : '-'}${formatINR(Math.abs(netBalance))}`, 144, 56);

    // Clean table rows: Date | Category | Amount (NO INR, NO running balance)
    const tableRows = combined.map(item => {
      const isIncome = item.type === "INCOME";
      const prefix = isIncome ? "+" : "-";
      return [
        fmtDate(item.date),
        item.category,
        `${prefix}${formatINR(item.amount)}`
      ];
    });

    doc.autoTable({
      startY: 69,
      head: [["Date", "Category", "Amount"]],
      body: tableRows,
      theme: "grid",
      headStyles: {
        fillColor: [15, 32, 39],
        textColor: [34, 197, 94],
        fontStyle: "bold",
        fontSize: 9.5,
        halign: "left"
      },
      columnStyles: {
        0: { cellWidth: 42, halign: "left" },
        1: { cellWidth: "auto", halign: "left" },
        2: { cellWidth: 46, halign: "right", fontStyle: "bold" }
      },
      styles: {
        fontSize: 8.5,
        cellPadding: 3,
        textColor: [30, 41, 59]
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252]
      },
      didParseCell: function (data) {
        if (data.section === 'body' && data.column.index === 2) {
          const val = String(data.cell.raw || "");
          if (val.startsWith("+")) {
            data.cell.styles.textColor = [22, 163, 74];
          } else if (val.startsWith("-")) {
            data.cell.styles.textColor = [220, 38, 38];
          }
        }
      },
      didDrawPage: function (data) {
        doc.setFontSize(8);
        doc.setTextColor(148, 163, 184);
        doc.text(
          `Page ${data.pageNumber} • DhanRekha Statement`,
          105,
          doc.internal.pageSize.getHeight() - 8,
          { align: "center" }
        );
      }
    });

    const startStr = startDate.toISOString().split("T")[0];
    const filename = `DhanRekha_Statement_${startStr}_to_${endISO}.pdf`;
    doc.save(filename);
    showToast("Statement downloaded successfully!", "success");

  } catch (err) {
    console.error("Statement PDF error:", err);
    showToast("Failed to generate statement: " + err.message, "error");
  }
};

window.deleteAccount = function () {
  document.getElementById("deleteModal").classList.remove("hidden");
  document.body.classList.add("modal-open");
};

window.closeDeleteModal = function () {
  document.getElementById("deleteModal").classList.add("hidden");
  document.body.classList.remove("modal-open");
};

window.confirmDelete = async function () {
  try {
    await apiRequest("/auth/me", "DELETE");
    localStorage.removeItem("token");
    window.location.href = "/";
  } catch (err) {
    showToast(err.message, "error");
  }
};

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
   AVATAR ACTION MENU, VIEW LIGHTBOX,
   CIRCULAR CROP & JPEG COMPRESSION STUDIO
================================ */
const avatarContainer = document.getElementById('avatarContainer');
const avatarInput = document.getElementById('avatarInput');
const avatarOverlay = document.getElementById('avatarOverlay');

function formatFileSize(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getCurrentAvatarUrl() {
  const img = document.getElementById('avatarImg');
  if (!img || img.style.display === 'none' || !img.getAttribute('src')) return '';
  return img.currentSrc || img.src || '';
}

function ensureAvatarModals() {
  if (document.getElementById('drAvatarMenu')) return;

  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <!-- 1. Avatar Action Sheet (View / Change) -->
    <div id="drAvatarMenu" class="dr-av-backdrop" role="dialog" aria-modal="true" aria-label="Profile Photo Options">
      <div class="dr-av-sheet">
        <div class="dr-av-sheet-title">Profile Photo</div>
        <button type="button" class="dr-av-opt" id="drAvViewBtn">
          <span class="dr-av-ico view">👁</span>
          <span>View Photo</span>
        </button>
        <button type="button" class="dr-av-opt" id="drAvChangeBtn">
          <span class="dr-av-ico change">📷</span>
          <span>Change &amp; Crop Photo</span>
        </button>
        <button type="button" class="dr-av-opt cancel" id="drAvMenuCancel">Cancel</button>
      </div>
    </div>

    <!-- 2. Full-Screen Photo Lightbox Viewer -->
    <div id="drAvatarViewer" class="dr-av-backdrop" role="dialog" aria-modal="true" aria-label="View Profile Photo">
      <div class="dr-av-viewer-box">
        <button type="button" class="dr-av-viewer-close" id="drAvViewerClose" aria-label="Close">×</button>
        <img id="drAvViewerImg" src="" alt="Profile Photo Preview" />
        <div class="dr-av-viewer-foot">
          <span id="drAvViewerName">Profile Photo</span>
          <button type="button" class="dr-av-btn primary sm" id="drAvViewerChange">Change Photo</button>
        </div>
      </div>
    </div>

    <!-- 3. Interactive Crop & Compression Studio -->
    <div id="drCropModal" class="dr-av-backdrop" role="dialog" aria-modal="true" aria-label="Crop and Compress Photo">
      <div class="dr-crop-card">
        <div class="dr-crop-head">
          <div>
            <h3>Adjust Profile Photo</h3>
            <p>Drag to reposition · Pinch or slide to zoom</p>
          </div>
          <button type="button" class="dr-av-viewer-close inline" id="drCropCloseBtn" aria-label="Close">×</button>
        </div>

        <div class="dr-crop-stage-wrap">
          <div class="dr-crop-stage" id="drCropStage">
            <canvas id="drCropCanvas" width="260" height="260"></canvas>
            <div class="dr-crop-ring" aria-hidden="true"></div>
          </div>
        </div>

        <div class="dr-crop-tools">
          <label class="dr-crop-zoom-row">
            <span>Zoom</span>
            <input type="range" id="drCropZoom" min="1" max="3" step="0.01" value="1" />
            <strong id="drCropZoomVal">1.0×</strong>
          </label>
          <div class="dr-crop-tool-btns">
            <button type="button" class="dr-av-chip" id="drCropRotateBtn">↻ Rotate 90°</button>
            <button type="button" class="dr-av-chip" id="drCropResetBtn">↺ Reset</button>
          </div>
        </div>

        <div class="dr-compress-box">
          <div class="dr-compress-head">
            <span>Compression Quality</span>
            <div class="dr-quality-pills" id="drQualityPills">
              <button type="button" class="dr-q-pill" data-q="0.68">Light</button>
              <button type="button" class="dr-q-pill active" data-q="0.82">Balanced</button>
              <button type="button" class="dr-q-pill" data-q="0.92">High</button>
            </div>
          </div>
          <div class="dr-size-badge" id="drCropSizeInfo">Calculating size...</div>
        </div>

        <div class="dr-crop-actions">
          <button type="button" class="dr-av-btn ghost" id="drCropCancelBtn">Cancel</button>
          <button type="button" class="dr-av-btn primary" id="drCropSaveBtn">Crop &amp; Upload</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(wrap);
}

if (avatarContainer && avatarInput) {
  ensureAvatarModals();

  const menuEl = document.getElementById('drAvatarMenu');
  const viewerEl = document.getElementById('drAvatarViewer');
  const viewerImg = document.getElementById('drAvViewerImg');
  const viewerName = document.getElementById('drAvViewerName');
  const cropModal = document.getElementById('drCropModal');
  const cropCanvas = document.getElementById('drCropCanvas');
  const cropCtx = cropCanvas.getContext('2d');
  const zoomSlider = document.getElementById('drCropZoom');
  const zoomVal = document.getElementById('drCropZoomVal');
  const sizeInfo = document.getElementById('drCropSizeInfo');
  const saveBtn = document.getElementById('drCropSaveBtn');

  const PREVIEW_SIZE = 260;
  const EXPORT_SIZE = 512;

  const cropState = {
    img: null,
    originalSize: 0,
    zoom: 1,
    rotation: 0, // degrees: 0, 90, 180, 270
    offsetX: 0,
    offsetY: 0,
    quality: 0.82,
    dragging: false,
    lastX: 0,
    lastY: 0
  };
  let sizeTimer = null;

  const openModal = (el) => {
    if (!el) return;
    el.classList.add('open');
    document.body.style.overflow = 'hidden';
  };
  const closeModal = (el) => {
    if (!el) return;
    el.classList.remove('open');
    if (!document.querySelector('.dr-av-backdrop.open')) {
      document.body.style.overflow = '';
    }
  };

  function getRotatedDims() {
    const img = cropState.img;
    if (!img) return { w: 1, h: 1 };
    const swapped = (cropState.rotation % 180) !== 0;
    return { w: swapped ? img.naturalHeight : img.naturalWidth, h: swapped ? img.naturalWidth : img.naturalHeight };
  }

  function getBaseScale(targetSize) {
    const { w, h } = getRotatedDims();
    // Cover square viewport completely
    return Math.max(targetSize / w, targetSize / h);
  }

  function clampOffsets() {
    const { w, h } = getRotatedDims();
    const scale = getBaseScale(PREVIEW_SIZE) * cropState.zoom;
    const drawW = w * scale;
    const drawH = h * scale;
    const maxX = Math.max(0, (drawW - PREVIEW_SIZE) / 2);
    const maxY = Math.max(0, (drawH - PREVIEW_SIZE) / 2);
    cropState.offsetX = Math.max(-maxX, Math.min(maxX, cropState.offsetX));
    cropState.offsetY = Math.max(-maxY, Math.min(maxY, cropState.offsetY));
  }

  function renderToCanvas(ctx, size) {
    if (!cropState.img) return;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, size, size);

    const ratio = size / PREVIEW_SIZE;
    const scale = getBaseScale(size) * cropState.zoom;
    ctx.save();
    ctx.translate(size / 2 + cropState.offsetX * ratio, size / 2 + cropState.offsetY * ratio);
    ctx.rotate((cropState.rotation * Math.PI) / 180);
    ctx.scale(scale, scale);
    ctx.drawImage(cropState.img, -cropState.img.naturalWidth / 2, -cropState.img.naturalHeight / 2);
    ctx.restore();
  }

  function renderExportBlob() {
    return new Promise((resolve) => {
      const out = document.createElement('canvas');
      out.width = EXPORT_SIZE;
      out.height = EXPORT_SIZE;
      const octx = out.getContext('2d');
      renderToCanvas(octx, EXPORT_SIZE);
      // Export as JPEG so Cloudinary allowed_formats ['jpg','jpeg','png'] always accepts it
      out.toBlob((blob) => resolve(blob), 'image/jpeg', cropState.quality);
    });
  }

  function updateSizeEstimate() {
    if (sizeTimer) clearTimeout(sizeTimer);
    sizeTimer = setTimeout(async () => {
      if (!cropState.img) return;
      const blob = await renderExportBlob();
      if (!blob) return;
      const savedPct = cropState.originalSize > 0
        ? Math.round(((cropState.originalSize - blob.size) / cropState.originalSize) * 100)
        : 0;
      const savingText = savedPct > 0
        ? `<strong class="saved">−${savedPct}% smaller</strong>`
        : `<strong>${EXPORT_SIZE}×${EXPORT_SIZE} JPG</strong>`;
      sizeInfo.innerHTML = `<span>Original: <b>${formatFileSize(cropState.originalSize)}</b></span><span>→</span><span>Upload: <b class="out">${formatFileSize(blob.size)}</b></span> ${savingText}`;
    }, 120);
  }

  function redrawPreview() {
    clampOffsets();
    renderToCanvas(cropCtx, PREVIEW_SIZE);
    zoomVal.textContent = `${Number(cropState.zoom).toFixed(1)}×`;
    updateSizeEstimate();
  }

  function openCropStudio(file) {
    if (!file.type.startsWith('image/')) {
      showToast('Please select a valid image file (JPG, PNG, or WebP).', 'error');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      showToast('Please pick an image under 15MB.', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        cropState.img = img;
        cropState.originalSize = file.size;
        cropState.zoom = 1;
        cropState.rotation = 0;
        cropState.offsetX = 0;
        cropState.offsetY = 0;
        zoomSlider.value = '1';
        sizeInfo.textContent = 'Calculating size...';
        redrawPreview();
        openModal(cropModal);
      };
      img.onerror = () => showToast('Could not read that image. Try a JPG or PNG.', 'error');
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  // Hover overlay
  avatarContainer.addEventListener('mouseenter', () => {
    if (avatarOverlay) avatarOverlay.style.opacity = '1';
  });
  avatarContainer.addEventListener('mouseleave', () => {
    if (avatarOverlay) avatarOverlay.style.opacity = '0';
  });

  // Clicking avatar opens Action Menu (if photo exists) or straight to picker
  avatarContainer.addEventListener('click', () => {
    if (getCurrentAvatarUrl()) {
      openModal(menuEl);
    } else {
      avatarInput.click();
    }
  });

  // Action menu buttons
  document.getElementById('drAvViewBtn').addEventListener('click', () => {
    const src = getCurrentAvatarUrl();
    closeModal(menuEl);
    if (!src) return;
    viewerImg.src = src;
    viewerName.textContent = document.getElementById('profileName')?.innerText || 'Profile Photo';
    openModal(viewerEl);
  });

  document.getElementById('drAvChangeBtn').addEventListener('click', () => {
    closeModal(menuEl);
    avatarInput.click();
  });
  document.getElementById('drAvMenuCancel').addEventListener('click', () => closeModal(menuEl));

  // Viewer buttons
  document.getElementById('drAvViewerClose').addEventListener('click', () => closeModal(viewerEl));
  document.getElementById('drAvViewerChange').addEventListener('click', () => {
    closeModal(viewerEl);
    avatarInput.click();
  });

  // Backdrop click + Escape close
  [menuEl, viewerEl, cropModal].forEach((m) => {
    m.addEventListener('click', (e) => { if (e.target === m) closeModal(m); });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      [menuEl, viewerEl, cropModal].forEach(closeModal);
    }
  });

  // File input -> open Crop & Compress Studio
  avatarInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    avatarInput.value = ''; // allow picking the same file again
    if (!file) return;
    openCropStudio(file);
  });

  // Drag / pan handlers (mouse + touch)
  cropCanvas.addEventListener('pointerdown', (e) => {
    cropState.dragging = true;
    cropState.lastX = e.clientX;
    cropState.lastY = e.clientY;
    cropCanvas.setPointerCapture(e.pointerId);
  });
  cropCanvas.addEventListener('pointermove', (e) => {
    if (!cropState.dragging) return;
    cropState.offsetX += e.clientX - cropState.lastX;
    cropState.offsetY += e.clientY - cropState.lastY;
    cropState.lastX = e.clientX;
    cropState.lastY = e.clientY;
    redrawPreview();
  });
  const endDrag = () => { cropState.dragging = false; };
  cropCanvas.addEventListener('pointerup', endDrag);
  cropCanvas.addEventListener('pointercancel', endDrag);

  // Mouse wheel zoom
  cropCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    cropState.zoom = Math.max(1, Math.min(3, cropState.zoom + delta));
    zoomSlider.value = String(cropState.zoom);
    redrawPreview();
  }, { passive: false });

  // Zoom slider
  zoomSlider.addEventListener('input', () => {
    cropState.zoom = Number(zoomSlider.value) || 1;
    redrawPreview();
  });

  // Rotate & Reset
  document.getElementById('drCropRotateBtn').addEventListener('click', () => {
    cropState.rotation = (cropState.rotation + 90) % 360;
    redrawPreview();
  });
  document.getElementById('drCropResetBtn').addEventListener('click', () => {
    cropState.zoom = 1;
    cropState.rotation = 0;
    cropState.offsetX = 0;
    cropState.offsetY = 0;
    zoomSlider.value = '1';
    redrawPreview();
  });

  // Compression quality selector
  document.querySelectorAll('#drQualityPills .dr-q-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#drQualityPills .dr-q-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      cropState.quality = Number(btn.dataset.q) || 0.82;
      updateSizeEstimate();
    });
  });

  document.getElementById('drCropCloseBtn').addEventListener('click', () => closeModal(cropModal));
  document.getElementById('drCropCancelBtn').addEventListener('click', () => closeModal(cropModal));

  // Upload compressed cropped JPEG
  saveBtn.addEventListener('click', async () => {
    if (!cropState.img) return;
    const origText = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = 'Uploading...';

    try {
      const blob = await renderExportBlob();
      if (!blob) throw new Error('Failed to process image');

      const formData = new FormData();
      formData.append('avatar', blob, 'avatar.jpg');

      const token = localStorage.getItem('token');
      const API_BASE = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
        ? "http://localhost:5000/api"
        : "https://dhanrekhabackend.onrender.com/api";

      const res = await fetch(`${API_BASE}/auth/upload-avatar`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to upload avatar');

      const defaultSvg = document.getElementById('avatarDefault');
      const img = document.getElementById('avatarImg');
      let fullAvatarUrl = data.avatarUrl;
      if (fullAvatarUrl && fullAvatarUrl.startsWith('/')) {
        fullAvatarUrl = API_BASE.replace('/api', '') + fullAvatarUrl;
      }
      if (defaultSvg && img) {
        defaultSvg.style.display = 'none';
        img.src = `${fullAvatarUrl}?t=${Date.now()}`;
        img.style.display = 'block';
      }
      localStorage.setItem('userAvatar', fullAvatarUrl);
      window.dispatchEvent(new Event('avatarUpdated'));

      closeModal(cropModal);
      showToast(`Profile photo updated (${formatFileSize(blob.size)})!`, 'success');
    } catch (err) {
      console.error('Avatar upload error:', err);
      showToast(err.message || 'Failed to upload avatar', 'error');
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = origText;
    }
  });
}