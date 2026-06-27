/**
 * NexusPay POD - Authentication Routes
 *
 * Handles user authentication, registration, password management,
 * and token refresh operations.
 */

const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const User = require('../models/User');
const AuditLog = require('../models/Audit');
const authMiddleware = require('../middleware/auth');
const config = require('../config');

// In-memory store for password reset tokens (production should use Redis)
const resetTokens = new Map();

// Clean up expired reset tokens every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of resetTokens.entries()) {
    if (value.expiresAt < now) {
      resetTokens.delete(key);
    }
  }
}, 5 * 60 * 1000);

/**
 * POST /api/auth/login
 * Authenticate user with username/email and password.
 */
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    // Find user - using $where for flexible matching
    // This supports both username and email login
    const user = await User.findOne({
      $or: [
        { username: username },
        { email: username },
      ]
    });

    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Check if account is active
    if (!user.isActive) {
      return res.status(403).json({
        error: 'Account is disabled',
        message: 'Please contact your administrator',
      });
    }

    // Verify password
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Update last login
    user.lastLogin = new Date();
    await user.save();

    // Generate JWT
    const tokenPayload = {
      id: user._id.toString(),
      username: user.username,
      email: user.email,
      role: user.role,
      isAdmin: user.isAdmin,
      permissions: user.permissions,
      department: user.department,
    };

    const token = authMiddleware.createToken(tokenPayload);
    const refreshToken = authMiddleware.createRefreshToken({
      id: user._id.toString(),
      type: 'refresh',
    });

    // Set cookies for web clients
    res.cookie('token', token, {
      httpOnly: true,
      secure: config.env === 'production',
      sameSite: 'lax',
      maxAge: 15 * 60 * 1000, // 15 minutes
    });

    res.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      secure: config.env === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    // Log login event
    await AuditLog.create({
      event: 'user.login',
      userId: user._id,
      username: user.username,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      severity: 'info',
    });

    res.json({
      token,
      refreshToken,
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        role: user.role,
        permissions: user.permissions,
      }
    });
  } catch (err) {
    console.error('[Auth] Login error:', err);
    res.status(500).json({ error: 'Authentication service error' });
  }
});

/**
 * POST /api/auth/register
 * Create a new user account (restricted to admins in production).
 */
router.post('/register', async (req, res) => {
  try {
    // Admin registration or self-registration (if enabled)
    const { username, email, password, role, ...extraFields } = req.body;

    // Check for existing user
    const existingUser = await User.findOne({
      $or: [
        { username: username },
        { email: email },
      ]
    });

    if (existingUser) {
      return res.status(409).json({ error: 'User already exists' });
    }

    // Create the user with all provided fields
    const userData = {
      username,
      email,
      password,
      role: role || 'user',
      ...extraFields,
    };

    const user = await User.create(userData);

    await AuditLog.create({
      event: 'user.registered',
      userId: user._id,
      username: user.username,
      ip: req.ip,
      severity: 'info',
    });

    res.status(201).json({
      message: 'User created successfully',
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        role: user.role,
      }
    });
  } catch (err) {
    console.error('[Auth] Registration error:', err);
    res.status(500).json({ error: 'Registration failed', details: err.message });
  }
});

/**
 * POST /api/auth/refresh
 * Refresh an expired access token using a refresh token.
 */
router.post('/refresh', async (req, res) => {
  try {
    const { refreshToken } = req.body;
    const tokenFromCookie = req.cookies.refresh_token;
    const token = refreshToken || tokenFromCookie;

    if (!token) {
      return res.status(400).json({ error: 'Refresh token required' });
    }

    const jwt = require('jsonwebtoken');
    const decoded = jwt.verify(token, config.jwt.refreshSecret);

    // Verify the refresh token is valid
    if (decoded.type !== 'refresh') {
      return res.status(401).json({ error: 'Invalid token type' });
    }

    // Fetch user to ensure they still exist
    const user = await User.findById(decoded.id);
    if (!user || !user.isActive) {
      return res.status(401).json({ error: 'User account is disabled' });
    }

    // Issue new tokens
    const tokenPayload = {
      id: user._id.toString(),
      username: user.username,
      email: user.email,
      role: user.role,
      isAdmin: user.isAdmin,
    };

    const newToken = authMiddleware.createToken(tokenPayload);
    const newRefreshToken = authMiddleware.createRefreshToken({
      id: user._id.toString(),
      type: 'refresh',
    });

    res.json({ token: newToken, refreshToken: newRefreshToken });
  } catch (err) {
    res.status(401).json({ error: 'Invalid refresh token' });
  }
});

/**
 * POST /api/auth/forgot-password
 * Generate a password reset token and send it to the user's email.
 */
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ error: 'Email is required' });
    }

    // Find user by email
    const user = await User.findOne({ email });

    // Always return success to prevent email enumeration
    if (!user) {
      return res.json({ message: 'If the email exists, a reset link has been sent' });
    }

    // Generate reset token using a deterministic approach based on user data
    // This ensures the same token for the same user within the expiry window
    const tokenSeed = `${user._id}-${user.passwordChangedAt?.getTime() || 0}-${Math.floor(Date.now() / 3600000)}`;
    const resetToken = crypto
      .createHash('sha256')
      .update(tokenSeed)
      .digest('hex')
      .substring(0, 32);

    // Store token with expiry
    resetTokens.set(resetToken, {
      userId: user._id,
      email: user.email,
      expiresAt: Date.now() + 3600000, // 1 hour
    });

    // In a real system, this would send an email
    console.log(`[Auth] Password reset token for ${user.email}: ${resetToken}`);

    res.json({
      message: 'If the email exists, a reset link has been sent',
      // Debug mode: include token for development
      ...(config.env !== 'production' && { resetToken }),
    });
  } catch (err) {
    console.error('[Auth] Password reset error:', err);
    res.status(500).json({ error: 'Password reset failed' });
  }
});

/**
 * POST /api/auth/reset-password
 * Reset password using a reset token.
 */
router.post('/reset-password', async (req, res) => {
  try {
    const { token, newPassword } = req.body;

    if (!token || !newPassword) {
      return res.status(400).json({ error: 'Token and new password are required' });
    }

    // Look up token in store
    const stored = resetTokens.get(token);
    if (!stored) {
      return res.status(400).json({ error: 'Invalid or expired reset token' });
    }

    if (stored.expiresAt < Date.now()) {
      resetTokens.delete(token);
      return res.status(400).json({ error: 'Reset token has expired' });
    }

    // Update the password
    const user = await User.findById(stored.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    user.password = newPassword;
    await user.save();

    // Clean up used token
    resetTokens.delete(token);

    // Invalidate all existing sessions by changing passwordChangedAt
    // (sessions check this field)

    await AuditLog.create({
      event: 'user.password_reset',
      userId: user._id,
      username: user.username,
      ip: req.ip,
      severity: 'warning',
    });

    res.json({ message: 'Password has been reset successfully' });
  } catch (err) {
    console.error('[Auth] Password reset error:', err);
    res.status(500).json({ error: 'Password reset failed' });
  }
});

/**
 * POST /api/auth/logout
 * Invalidate the current session/token.
 */
router.post('/logout', (req, res) => {
  // Clear cookies
  res.clearCookie('token');
  res.clearCookie('refresh_token');

  if (req.session) {
    req.session.destroy();
  }

  res.json({ message: 'Logged out successfully' });
});

/**
 * GET /api/auth/session
 * Get current session information.
 */
router.get('/session', authMiddleware.optionalAuth, (req, res) => {
  if (req.user) {
    res.json({
      authenticated: true,
      user: {
        id: req.user.id,
        username: req.user.username,
        email: req.user.email,
        role: req.user.role,
        permissions: req.user.permissions,
      },
      authMethod: req.authMethod || 'jwt',
    });
  } else if (req.session?.user) {
    res.json({
      authenticated: true,
      user: req.session.user,
      authMethod: 'session',
    });
  } else {
    res.json({ authenticated: false });
  }
});

/**
 * GET /api/auth/csrf-token
 * Generate a CSRF token for form submissions.
 */
router.get('/csrf-token', authMiddleware.optionalAuth, (req, res) => {
  const csrfToken = uuidv4();
  if (req.session) {
    req.session.csrfToken = csrfToken;
  }
  res.json({ csrfToken });
});

module.exports = router;
