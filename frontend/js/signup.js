import { apiRequest, showToast } from "./api.js";

const form = document.getElementById("signupForm");

form.addEventListener("submit", async (e) => {
  e.preventDefault();

  const name = document.getElementById("name").value;
  const email = document.getElementById("email").value;
  const password = document.getElementById("password").value;
  const btn = document.getElementById("signupBtn");
  const originalText = btn.innerText;

  // Ensure overlay is visible
  const overlay = document.getElementById('validation-overlay');
  if (overlay) overlay.style.display = 'flex';

  const MIN_DELAY = 3000; // 3 seconds minimum
  const startTime = Date.now();

  try {
    btn.disabled = true;

    await apiRequest("/auth/register", "POST", {
      name,
      email,
      password
    });

    // Wait for minimum delay
    const elapsed = Date.now() - startTime;
    if (elapsed < MIN_DELAY) {
      await new Promise(resolve => setTimeout(resolve, MIN_DELAY - elapsed));
    }

    showToast("Registration successful. Redirecting...", "success");
    setTimeout(() => {
      window.location.href = "login.html";
    }, 1000);
  } catch (err) {
    // Also wait on error for consistent experience
    const elapsed = Date.now() - startTime;
    if (elapsed < MIN_DELAY) {
      await new Promise(resolve => setTimeout(resolve, MIN_DELAY - elapsed));
    }

    if (overlay) overlay.style.display = 'none';
    showToast(err.message, "error");
    btn.disabled = false;
    btn.innerText = originalText;
  }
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
