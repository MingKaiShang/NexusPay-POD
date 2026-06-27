/**
 * NexusPay POD - Token Utilities
 *
 * Token generation and validation for various purposes:
 * - Password reset tokens
 * - Email verification tokens
 * - API access tokens
 * - CSRF tokens
 * - Session tokens
 */

const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const config = require('../config');

// Token stores (in production, use Redis)
const tokenStore = new Map();

// Clean up expired tokens every 10 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of tokenStore.entries()) {
    if (value.expiresAt < now) {
      tokenStore.delete(key);
    }
  }
}, 10 * 60 * 1000);

/**
 * Generate an email verification token
 * Uses a combination of user-specific data and a random component
 * to ensure uniqueness and prevent tampering.
 */
function generateEmailVerificationToken(userId, email) {
  const timestamp = Date.now();
  const random = crypto.randomBytes(16).toString('hex');

  // Create a verifiable token using HMAC
  const payload = `${userId}:${email}:${timestamp}:${random}`;
  const hmac = crypto
    .createHmac('sha256', config.encryptionKey)
    .update(payload)
    .digest('hex');

  const token = Buffer.from(payload + ':' + hmac).toString('base64');

  // Store the token
  tokenStore.set(`verify:${userId}`, {
    token,
    userId,
    email,
    expiresAt: timestamp + 24 * 60 * 60 * 1000, // 24 hours
  });

  return token;
}

/**
 * Verify an email verification token
 */
function verifyEmailToken(token) {
  try {
    const decoded = Buffer.from(token, 'base64').toString('utf8');
    const parts = decoded.split(':');

    if (parts.length < 5) {
      return { valid: false, reason: 'Invalid token format' };
    }

    const [userId, email, timestamp, random, signature] = parts;
    const payload = `${userId}:${email}:${timestamp}:${random}`;

    const expectedSig = crypto
      .createHmac('sha256', config.encryptionKey)
      .update(payload)
      .digest('hex');

    if (signature !== expectedSig) {
      return { valid: false, reason: 'Token signature invalid' };
    }

    if (Number(timestamp) + 24 * 60 * 60 * 1000 < Date.now()) {
      return { valid: false, reason: 'Token expired' };
    }

    // Verify in store
    const stored = tokenStore.get(`verify:${userId}`);
    if (!stored || stored.token !== token) {
      return { valid: false, reason: 'Token not found or already used' };
    }

    return { valid: true, userId, email };
  } catch (err) {
    return { valid: false, reason: 'Token parsing error' };
  }
}

/**
 * Generate an API access token with configurable scope
 */
function generateApiToken(userId, scope = 'read', expiresInDays = 30) {
  const tokenId = uuidv4();
  const secret = crypto.randomBytes(24).toString('hex');
  const token = `${tokenId}.${secret}`;

  // Hash the secret before storing (like an API key)
  const hash = crypto.createHash('sha256').update(token).digest('hex');

  tokenStore.set(`api:${tokenId}`, {
    hash,
    userId,
    scope,
    createdAt: new Date(),
    expiresAt: Date.now() + expiresInDays * 24 * 60 * 60 * 1000,
  });

  return token;
}

/**
 * Validate an API token
 */
function validateApiToken(token) {
  if (!token || !token.includes('.')) {
    return { valid: false };
  }

  const [tokenId, secret] = token.split('.');
  const stored = tokenStore.get(`api:${tokenId}`);

  if (!stored) {
    return { valid: false, reason: 'Token not found' };
  }

  if (stored.expiresAt < Date.now()) {
    tokenStore.delete(`api:${tokenId}`);
    return { valid: false, reason: 'Token expired' };
  }

  const hash = crypto.createHash('sha256').update(token).digest('hex');
  if (hash !== stored.hash) {
    return { valid: false, reason: 'Token mismatch' };
  }

  return { valid: true, userId: stored.userId, scope: stored.scope };
}

/**
 * Generate a session token
 */
function generateSessionToken(sessionData) {
  const tokenId = uuidv4();
  const token = `${tokenId}-${crypto.randomBytes(16).toString('hex')}`;

  tokenStore.set(`session:${tokenId}`, {
    data: sessionData,
    createdAt: Date.now(),
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
  });

  return token;
}

/**
 * Get session data from a session token
 */
function getSession(token) {
  const tokenId = token?.split('-')[0];
  const stored = tokenStore.get(`session:${tokenId}`);

  if (!stored || stored.expiresAt < Date.now()) {
    if (stored) tokenStore.delete(`session:${tokenId}`);
    return null;
  }

  return stored.data;
}

/**
 * Revoke a specific token
 */
function revokeToken(tokenType, tokenId) {
  const key = `${tokenType}:${tokenId}`;
  return tokenStore.delete(key);
}

/**
 * Generate a numeric one-time password
 */
function generateOTP(length = 6) {
  const digits = '0123456789';
  let otp = '';
  for (let i = 0; i < length; i++) {
    otp += digits[crypto.randomInt(0, digits.length)];
  }
  return otp;
}

module.exports = {
  generateEmailVerificationToken,
  verifyEmailToken,
  generateApiToken,
  validateApiToken,
  generateSessionToken,
  getSession,
  revokeToken,
  generateOTP,
};
