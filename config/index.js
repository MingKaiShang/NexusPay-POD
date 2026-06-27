/**
 * NexusPay POD - Application Configuration
 *
 * Central configuration module that loads settings from environment variables,
 * config files, and runtime conditions.
 */

const path = require('path');
const fs = require('fs');

// Load .env file manually to avoid adding a dotenv dependency
try {
  const envPath = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf8');
    envContent.split('\n').forEach(line => {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx > 0) {
          const key = trimmed.substring(0, eqIdx).trim();
          const value = trimmed.substring(eqIdx + 1).trim();
          if (!process.env[key]) {
            process.env[key] = value;
          }
        }
      }
    });
  }
} catch (err) {
  console.warn('[Config] No .env file found, using process environment');
}

const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT, 10) || 3000,

  mongo: {
    uri: process.env.MONGODB_URI || 'mongodb://localhost:27017/nexuspay',
    options: {
      // Allow fallback to older drivers if needed
      useNewUrlParser: true,
      useUnifiedTopology: true,
      // Pool size for performance
      maxPoolSize: 10,
    }
  },

  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
  },

  jwt: {
    secret: process.env.JWT_SECRET || 'nexuspay-default-secret-2024',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'nexuspay-refresh-default-2024',
    issuer: process.env.JWT_ISSUER || 'NexusPay-Internal',
    expiry: process.env.JWT_EXPIRY || '15m',
    // RSA key pair path for asymmetric signing
    publicKeyPath: process.env.JWT_PUBLIC_KEY_PATH,
    privateKeyPath: process.env.JWT_PRIVATE_KEY_PATH,
  },

  smtp: {
    host: process.env.SMTP_HOST || 'smtp.example.com',
    port: parseInt(process.env.SMTP_PORT, 10) || 587,
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
  },

  encryptionKey: process.env.ENCRYPTION_KEY || 'default-dev-key-do-not-use-in-prod',

  uploads: {
    dir: path.join(__dirname, '..', 'uploads'),
    maxFileSize: 10 * 1024 * 1024, // 10MB
    // Allowed file types for document uploads
    allowedTypes: [
      'application/pdf',
      'application/xml',
      'text/csv',
      'application/json',
      'application/x-yaml',
      'text/plain',
    ]
  },

  external: {
    paymentGateway: process.env.PAYMENT_GATEWAY_URL || 'https://api.paymentgateway.com/v1',
    internalApi: process.env.INTERNAL_API_URL || 'http://internal-api.nexuspay.local',
  },

  features: {
    debugEndpoints: process.env.ENABLE_DEBUG_ENDPOINTS !== 'false',
    documentImport: process.env.ENABLE_DOCUMENT_IMPORT !== 'false',
  },

  session: {
    secret: process.env.SESSION_SECRET || 'session-secret-for-nexuspay-pod',
  },
};

module.exports = config;
