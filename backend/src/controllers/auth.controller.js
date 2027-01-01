const authService = require('../services/auth.service');
const { success } = require('../utils/response.util');
const { issueSession } = require('../utils/session.util');

// Legacy direct Register Route — disabled to prevent bypassing email OTP verification
exports.register = async (req, res) => {
  return res.status(410).json({
    success: false,
    message: 'Direct registration is disabled. Please sign up using email OTP verification.'
  });
};



// Upload Avatar Route
exports.uploadAvatar = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No image file provided' });
    }

    // Use Cloudinary URL directly from multer-storage-cloudinary
    const avatarUrl = req.file.path;

    // Update user in database
    await authService.updateUser(req.user.id, { avatar: avatarUrl });

    res.status(200).json({
      success: true,
      message: 'Avatar uploaded successfully',
      avatarUrl: avatarUrl
    });
  } catch (err) {
    next(err);
  }
};

// Login Route (supports Email or 10-digit Indian Mobile Number)
exports.login = async (req, res, next) => {
  try {
    const identifier = req.body.identifier ?? req.body.email ?? req.body.phoneNumber;
    const result = await authService.login(
      identifier,
      req.body.password
    );
    if (result && (result.requiresVerification || result.requiresEmailVerification || result.requiresPhoneVerification)) {
      return success(res, result, 'Verification code sent');
    }
    const { accessToken, expiresIn } = await issueSession(req, res, result.userDoc);
    success(res, {
      token: accessToken,
      expiresIn,
      user: result.user
    }, 'Login successful');
  } catch (err) {
    next(err);
  }
};

// Profile Route
exports.me = async (req, res, next) => {
  try {
    const user = await authService.getMe(req.user.id);
    success(res, user, 'User profile fetched');
  } catch (err) {
    next(err);
  }
};

// Update Profile Route
exports.updateProfile = async (req, res, next) => {
  try {
    const { phoneNumber, name } = req.body;
    let data = {};
    if (phoneNumber !== undefined) {
      // WhatsApp webhooks provide phone numbers as pure digit strings (e.g. 919876543210).
      // We strip out +, -, spaces, and parentheses to ensure a flawless match.
      data.phoneNumber = phoneNumber ? phoneNumber.replace(/\D/g, '') : '';
    }
    if (name && typeof name === 'string' && name.trim()) {
      data.name = name.trim();
    }

    // Only update if there are fields to update
    if (Object.keys(data).length > 0) {
      const user = await authService.updateUser(req.user.id, data);
      success(res, user, 'User profile updated');
    } else {
      res.status(400).json({ message: "No data provided to update" });
    }
  } catch (err) {
    next(err);
  }
};

// Update Onboarding Tour Status
exports.updateOnboarding = async (req, res, next) => {
  try {
    const status = req.body?.status === 'skipped' ? 'skipped' : 'completed';
    const onboarding = await authService.updateOnboarding(req.user.id, status);
    success(res, onboarding, `Onboarding ${status}`);
  } catch (err) {
    next(err);
  }
};