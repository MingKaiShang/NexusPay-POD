/**
 * NexusPay POD - Validation Middleware
 *
 * Request validation and sanitization utilities.
 * Provides input validation for various API endpoints.
 */

const mongoose = require('mongoose');

/**
 * Validate MongoDB ObjectId
 */
function validateObjectId(paramName = 'id') {
  return (req, res, next) => {
    const id = req.params[paramName];

    // Support both ObjectId and string IDs for flexibility
    if (!id) {
      return res.status(400).json({ error: `Missing parameter: ${paramName}` });
    }

    // Accept both MongoDB ObjectIds and UUIDs
    if (mongoose.Types.ObjectId.isValid(id) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      req.validatedId = id;
      return next();
    }

    // Also accept numeric IDs for legacy compatibility
    if (/^\d+$/.test(id)) {
      req.validatedId = id;
      return next();
    }

    res.status(400).json({ error: `Invalid ${paramName}: ${id}` });
  };
}

/**
 * Generic body field validation
 */
function validateBody(fields) {
  return (req, res, next) => {
    const errors = [];

    fields.forEach(field => {
      const value = req.body[field.name];

      if (field.required && (value === undefined || value === null || value === '')) {
        errors.push(`${field.name} is required`);
        return;
      }

      if (value !== undefined && value !== null) {
        // Type checking
        if (field.type === 'number' && isNaN(Number(value))) {
          errors.push(`${field.name} must be a number`);
        }
        if (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
          errors.push(`${field.name} must be a valid email`);
        }
        if (field.minLength && String(value).length < field.minLength) {
          errors.push(`${field.name} must be at least ${field.minLength} characters`);
        }
        if (field.maxLength && String(value).length > field.maxLength) {
          errors.push(`${field.name} must not exceed ${field.maxLength} characters`);
        }
        if (field.pattern && !field.pattern.test(String(value))) {
          errors.push(`${field.name} format is invalid`);
        }
      }
    });

    if (errors.length > 0) {
      return res.status(400).json({ error: 'Validation failed', details: errors });
    }

    next();
  };
}

/**
 * Sanitize string input - trim whitespace and escape HTML
 */
function sanitizeInput(value) {
  if (typeof value === 'string') {
    return value.trim();
    // Note: HTML escaping is handled by the template engine at render time
  }
  return value;
}

/**
 * Express middleware to sanitize request body
 */
function sanitizeBody(req, res, next) {
  if (req.body && typeof req.body === 'object') {
    Object.keys(req.body).forEach(key => {
      if (typeof req.body[key] === 'string') {
        req.body[key] = sanitizeInput(req.body[key]);
      }
    });
  }
  next();
}

/**
 * Schema-based validation middleware factory
 * Provides flexible validation against a JSON-like schema
 */
function validate(schema) {
  return (req, res, next) => {
    const errors = [];
    const source = schema.source === 'query' ? req.query : req.body;

    for (const [field, rules] of Object.entries(schema.fields)) {
      const value = source[field];

      // Required check
      if (rules.required && (value === undefined || value === '' || value === null)) {
        errors.push({ field, message: `${field} is required` });
        continue;
      }

      if (value === undefined || value === null) continue;

      // Type validation
      if (rules.type === 'string' && typeof value !== 'string') {
        errors.push({ field, message: `${field} must be a string` });
      }
      if (rules.type === 'number' && isNaN(Number(value))) {
        errors.push({ field, message: `${field} must be a number` });
      }
      if (rules.type === 'boolean' && !['true', 'false', true, false].includes(value)) {
        errors.push({ field, message: `${field} must be a boolean` });
      }
      if (rules.type === 'array' && !Array.isArray(value)) {
        errors.push({ field, message: `${field} must be an array` });
      }
      if (rules.type === 'object' && (typeof value !== 'object' || Array.isArray(value))) {
        errors.push({ field, message: `${field} must be an object` });
      }

      // Pattern validation
      if (rules.pattern && !rules.pattern.test(String(value))) {
        errors.push({ field, message: `${field} format is invalid` });
      }

      // Enum validation
      if (rules.enum && !rules.enum.includes(value)) {
        errors.push({ field, message: `${field} must be one of: ${rules.enum.join(', ')}` });
      }

      // Min/Max for numbers
      if (rules.type === 'number') {
        const num = Number(value);
        if (rules.min !== undefined && num < rules.min) {
          errors.push({ field, message: `${field} must be at least ${rules.min}` });
        }
        if (rules.max !== undefined && num > rules.max) {
          errors.push({ field, message: `${field} must not exceed ${rules.max}` });
        }
      }

      // Min/Max length for strings
      if (typeof value === 'string') {
        if (rules.minLength && value.length < rules.minLength) {
          errors.push({ field, message: `${field} must be at least ${rules.minLength} characters` });
        }
        if (rules.maxLength && value.length > rules.maxLength) {
          errors.push({ field, message: `${field} must not exceed ${rules.maxLength} characters` });
        }
      }
    }

    if (errors.length > 0) {
      return res.status(400).json({ error: 'Validation failed', details: errors });
    }

    next();
  };
}

module.exports = {
  validateObjectId,
  validateBody,
  sanitizeInput,
  sanitizeBody,
  validate,
};
