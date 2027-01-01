import { apiRequest, showToast } from "./api.js";

const form = document.getElementById("loginForm");
const loginOtpStep = document.getElementById("loginOtpStep");
const loginOtpForm = document.getElementById("loginOtpForm");
const loginOtpTitle = document.getElementById("loginOtpTitle");
const loginOtpEmail = document.getElementById("loginOtpEmail");
const loginOtpDigits = Array.from(document.querySelectorAll("#loginOtpInputs .otp-digit"));
const loginVerifyOtpBtn = document.getElementById("loginVerifyOtpBtn");
const loginResendOtpBtn = document.getElementById("loginResendOtpBtn");
const loginBackBtn = document.getElementById("loginBackBtn");
const authDivider = document.querySelector(".auth-divider");
const googleBtnWrap = document.querySelector(".google-btn-wrap");
const demoWrap = document.querySelector(".demo-compact-wrap");
const overlay = document.getElementById("validation-overlay");
const overlayText = overlay ? overlay.querySelector("p") : null;

let activeVerifyToken = null;
let resendTimer = null;
let resendSecondsLeft = 0;

function getSafeRedirect() {
  const redirectUrl = new URLSearchParams(window.location.search).get("redirect");
  if (redirectUrl) {
    try {
      const decoded = decodeURIComponent(redirectUrl);
      if (decoded.startsWith("/") && !decoded.startsWith("//")) {
        return decoded;
      }
    } catch (e) {
      console.warn("Invalid redirect URL param", e);
    }
  }
  return "/dashboard";
}

function finishLogin(res) {
  const token = res.token || res.data?.token || (typeof res.data === "string" ? res.data : "");
  const userObj = res.user || res.data?.user || res.data;
  localStorage.setItem("token", token);

  const newAvatar = userObj?.avatar;
  if (newAvatar) localStorage.setItem("userAvatar", newAvatar);
  else localStorage.removeItem("userAvatar");

  const newName = userObj?.name;
  if (newName) localStorage.setItem("userName", newName);

  const onboarding = userObj?.onboarding;
  if (onboarding && onboarding.completed === false) {
    sessionStorage.setItem("dr_show_first_login_splash", JSON.stringify({ name: newName || "" }));
  }

  window.location.href = getSafeRedirect();
}

function startResendCooldown(seconds = 60) {
  if (resendTimer) clearInterval(resendTimer);
  resendSecondsLeft = seconds;
  const paint = () => {
    if (!loginResendOtpBtn) return;
    if (resendSecondsLeft > 0) {
      loginResendOtpBtn.disabled = true;
      loginResendOtpBtn.style.opacity = "0.55";
      loginResendOtpBtn.style.cursor = "not-allowed";
      loginResendOtpBtn.textContent = `Resend in ${resendSecondsLeft}s`;
    } else {
      loginResendOtpBtn.disabled = false;
      loginResendOtpBtn.style.opacity = "1";
      loginResendOtpBtn.style.cursor = "pointer";
      loginResendOtpBtn.textContent = "Resend Code";
    }
  };
  paint();
  resendTimer = setInterval(() => {
    resendSecondsLeft -= 1;
    paint();
    if (resendSecondsLeft <= 0) {
      clearInterval(resendTimer);
      resendTimer = null;
    }
  }, 1000);
}

function clearOtpInputs() {
  loginOtpDigits.forEach((i) => { i.value = ""; });
}

function getOtpValue() {
  return loginOtpDigits.map((i) => i.value.replace(/\D/g, "")).join("");
}

function showLoginOtpGate(targetLabel, verifyToken, cooldown = 60, channel = "email") {
  activeVerifyToken = verifyToken;
  if (overlay) overlay.style.display = "none";
  form.style.display = "none";
  if (authDivider) authDivider.style.display = "none";
  if (googleBtnWrap) googleBtnWrap.style.display = "none";
  if (demoWrap) demoWrap.style.display = "none";
  if (loginOtpStep) loginOtpStep.style.display = "block";
  if (loginOtpTitle) {
    loginOtpTitle.textContent = channel === "sms"
      ? "Verify Your Mobile to Continue"
      : "Verify Your Email to Continue";
  }
  if (loginOtpEmail) loginOtpEmail.textContent = targetLabel;
  clearOtpInputs();
  startResendCooldown(cooldown);
  setTimeout(() => loginOtpDigits[0]?.focus(), 80);
}

function showLoginForm() {
  if (resendTimer) {
    clearInterval(resendTimer);
    resendTimer = null;
  }
  activeVerifyToken = null;
  if (loginOtpStep) loginOtpStep.style.display = "none";
  form.style.display = "block";
  if (authDivider) authDivider.style.display = "";
  if (googleBtnWrap) googleBtnWrap.style.display = "";
  if (demoWrap) demoWrap.style.display = "";
}

// Auto-advance, Backspace, and Paste across 6 OTP boxes
loginOtpDigits.forEach((input, idx) => {
  input.addEventListener("input", () => {
    input.value = input.value.replace(/\D/g, "").slice(-1);
    if (input.value && idx < loginOtpDigits.length - 1) {
      loginOtpDigits[idx + 1].focus();
    }
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Backspace" && !input.value && idx > 0) {
      loginOtpDigits[idx - 1].focus();
    }
  });
  input.addEventListener("paste", (e) => {
    const pasted = (e.clipboardData?.getData("text") || "").replace(/\D/g, "").slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    pasted.split("").forEach((ch, i) => {
      if (loginOtpDigits[i]) loginOtpDigits[i].value = ch;
    });
    loginOtpDigits[Math.min(pasted.length, loginOtpDigits.length - 1)]?.focus();
  });
});

// Show friendly notice if user was redirected due to token expiry
if (new URLSearchParams(window.location.search).get("expired") === "true") {
  setTimeout(() => {
    showToast("Your session has expired. Please log in to continue.", "warning");
  }, 400);
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();

  const identifierRaw = document.getElementById("email").value.trim();
  const identifier = identifierRaw.includes("@") ? identifierRaw.toLowerCase() : identifierRaw;
  const password = document.getElementById("password").value;

  if (overlay) {
    if (overlayText) overlayText.textContent = "Validating your account...";
    overlay.style.display = "flex";
  }

  const MIN_DELAY = 1800;
  const startTime = Date.now();

  try {
    const res = await apiRequest("/auth/login", "POST", {
      identifier,
      email: identifier,
      password
    });

    const elapsed = Date.now() - startTime;
    if (elapsed < MIN_DELAY) {
      await new Promise(resolve => setTimeout(resolve, MIN_DELAY - elapsed));
    }

    const payload = res.data || res;
    if ((payload.requiresVerification || payload.requiresEmailVerification || payload.requiresPhoneVerification) && payload.verifyToken) {
      const channel = payload.channel || (payload.requiresPhoneVerification ? "sms" : "email");
      const targetLabel = payload.target || payload.email || identifier;
      showToast(
        channel === "sms"
          ? "Please verify your mobile number to continue."
          : "Please verify your email to continue.",
        "info"
      );
      showLoginOtpGate(targetLabel, payload.verifyToken, payload.resendCooldownSeconds || 60, channel);
      return;
    }

    finishLogin(res);
  } catch (err) {
    const elapsed = Date.now() - startTime;
    if (elapsed < MIN_DELAY) {
      await new Promise(resolve => setTimeout(resolve, MIN_DELAY - elapsed));
    }
    if (overlay) overlay.style.display = "none";
    showToast(err.message, "error");
  }
});

// Verify Login OTP & Enter Dashboard
if (loginOtpForm) {
  loginOtpForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeVerifyToken) return showLoginForm();

    const otp = getOtpValue();
    if (otp.length !== 6) {
      showToast("Please enter all 6 digits.", "error");
      return;
    }

    const originalText = loginVerifyOtpBtn.innerText;
    if (overlay) {
      if (overlayText) overlayText.textContent = "Verifying your code...";
      overlay.style.display = "flex";
    }

    try {
      loginVerifyOtpBtn.disabled = true;
      loginVerifyOtpBtn.innerText = "Verifying...";

      const res = await apiRequest("/auth/login/verify-otp", "POST", {
        verifyToken: activeVerifyToken,
        otp
      });

      showToast(res.message || "Verified! Welcome back.", "success");
      finishLogin(res);
    } catch (err) {
      if (overlay) overlay.style.display = "none";
      showToast(err.message || "Invalid verification code", "error");
      loginVerifyOtpBtn.disabled = false;
      loginVerifyOtpBtn.innerText = originalText;
      if (/expired|log in again/i.test(err.message || "")) {
        showLoginForm();
      }
    }
  });
}

if (loginResendOtpBtn) {
  loginResendOtpBtn.addEventListener("click", async () => {
    if (!activeVerifyToken || loginResendOtpBtn.disabled) return;
    try {
      loginResendOtpBtn.disabled = true;
      const res = await apiRequest("/auth/login/resend-otp", "POST", {
        verifyToken: activeVerifyToken
      });
      clearOtpInputs();
      loginOtpDigits[0]?.focus();
      showToast(res.message || "New code sent!", "success");
      startResendCooldown(res.resendCooldownSeconds || 60);
    } catch (err) {
      showToast(err.message || "Could not resend code", "error");
      if (/expired|log in again/i.test(err.message || "")) {
        showLoginForm();
      } else {
        startResendCooldown(10);
      }
    }
  });
}

if (loginBackBtn) {
  loginBackBtn.addEventListener("click", showLoginForm);
}

/* ===============================
   GOOGLE LOGIN HANDLER
================================ */
window.handleCredentialResponse = async function (response) {
  try {
    const res = await apiRequest("/auth/google", "POST", {
      token: response.credential
    });

    showToast("Google login successful!", "success");
    setTimeout(() => {
      finishLogin(res);
    }, 900);
  } catch (err) {
    showToast(err.message, "error");
  }
};
