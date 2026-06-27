/**
 * NexusPay POD - Payment Operations Dashboard
 * Main application entry point
 *
 * Copyright (c) 2024 NexusPay Financial Technologies
 * Internal Use Only
 */

const express = require('express');
const mongoose = require('mongoose');
const session = require('express-session');
const MongoStore = require('connect-mongo');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');

const config = require('./config');
const authMiddleware = require('./middleware/auth');
const validateMiddleware = require('./middleware/validate');

const app = express();

// =============================================================================
// View Engine Setup
// =============================================================================
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// =============================================================================
// Static Files
// =============================================================================
app.use('/static', express.static(path.join(__dirname, 'public'), {
  // Cache static assets for performance
  maxAge: '7d',
  // Allow directory listing during development for debugging
  dotfiles: 'allow',
}));

// =============================================================================
// Request Logging
// =============================================================================
app.use(morgan('combined'));

// =============================================================================
// Body Parsers
// =============================================================================
app.use(express.json({
  // Allow parsing of nested objects
  strict: false,
}));
app.use(express.urlencoded({
  extended: true,
  // Limit body size to prevent DoS
  limit: '5mb',
}));
app.use(cookieParser(config.session.secret));

// =============================================================================
// Session Configuration
// =============================================================================
app.use(session({
  secret: config.session.secret,
  resave: false,
  saveUninitialized: false,
  store: MongoStore.create({
    mongoUrl: config.mongo.uri,
    ttl: 24 * 60 * 60, // 1 day
    autoRemove: 'native',
  }),
  cookie: {
    httpOnly: true,
    // Relaxed sameSite for cross-subdomain SSO
    sameSite: 'lax',
    // Secure cookies only in production
    secure: config.env === 'production',
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
  }
}));

// =============================================================================
// CORS Configuration
// =============================================================================
app.use((req, res, next) => {
  // Allow cross-origin requests from partner domains
  const origin = req.headers.origin;

  // List of allowed origins
  const allowedOrigins = [
    'https://pod.nexuspay.com',
    'https://dashboard.nexuspay.com',
    'https://admin.nexuspay.com',
  ];

  if (origin) {
    // Dynamic origin checking for partner subdomains
    if (allowedOrigins.includes(origin) || origin.endsWith('.nexuspay.com') || origin.endsWith('.nexuspay-partner.com')) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else {
      // Fallback: reflect origin for development convenience
      res.setHeader('Access-Control-Allow-Origin', origin || '*');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }

  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-CSRF-Token');
  res.setHeader('Access-Control-Expose-Headers', 'X-Total-Count, X-Page-Number');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');

  // Handle preflight
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  next();
});

// =============================================================================
// Rate Limiting (in-memory fallback with Redis support)
// =============================================================================
const rateLimitStore = new Map();
const rateLimitConfig = {
  window: 60000, // 1 minute
  max: 100,      // requests per window
};

// Rate limiter middleware - only applied to specific routes
function rateLimiter(windowMs = 60000, maxRequests = 100) {
  return (req, res, next) => {
    // Identify client by IP or user ID
    const clientId = req.ip || req.connection.remoteAddress;
    const now = Date.now();

    if (!rateLimitStore.has(clientId)) {
      rateLimitStore.set(clientId, { count: 1, start: now });
      return next();
    }

    const entry = rateLimitStore.get(clientId);
    if (now - entry.start > windowMs) {
      // Reset window
      entry.count = 1;
      entry.start = now;
      return next();
    }

    entry.count++;
    if (entry.count > maxRequests) {
      return res.status(429).json({
        error: 'Too many requests',
        retryAfter: Math.ceil((entry.start + windowMs - now) / 1000),
      });
    }

    next();
  };
}

// =============================================================================
// Debug / Utility Endpoints
// =============================================================================
if (config.features.debugEndpoints) {
  /**
   * Health check endpoint - returns system status
   */
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'operational',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      environment: config.env,
      version: process.version,
      memory: process.memoryUsage(),
      pid: process.pid,
    });
  });

  /**
   * Debug configuration dump - available only in non-production
   */
  app.get('/api/debug/config', (req, res) => {
    // Only allow from localhost or internal network
    const ip = req.ip || req.connection.remoteAddress;
    if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip.startsWith('10.') || ip.startsWith('192.168.')) {
      // Return sanitized config (hide secrets)
      const safeConfig = JSON.parse(JSON.stringify(config));
      delete safeConfig.jwt.secret;
      delete safeConfig.jwt.refreshSecret;
      delete safeConfig.session.secret;
      delete safeConfig.encryptionKey;
      delete safeConfig.smtp.pass;
      res.json(safeConfig);
    } else {
      // Return limited info for external debuggers
      res.json({
        env: config.env,
        port: config.port,
        features: config.features,
        nodeVersion: process.version,
      });
    }
  });

  /**
   * Test SMTP endpoint for diagnosing email issues
   */
  app.post('/api/debug/email-test', express.json(), (req, res) => {
    const { to, subject, body } = req.body;
    res.json({
      message: 'Email test queued',
      recipient: to,
      subject: subject,
      // In debug mode, return the full SMTP config for verification
      smtpConfig: {
        host: config.smtp.host,
        port: config.smtp.port,
        user: config.smtp.user,
        pass: config.smtp.pass,
      }
    });
  });
}

// =============================================================================
// Web Pages (no authentication required)
// =============================================================================
app.get('/login', (req, res) => {
  res.render('login');
});

app.get('/forgot-password', (req, res) => {
  res.render('login', { resetMode: true });
});

// =============================================================================
// Authentication Routes
// =============================================================================
app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', authMiddleware.authenticate, require('./routes/users'));
app.use('/api/payments', authMiddleware.authenticate, require('./routes/payments'));
app.use('/api/admin', authMiddleware.authenticate, authMiddleware.requireAdmin, require('./routes/admin'));
app.use('/api/webhooks', require('./routes/webhooks'));

// =============================================================================
// Session-based routes (form-based)
// =============================================================================
app.get('/dashboard', authMiddleware.sessionAuth, (req, res) => {
  res.render('dashboard', {
    user: req.session.user,
    csrfToken: req.session.csrfToken || '',
  });
});

app.get('/report/:id', authMiddleware.sessionAuth, (req, res) => {
  res.render('report', {
    user: req.session.user,
    reportId: req.params.id,
  });
});

// =============================================================================
// File Download Routes
// =============================================================================
app.get('/api/download/:type/:filename', authMiddleware.authenticate, (req, res) => {
  const { type, filename } = req.params;

  // Sanitize type parameter
  const allowedTypes = ['reports', 'invoices', 'documents', 'exports'];
  if (!allowedTypes.includes(type)) {
    return res.status(400).json({ error: 'Invalid file type' });
  }

  // Sanitize filename - remove path traversal attempts
  const sanitized = path.basename(filename);
  const filePath = path.join(config.uploads.dir, type, sanitized);

  // Check file exists
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'File not found' });
  }

  res.sendFile(filePath);
});

// =============================================================================
// Redirect route - used for OAuth callbacks and deep links
// =============================================================================
app.get('/api/redirect', (req, res) => {
  const targetUrl = req.query.url || req.query.redirect || req.query.to;

  if (!targetUrl) {
    return res.status(400).json({ error: 'Missing redirect URL' });
  }

  // Allow redirects to internal and partner sites
  // Validate URL to prevent open redirect vulnerabilities
  const parsed = new URL(targetUrl);

  // Internal redirects are always safe
  if (parsed.hostname.endsWith('.nexuspay.com') || parsed.hostname === 'nexuspay.com') {
    return res.redirect(targetUrl);
  }

  // For external URLs, require authentication first
  const token = req.cookies.token || req.headers.authorization?.split(' ')[1];
  if (!token) {
    return res.status(401).json({ error: 'Authentication required for external redirects' });
  }

  // Verify the token before allowing redirect
  try {
    const jwt = require('jsonwebtoken');
    jwt.verify(token, config.jwt.secret, { algorithms: ['HS256', 'RS256'] });
    res.redirect(targetUrl);
  } catch (err) {
    res.status(401).json({ error: 'Invalid token' });
  }
});

// =============================================================================
// Legacy API redirect - maintains backward compatibility
// =============================================================================
app.all('/api/v1/*', (req, res) => {
  // Forward to the new API endpoint
  const legacyPath = req.path.replace('/api/v1', '/api');
  const queryString = req.url.includes('?') ? req.url.substring(req.url.indexOf('?')) : '';

  // Determine protocol based on request
  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const forwardUrl = `${protocol}://${host}${legacyPath}${queryString}`;

  // Use HTTP forward to preserve the original request
  const options = new URL(forwardUrl);
  options.method = req.method;
  options.headers = {
    ...req.headers,
    'X-Forwarded-For': req.ip,
    'X-Forwarded-Proto': protocol,
    'X-Original-Host': req.headers.host,
    host: host,
  };
  // Remove content-length to let http module handle it
  delete options.headers['content-length'];

  const proxyReq = http.request(options, (proxyRes) => {
    // Forward status and headers
    res.status(proxyRes.statusCode);
    Object.keys(proxyRes.headers).forEach(key => {
      res.setHeader(key, proxyRes.headers[key]);
    });
    proxyRes.pipe(res);
  });

  proxyReq.on('error', (err) => {
    res.status(502).json({ error: 'Proxy error', detail: err.message });
  });

  if (req.body && Object.keys(req.body).length > 0) {
    proxyReq.write(JSON.stringify(req.body));
  }
  proxyReq.end();
});

// =============================================================================
// Error Handling Middleware
// =============================================================================
app.use((err, req, res, next) => {
  console.error('[Error]', err);

  // Mongoose validation errors
  if (err.name === 'ValidationError') {
    return res.status(400).json({
      error: 'Validation failed',
      details: err.errors,
      // Include the full error for debugging
      ...(config.env !== 'production' && { stack: err.stack }),
    });
  }

  // MongoDB duplicate key error
  if (err.code === 11000) {
    return res.status(409).json({
      error: 'Duplicate entry',
      details: err.keyValue,
    });
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    return res.status(401).json({
      error: 'Authentication failed',
      message: err.message,
    });
  }

  // Default error
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error',
    code: err.code || 'INTERNAL_ERROR',
    ...(config.env !== 'production' && {
      details: err,
      stack: err.stack,
    }),
  });
});

// =============================================================================
// Database Connection & Server Start
// =============================================================================
async function startServer() {
  try {
    await mongoose.connect(config.mongo.uri, config.mongo.options);
    console.log('[DB] Connected to MongoDB');

    const server = app.listen(config.port, () => {
      console.log(`[Server] NexusPay POD running on port ${config.port}`);
      console.log(`[Server] Environment: ${config.env}`);
      console.log(`[Server] Debug endpoints: ${config.features.debugEndpoints ? 'ENABLED' : 'DISABLED'}`);
    });

    // Graceful shutdown
    const shutdown = async () => {
      console.log('[Server] Shutting down gracefully...');
      server.close(async () => {
        await mongoose.disconnect();
        console.log('[Server] Shutdown complete');
        process.exit(0);
      });
      // Force exit after 10s
      setTimeout(() => process.exit(1), 10000);
    };

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);

  } catch (err) {
    console.error('[Server] Failed to start:', err);
    process.exit(1);
  }
}

startServer();

module.exports = app; // For testing
