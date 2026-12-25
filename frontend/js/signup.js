import { apiRequest, showToast } from "./api.js";

const form = document.getElementById("signupForm");
const otpStep = document.getElementById("otpStep");
const otpForm = document.getElementById("otpForm");
const otpTargetEmail = document.getElementById("otpTargetEmail");
const otpDigits = Array.from(document.querySelectorAll("#otpInputs .otp-digit"));
const verifyOtpBtn = document.getElementById("verifyOtpBtn");
const resendOtpBtn = document.getElementById("resendOtpBtn");
const changeEmailBtn = document.getElementById("changeEmailBtn");
const overlay = document.getElementById("validation-overlay");
const overlayText = overlay ? overlay.querySelector("p") : null;
const authDivider = document.querySelector(".auth-divider");
const googleBtnWrap = document.querySelector(".google-btn-wrap");

let pendingPayload = null;
let resendTimer = null;
let resendSecondsLeft = 0;

function getOtpValue() {
  return otpDigits.map((i) => i.value.replace(/\D/g, "")).join("");
}

function clearOtpInputs() {
  otpDigits.forEach((i) => { i.value = ""; });
}

function startResendCooldown(seconds = 60) {
  if (resendTimer) clearInterval(resendTimer);
  resendSecondsLeft = seconds;
  const paint = () => {
    if (resendSecondsLeft > 0) {
      resendOtpBtn.disabled = true;
      resendOtpBtn.style.opacity = "0.55";
      resendOtpBtn.style.cursor = "not-allowed";
      resendOtpBtn.textContent = `Resend in ${resendSecondsLeft}s`;
    } else {
      resendOtpBtn.disabled = false;
      resendOtpBtn.style.opacity = "1";
      resendOtpBtn.style.cursor = "pointer";
      resendOtpBtn.textContent = "Resend Code";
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

function showOtpPanel(email, cooldown = 60) {
  form.style.display = "none";
  if (authDivider) authDivider.style.display = "none";
  if (googleBtnWrap) googleBtnWrap.style.display = "none";
  otpStep.style.display = "block";
  otpTargetEmail.textContent = email;
  clearOtpInputs();
  startResendCooldown(cooldown);
  setTimeout(() => otpDigits[0]?.focus(), 80);
}

function showSignupForm() {
  if (resendTimer) {
    clearInterval(resendTimer);
    resendTimer = null;
  }
  otpStep.style.display = "none";
  form.style.display = "block";
  if (authDivider) authDivider.style.display = "";
  if (googleBtnWrap) googleBtnWrap.style.display = "";
}

// Auto-advance, Backspace, and Paste handling across 6 OTP boxes
otpDigits.forEach((input, idx) => {
  input.addEventListener("input", () => {
    const cleaned = input.value.replace(/\D/g, "");
    input.value = cleaned.slice(-1);
    if (input.value && idx < otpDigits.length - 1) {
      otpDigits[idx + 1].focus();
    }
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "Backspace" && !input.value && idx > 0) {
      otpDigits[idx - 1].focus();
    }
  });

  input.addEventListener("paste", (e) => {
    const pasted = (e.clipboardData?.getData("text") || "").replace(/\D/g, "").slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    pasted.split("").forEach((ch, i) => {
      if (otpDigits[i]) otpDigits[i].value = ch;
    });
    const focusIdx = Math.min(pasted.length, otpDigits.length - 1);
    otpDigits[focusIdx]?.focus();
  });
});

// Step 1: Send Verification OTP
form.addEventListener("submit", async (e) => {
  e.preventDefault();

  const name = document.getElementById("name").value.trim();
  const email = document.getElementById("email").value.trim().toLowerCase();
  const password = document.getElementById("password").value;
  const btn = document.getElementById("signupBtn");
  const originalText = btn.innerText;

  try {
    btn.disabled = true;
    btn.innerText = "Sending code...";

    const res = await apiRequest("/auth/signup/send-otp", "POST", {
      name,
      email,
      password
    });

    pendingPayload = { name, email, password };
    showToast(res.message || "Verification code sent!", "success");
    showOtpPanel(email, res.resendCooldownSeconds || 60);
  } catch (err) {
    showToast(err.message || "Failed to send verification code", "error");
    btn.disabled = false;
    btn.innerText = originalText;
  } finally {
    if (otpStep.style.display === "block") {
      btn.disabled = false;
      btn.innerText = originalText;
    }
  }
});

// Step 2: Verify OTP & Create Account + Auto Login
otpForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!pendingPayload) return showSignupForm();

  const otp = getOtpValue();
  if (otp.length !== 6) {
    showToast("Please enter all 6 digits.", "error");
    return;
  }

  const originalText = verifyOtpBtn.innerText;
  if (overlay) {
    if (overlayText) overlayText.textContent = "Verifying & creating your financial space...";
    overlay.style.display = "flex";
  }

  try {
    verifyOtpBtn.disabled = true;
    verifyOtpBtn.innerText = "Verifying...";

    const res = await apiRequest("/auth/signup/verify-otp", "POST", {
      email: pendingPayload.email,
      otp
    });

    localStorage.setItem("token", res.token);
    if (res.user?.name) localStorage.setItem("userName", res.user.name);
    localStorage.removeItem("userAvatar");
    sessionStorage.setItem("dr_show_first_login_splash", JSON.stringify({ name: res.user?.name || pendingPayload.name }));

    showToast("Email verified! Launching your dashboard...", "success");
    setTimeout(() => {
      window.location.href = "/dashboard";
    }, 900);
  } catch (err) {
    if (overlay) overlay.style.display = "none";
    showToast(err.message || "Invalid verification code", "error");
    verifyOtpBtn.disabled = false;
    verifyOtpBtn.innerText = originalText;
  }
});

// Resend OTP
resendOtpBtn.addEventListener("click", async () => {
  if (!pendingPayload || resendOtpBtn.disabled) return;
  try {
    resendOtpBtn.disabled = true;
    const res = await apiRequest("/auth/signup/send-otp", "POST", pendingPayload);
    clearOtpInputs();
    otpDigits[0]?.focus();
    showToast(res.message || "New code sent!", "success");
    startResendCooldown(res.resendCooldownSeconds || 60);
  } catch (err) {
    showToast(err.message || "Could not resend code", "error");
    startResendCooldown(10);
  }
});

// Back to Edit Email
changeEmailBtn.addEventListener("click", () => {
  showSignupForm();
  document.getElementById("email")?.focus();
});

/* ===============================
   GOOGLE CONTINUE HANDLER (SIGN UP)
================================ */
window.handleCredentialResponse = async function (response) {
  try {
    const res = await apiRequest("/auth/google", "POST", {
      token: response.credential
    });

    localStorage.setItem("token", res.token);
    if (res.user && res.user.avatar) {
      localStorage.setItem("userAvatar", res.user.avatar);
    } else {
      localStorage.removeItem("userAvatar");
    }
    if (res.user && res.user.name) {
      localStorage.setItem("userName", res.user.name);
    }
    if (res.user && res.user.onboarding && res.user.onboarding.completed === false) {
      sessionStorage.setItem("dr_show_first_login_splash", JSON.stringify({ name: res.user.name || "" }));
    }

    showToast("Account ready! Redirecting...", "success");
    setTimeout(() => {
      window.location.href = "/dashboard";
    }, 900);
  } catch (err) {
    showToast(err.message || "Google sign-up failed", "error");
  }
};
