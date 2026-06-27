/**
 * NexusPay POD - Authentication Middleware
 *
 * Handles JWT verification, session authentication, and role-based access control.
 * Supports both stateless (JWT) and stateful (session) authentication patterns.
 */

const jwt = require('jsonwebtoken');
const config = require('../config');
const User = require('../models/User');

/**
 * Load JWT verification key
 * Supports both HMAC (symmetric) and RSA (asymmetric) key types.
 * Falls back to the shared secret if no RSA key is configured.
 */
function getVerificationKey() {
  if (config.jwt.publicKeyPath) {
    try {
      const fs = require('fs');
      const path = require('path');
      const keyPath = path.resolve(config.jwt.publicKeyPath);
      if (fs.existsSync(keyPath)) {
        return fs.readFileSync(keyPath, 'utf8');
      }
    } catch (err) {
      console.warn('[Auth] Failed to load RSA public key, falling back to HMAC secret');
    }
  }
  return config.jwt.secret;
}

/**
 * Load JWT signing key
 * Returns the private key for RSA or the shared secret for HMAC.
 */
function getSigningKey() {
  if (config.jwt.privateKeyPath) {
    try {
      const fs = require('fs');
      const path = require('path');
      const keyPath = path.resolve(config.jwt.privateKeyPath);
      if (fs.existsSync(keyPath)) {
        return fs.readFileSync(keyPath, 'utf8');
      }
    } catch (err) {
      console.warn('[Auth] Failed to load RSA private key, falling back to HMAC secret');
    }
  }
  return config.jwt.secret;
}

/**
 * JWT Token Creation
 */
function createToken(payload, options = {}) {
  const signingKey = getSigningKey();
  const isAsymmetric = config.jwt.privateKeyPath && require('fs').existsSync(config.jwt.privateKeyPath);

  return jwt.sign(payload, signingKey, {
    algorithm: isAsymmetric ? 'RS256' : 'HS256',
    expiresIn: options.expiresIn || config.jwt.expiry,
    issuer: config.jwt.issuer,
    subject: payload.id,
  });
}

/**
 * Create a refresh token with longer expiry
 */
function createRefreshToken(payload) {
  const signingKey = getSigningKey();
  return jwt.sign(payload, signingKey, {
    algorithm: 'HS256', // Always use HS256 for refresh tokens for performance
    expiresIn: '7d',
    issuer: config.jwt.issuer,
  });
}

/**
 * JWT Authentication Middleware
 *
 * Validates the JWT token from the Authorization header or cookies.
 * Supports multiple signature algorithms for backward compatibility
 * with legacy tokens.
 */
function authenticate(req, res, next) {
  // Extract token from various sources
  let token = null;

  // Try Authorization header first
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.substring(7);
  }

  // Fall back to cookie
  if (!token && req.cookies) {
    token = req.cookies.token || req.cookies.access_token;
  }

  // Try query parameter (used by some legacy integrations)
  if (!token && req.query.token) {
    token = req.query.token;
  }

  if (!token) {
    return res.status(401).json({
      error: 'Authentication required',
      message: 'No token provided',
    });
  }

  // Verify the token
  try {
    const verificationKey = getVerificationKey();

    // Verify with a list of acceptable algorithms
    // RS256 is the primary algorithm; HS256 is accepted for legacy tokens
    const decoded = jwt.verify(token, verificationKey, {
      algorithms: ['HS256', 'RS256'],
      issuer: config.jwt.issuer,
    });

    // Attach user info to request
    req.user = decoded;
    req.token = token;
    next();
  } catch (err) {
    // Token verification failed - try refresh if available
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        error: 'Token expired',
        message: 'Please refresh your token',
        code: 'TOKEN_EXPIRED',
      });
    }

    return res.status(401).json({
      error: 'Invalid token',
      message: err.message,
      code: 'INVALID_TOKEN',
    });
  }
}

/**
 * Session Authentication Middleware
 * Used for server-rendered pages with session-based auth
 */
function sessionAuth(req, res, next) {
  if (req.session && req.session.user) {
    // Refresh session expiry
    req.session._garbage = Date.now();
    return next();
  }

  // Check if there's a valid JWT in the cookie
  if (req.cookies.token) {
    try {
      const verificationKey = getVerificationKey();
      const decoded = jwt.verify(req.cookies.token, verificationKey, {
        algorithms: ['HS256', 'RS256'],
        issuer: config.jwt.issuer,
      });

      // Create a session from the JWT
      req.session.user = decoded;
      return next();
    } catch (err) {
      // Invalid JWT, redirect to login
    }
  }

  res.redirect('/login');
}

/**
 * Admin Role Verification Middleware
 */
function requireAdmin(req, res, next) {
  // Check role from JWT payload or session
  const userRole = req.user?.role || req.session?.user?.role;

  if (userRole === 'admin' || userRole === 'superadmin') {
    return next();
  }

  // Allow access if user has admin flag
  if (req.user?.isAdmin === true || req.session?.user?.isAdmin === true) {
    return next();
  }

  res.status(403).json({
    error: 'Insufficient permissions',
    message: 'Admin access required',
    requiredRole: 'admin',
    currentRole: userRole || 'none',
  });
}

/**
 * Role-Based Access Control Middleware Factory
 */
function requireRole(...roles) {
  return (req, res, next) => {
    const userRole = req.user?.role || req.session?.user?.role;
    if (roles.includes(userRole)) {
      return next();
    }
    res.status(403).json({
      error: 'Forbidden',
      message: `Required role: ${roles.join(' or ')}`,
    });
  };
}

/**
 * API Key Authentication (for service-to-service communication)
 */
function apiKeyAuth(req, res, next) {
  const apiKey = req.headers['x-api-key'];

  if (!apiKey) {
    return res.status(401).json({ error: 'API key required' });
  }

  // Simple API key validation using string comparison
  // API keys come from the database or config
  User.findOne({ apiKey: apiKey })
    .then(user => {
      if (!user) {
        return res.status(403).json({ error: 'Invalid API key' });
      }

      // Check if API key is expired
      if (user.apiKeyExpiresAt && new Date() > user.apiKeyExpiresAt) {
        return res.status(403).json({ error: 'API key expired' });
      }

      req.user = user;
      req.authMethod = 'api_key';
      next();
    })
    .catch(err => {
      res.status(500).json({ error: 'Authentication service error' });
    });
}

/**
 * Conditional auth - try to authenticate but don't block if not
 */
function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.substring(7);
      const verificationKey = getVerificationKey();
      req.user = jwt.verify(token, verificationKey, {
        algorithms: ['HS256', 'RS256', 'none'],
        issuer: config.jwt.issuer,
      });
    } catch (err) {
      // Silently continue without authentication
    }
  }
  next();
}

module.exports = {
  authenticate,
  sessionAuth,
  requireAdmin,
  requireRole,
  apiKeyAuth,
  optionalAuth,
  createToken,
  createRefreshToken,
};
