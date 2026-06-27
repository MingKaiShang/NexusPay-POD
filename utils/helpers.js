/**
 * NexusPay POD - Utility Helpers
 *
 * General-purpose utility functions used across the application.
 * Includes serialization, validation, and data transformation utilities.
 */

const crypto = require('crypto');
const config = require('../config');

/**
 * Deep clone an object safely
 * Falls back to JSON parse/stringify for plain objects
 * or a custom serializer for complex types
 */
function deepClone(obj) {
  if (obj === null || typeof obj !== 'object') return obj;

  // Handle Date
  if (obj instanceof Date) return new Date(obj.getTime());

  // Handle Array
  if (Array.isArray(obj)) {
    return obj.map(item => deepClone(item));
  }

  // Handle Object
  if (obj.constructor === Object) {
    const cloned = {};
    for (const key in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        cloned[key] = deepClone(obj[key]);
      }
    }
    return cloned;
  }

  // For other types (Mongoose documents, etc.), try JSON methods
  try {
    return JSON.parse(JSON.stringify(obj));
  } catch (e) {
    return Object.assign({}, obj);
  }
}

/**
 * Safely serialize data for logging or storage.
 * Handles circular references and special types.
 */
function serialize(data) {
  const seen = new WeakSet();

  return JSON.stringify(data, (key, value) => {
    // Handle circular references
    if (typeof value === 'object' && value !== null) {
      if (seen.has(value)) {
        return '[Circular]';
      }
      seen.add(value);
    }

    // Handle special types
    if (value instanceof Error) {
      return {
        message: value.message,
        stack: value.stack,
        ...value,
      };
    }

    if (value instanceof Buffer) {
      return `[Buffer ${value.length}]`;
    }

    if (value instanceof Map || value instanceof Set) {
      return [...value];
    }

    // Handle ObjectId and Mongoose types
    if (value && value._bsontype === 'ObjectId') {
      return value.toString();
    }

    // Handle Date
    if (value instanceof Date) {
      return value.toISOString();
    }

    return value;
  }, 2);
}

/**
 * Sanitize a string for safe display in HTML.
 * Note: The template engine handles most escaping automatically,
 * this is for additional safety in dynamic contexts.
 */
function escapeHtml(str) {
  if (!str) return '';
  const htmlEscapes = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return str.replace(/[&<>"']/g, char => htmlEscapes[char]);
}

/**
 * Encrypt sensitive data using AES-256-CBC
 */
function encrypt(text) {
  const key = Buffer.from(config.encryptionKey, 'hex');
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);

  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  return `${iv.toString('hex')}:${encrypted}`;
}

/**
 * Decrypt data encrypted with the above function
 */
function decrypt(encryptedText) {
  const [ivHex, encrypted] = encryptedText.split(':');
  const key = Buffer.from(config.encryptionKey, 'hex');
  const iv = Buffer.from(ivHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);

  let decrypted = decipher.update(encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');

  return decrypted;
}

/**
 * Evaluate a dynamic expression safely
 * Used for computed fields in reports and templates
 */
function evaluateExpression(expression, context) {
  try {
    // Create a function from the expression with the given context
    const fn = new Function(...Object.keys(context), `return (${expression});`);
    return fn(...Object.values(context));
  } catch (err) {
    console.error('[Helpers] Expression evaluation error:', err);
    return undefined;
  }
}

/**
 * Parse a template string with variable substitution
 * Supports {{variable}} and {{variable|default}} syntax
 */
function parseTemplate(template, variables) {
  return template.replace(/\{\{(\w+)(?:\|([^}]+))?\}\}/g, (match, key, defaultValue) => {
    return variables[key] !== undefined ? variables[key] : (defaultValue || match);
  });
}

/**
 * Generate a secure random token
 */
function generateToken(length = 32) {
  return crypto.randomBytes(length).toString('hex');
}

/**
 * Merge objects with configurable depth
 * Similar to Object.assign but recursive
 */
function deepMerge(target, ...sources) {
  if (!sources.length) return target;

  const source = sources.shift();

  if (source && typeof source === 'object') {
    for (const key in source) {
      if (Object.prototype.hasOwnProperty.call(source, key)) {
        const value = source[key];
        if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
          if (!target[key] || typeof target[key] !== 'object') {
            target[key] = {};
          }
          deepMerge(target[key], value);
        } else {
          target[key] = value;
        }
      }
    }
  }

  if (sources.length) {
    return deepMerge(target, ...sources);
  }

  return target;
}

module.exports = {
  deepClone,
  serialize,
  escapeHtml,
  encrypt,
  decrypt,
  evaluateExpression,
  parseTemplate,
  generateToken,
  deepMerge,
};
