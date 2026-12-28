/* =============================================================
   DHAN₹EKHA — EXPENSE ATTACHMENT MODULE (Camera + Gallery)
   Client-side JPEG compression -> Cloudinary -> ExpAttachment
   + Full-Screen Lightbox Viewer
============================================================= */
import { apiRequest, showToast } from "./api.js";

const attState = {
  attNo: null,
  url: null,
  localPreviewUrl: null,
  pendingFile: null,
  uploading: false,
  removedExistingAttNo: null
};

const attachmentUrlCache = new Map();

function ensureStyles() {
  if (document.getElementById("dr-att-styles")) return;
  const style = document.createElement("style");
  style.id = "dr-att-styles";
  style.textContent = `
    .dr-att-wrap {
      margin: 4px 0 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .dr-att-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      height: 44px;
      padding: 0 8px 0 13px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.045);
      border: 1px solid rgba(255, 255, 255, 0.14);
      transition: border-color 0.16s ease, background 0.16s ease;
    }
    .dr-att-bar:hover {
      border-color: rgba(52, 211, 153, 0.38);
      background: rgba(255, 255, 255, 0.06);
    }
    .dr-att-title {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      color: #cbd5e1;
      font-size: 0.82rem;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .dr-att-title svg {
      color: #34d399;
      flex-shrink: 0;
    }
    .dr-att-opt {
      font-size: 0.68rem;
      color: #64748b;
      font-weight: 500;
    }
    .dr-att-btns {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .dr-att-pick-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 34px;
      padding: 0;
      border-radius: 9px;
      border: 1px solid rgba(52, 211, 153, 0.28);
      background: rgba(16, 185, 129, 0.1);
      color: #34f59a;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease, transform 0.12s ease, box-shadow 0.15s ease;
    }
    .dr-att-pick-btn svg {
      flex-shrink: 0;
      color: #34f59a;
      filter: drop-shadow(0 0 6px rgba(52, 245, 154, 0.28));
    }
    .dr-att-pick-btn:hover {
      background: rgba(16, 185, 129, 0.2);
      border-color: rgba(52, 245, 154, 0.6);
      box-shadow: 0 0 12px rgba(16, 185, 129, 0.24);
    }
    .dr-att-preview {
      display: none;
      align-items: center;
      gap: 10px;
      padding: 7px 10px;
      border-radius: 12px;
      background: rgba(15, 23, 42, 0.82);
      border: 1px solid rgba(52, 211, 153, 0.36);
    }
    .dr-att-preview.visible { display: flex; }
    .dr-att-thumb {
      width: 40px;
      height: 40px;
      border-radius: 8px;
      object-fit: cover;
      border: 1px solid rgba(255, 255, 255, 0.14);
      cursor: zoom-in;
      flex-shrink: 0;
    }
    .dr-att-meta {
      flex: 1;
      min-width: 0;
    }
    .dr-att-name {
      font-size: 0.78rem;
      font-weight: 700;
      color: #f1f5f9;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .dr-att-size {
      font-size: 0.7rem;
      color: #34d399;
      font-weight: 600;
      margin-top: 2px;
    }
    .dr-att-actions {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-shrink: 0;
    }
    .dr-att-mini {
      padding: 5px 8px;
      border-radius: 8px;
      border: 1px solid rgba(148, 163, 184, 0.24);
      background: rgba(255, 255, 255, 0.06);
      color: #e2e8f0;
      font-size: 0.68rem;
      font-weight: 700;
      cursor: pointer;
    }
    .dr-att-mini.del {
      border-color: rgba(251, 113, 133, 0.38);
      background: rgba(244, 63, 94, 0.14);
      color: #fda4af;
    }
    .dr-att-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 3px;
      margin-left: 5px;
      padding: 1px 6px;
      border-radius: 999px;
      border: 1px solid rgba(52, 211, 153, 0.4);
      background: rgba(16, 185, 129, 0.14);
      color: #6ee7b7;
      font-size: 0.68rem;
      font-weight: 800;
      cursor: pointer;
      vertical-align: middle;
    }
    .dr-att-badge:hover { background: rgba(16, 185, 129, 0.26); }

    /* Lightbox */
    #dr-att-lightbox {
      position: fixed;
      inset: 0;
      z-index: 999999;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: rgba(3, 6, 14, 0.92);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition: opacity 0.28s ease, visibility 0.28s ease;
    }
    #dr-att-lightbox.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
    }
    .dr-att-lb-panel {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
      max-width: 100%;
      transform: translateY(-32px) scale(0.96);
      opacity: 0;
      transition: transform 0.36s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.3s ease;
    }
    #dr-att-lightbox.open .dr-att-lb-panel {
      transform: translateY(0) scale(1);
      opacity: 1;
    }
    #dr-att-lightbox img {
      max-width: 94vw;
      max-height: 76dvh;
      border-radius: 16px;
      border: 1px solid rgba(148, 163, 184, 0.28);
      box-shadow: 0 28px 80px rgba(0, 0, 0, 0.8);
      object-fit: contain;
    }
    @media (prefers-reduced-motion: reduce) {
      #dr-att-lightbox,
      .dr-att-lb-panel {
        transition: none;
      }
    }
    .dr-att-lb-bar {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      justify-content: center;
    }
    .dr-att-lb-btn {
      padding: 9px 16px;
      border-radius: 11px;
      border: 1px solid rgba(148, 163, 184, 0.26);
      background: rgba(255, 255, 255, 0.08);
      color: #f8fafc;
      font-size: 0.82rem;
      font-weight: 700;
      cursor: pointer;
      text-decoration: none;
    }
    .dr-att-lb-btn.primary {
      border: none;
      background: linear-gradient(135deg, #10b981, #06b6d4);
      color: #031512;
      font-weight: 800;
    }
  `;
  document.head.appendChild(style);
}

/**
 * Compress phone camera / gallery image client-side to JPEG (~150-250 KB)
 * so uploads are fast and stay well inside Cloudinary's free tier.
 */
function compressImageToJpeg(file, maxSide = 1280, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file."));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          const ratio = Math.min(maxSide / width, maxSide / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (!blob) return reject(new Error("Compression failed."));
            const safeName = (file.name || "receipt").replace(/\.[^.]+$/, "") + ".jpg";
            resolve(new File([blob], safeName, { type: "image/jpeg" }));
          },
          "image/jpeg",
          quality
        );
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function fmtSize(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function syncUI() {
  const bar = document.getElementById("drAttBar");
  const prev = document.getElementById("drAttPreview");
  const thumb = document.getElementById("drAttThumb");
  const nameEl = document.getElementById("drAttName");
  const sizeEl = document.getElementById("drAttSize");
  if (!bar || !prev) return;

  const displaySrc = attState.localPreviewUrl || attState.url;
  if (displaySrc) {
    bar.style.display = "none";
    prev.classList.add("visible");
    if (thumb) thumb.src = displaySrc;
    if (nameEl) {
      nameEl.textContent = attState.pendingFile
        ? attState.pendingFile.name
        : `Receipt #${attState.attNo}`;
    }
    if (sizeEl) {
      sizeEl.textContent = attState.pendingFile
        ? `${fmtSize(attState.pendingFile.size)} • Ready to save`
        : "Saved receipt";
    }
  } else {
    bar.style.display = "flex";
    prev.classList.remove("visible");
  }
}

async function handleSelectedFile(rawFile) {
  if (!rawFile) return;
  if (!rawFile.type.startsWith("image/")) {
    showToast("Please select an image file (JPG or PNG).", "error");
    return;
  }
  try {
    const compressed = await compressImageToJpeg(rawFile);
    if (attState.localPreviewUrl) URL.revokeObjectURL(attState.localPreviewUrl);
    attState.pendingFile = compressed;
    attState.localPreviewUrl = URL.createObjectURL(compressed);
    if (attState.attNo) {
      attState.removedExistingAttNo = attState.attNo;
      attState.attNo = null;
      attState.url = null;
    }
    syncUI();
  } catch (err) {
    showToast(err.message || "Could not process image.", "error");
  }
}

export function mountExpenseAttachmentPicker(containerId = "expenseAttachmentMount") {
  ensureStyles();
  const mount = document.getElementById(containerId);
  if (!mount || mount.dataset.mounted === "1") return;
  mount.dataset.mounted = "1";

  mount.innerHTML = `
    <div class="dr-att-wrap">
      <div class="dr-att-bar" id="drAttBar">
        <span class="dr-att-title">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
          </svg>
          <span>Receipt</span>
          <span class="dr-att-opt">Optional</span>
        </span>
        <div class="dr-att-btns">
          <button type="button" class="dr-att-pick-btn" id="drAttGalBtn" title="Upload receipt (Camera / Gallery)" aria-label="Upload receipt from camera or gallery">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="16 16 12 12 8 16"/>
              <line x1="12" y1="12" x2="12" y2="21"/>
              <path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/>
            </svg>
          </button>
        </div>
      </div>
      <input type="file" id="drAttCamInput" accept="image/*" capture="environment" hidden />
      <input type="file" id="drAttGalInput" accept="image/*" hidden />
      <div class="dr-att-preview" id="drAttPreview">
        <img id="drAttThumb" class="dr-att-thumb" alt="Receipt preview" />
        <div class="dr-att-meta">
          <div id="drAttName" class="dr-att-name">Receipt</div>
          <div id="drAttSize" class="dr-att-size"></div>
        </div>
        <div class="dr-att-actions">
          <button type="button" class="dr-att-mini" id="drAttViewBtn">View</button>
          <button type="button" class="dr-att-mini" id="drAttReplaceBtn">Replace</button>
          <button type="button" class="dr-att-mini del" id="drAttRemoveBtn" aria-label="Remove attachment">✕</button>
        </div>
      </div>
    </div>
  `;

  const camInput = document.getElementById("drAttCamInput");
  const galInput = document.getElementById("drAttGalInput");

  document.getElementById("drAttCamBtn")?.addEventListener("click", () => camInput?.click());
  document.getElementById("drAttGalBtn")?.addEventListener("click", () => galInput?.click());
  document.getElementById("drAttReplaceBtn")?.addEventListener("click", () => galInput?.click());
  document.getElementById("drAttViewBtn")?.addEventListener("click", () => {
    const src = attState.localPreviewUrl || attState.url;
    if (src) openAttachmentLightbox(src, attState.attNo ? `Receipt #${attState.attNo}` : "Receipt Preview");
  });
  document.getElementById("drAttThumb")?.addEventListener("click", () => {
    const src = attState.localPreviewUrl || attState.url;
    if (src) openAttachmentLightbox(src, attState.attNo ? `Receipt #${attState.attNo}` : "Receipt Preview");
  });
  document.getElementById("drAttRemoveBtn")?.addEventListener("click", () => {
    if (attState.localPreviewUrl) URL.revokeObjectURL(attState.localPreviewUrl);
    if (attState.attNo) attState.removedExistingAttNo = attState.attNo;
    attState.localPreviewUrl = null;
    attState.pendingFile = null;
    attState.attNo = null;
    attState.url = null;
    if (camInput) camInput.value = "";
    if (galInput) galInput.value = "";
    syncUI();
  });

  camInput?.addEventListener("change", (e) => handleSelectedFile(e.target.files?.[0]));
  galInput?.addEventListener("change", (e) => handleSelectedFile(e.target.files?.[0]));
}

export async function resetAttachmentPicker(existingAttNo = null) {
  mountExpenseAttachmentPicker();
  if (attState.localPreviewUrl) URL.revokeObjectURL(attState.localPreviewUrl);
  attState.localPreviewUrl = null;
  attState.pendingFile = null;
  attState.attNo = existingAttNo ? Number(existingAttNo) : null;
  attState.url = null;
  attState.removedExistingAttNo = null;

  const camInput = document.getElementById("drAttCamInput");
  const galInput = document.getElementById("drAttGalInput");
  if (camInput) camInput.value = "";
  if (galInput) galInput.value = "";

  syncUI();

  if (attState.attNo) {
    try {
      const url = await fetchAttachmentUrl(attState.attNo);
      if (url && attState.attNo === Number(existingAttNo)) {
        attState.url = url;
        syncUI();
      }
    } catch (_) {
      // ignore missing attachment gracefully
    }
  }
}

export async function fetchAttachmentUrl(attNo) {
  const num = Number(attNo);
  if (!num) return null;
  if (attachmentUrlCache.has(num)) return attachmentUrlCache.get(num);
  const res = await apiRequest(`/expenses/attachment/${num}`, "GET", null, { skipLoader: true });
  const url = res?.data?.url || null;
  if (url) attachmentUrlCache.set(num, url);
  return url;
}

/**
 * Call inside saveExpense() / addExpense().
 * Uploads pending compressed JPEG (if selected) and returns:
 * - number attNo  (when attached or unchanged existing)
 * - null          (when user removed existing attachment)
 * - undefined     (when no attachment involved)
 */
export async function resolveAttachmentBeforeSave(dateStr) {
  if (attState.pendingFile) {
    const fd = new FormData();
    fd.append("file", attState.pendingFile);
    if (dateStr) fd.append("date", dateStr);
    const res = await apiRequest("/expenses/attachment", "POST", fd, { skipLoader: true });
    const uploaded = res?.data;
    if (!uploaded?.attNo) throw new Error("Attachment upload failed.");
    attachmentUrlCache.set(Number(uploaded.attNo), uploaded.url);
    attState.attNo = Number(uploaded.attNo);
    attState.url = uploaded.url;
    attState.pendingFile = null;
    return attState.attNo;
  }
  if (attState.attNo) return attState.attNo;
  if (attState.removedExistingAttNo) return null;
  return undefined;
}

export function openAttachmentLightbox(url, title = "Receipt") {
  ensureStyles();
  let box = document.getElementById("dr-att-lightbox");
  if (!box) {
    box = document.createElement("div");
    box.id = "dr-att-lightbox";
    box.innerHTML = `
      <div class="dr-att-lb-panel">
        <div id="drAttLbTitle" style="color:#f8fafc; font-weight:800; font-size:0.95rem; letter-spacing:0.01em;"></div>
        <img id="drAttLbImg" alt="Receipt" />
        <div class="dr-att-lb-bar">
          <a id="drAttLbDl" class="dr-att-lb-btn primary" target="_blank" rel="noopener">Open Full Image</a>
          <button type="button" id="drAttLbClose" class="dr-att-lb-btn">Close</button>
        </div>
      </div>
    `;
    document.body.appendChild(box);
    box.addEventListener("click", (e) => {
      if (e.target === box || e.target.classList.contains("dr-att-lb-panel")) {
        box.classList.remove("open");
      }
    });
    document.getElementById("drAttLbClose")?.addEventListener("click", () => box.classList.remove("open"));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") box.classList.remove("open");
    });
  }
  const titleEl = document.getElementById("drAttLbTitle");
  if (titleEl) {
    titleEl.textContent = title || "";
    titleEl.style.display = title ? "" : "none";
  }
  document.getElementById("drAttLbImg").src = url;
  document.getElementById("drAttLbDl").href = url;
  box.classList.remove("open");
  void box.offsetWidth;
  box.classList.add("open");
}

window.viewExpenseAttachment = async function (attNo) {
  try {
    const url = await fetchAttachmentUrl(attNo);
    if (!url) {
      showToast("Attachment not found.", "error");
      return;
    }
    openAttachmentLightbox(url, "Receipt");
  } catch (err) {
    showToast(err.message || "Could not open attachment.", "error");
  }
};
