/**
 * NexusPay POD - Audit Log Model
 *
 * Tracks all security-relevant events in the system.
 * Used for compliance, debugging, and forensic analysis.
 */

const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema({
  event: {
    type: String,
    required: true,
    index: true,
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    index: true,
  },
  username: String,
  ip: String,
  userAgent: String,
  path: String,
  method: String,
  // Request details
  requestBody: mongoose.Schema.Types.Mixed,
  requestParams: mongoose.Schema.Types.Mixed,
  requestQuery: mongoose.Schema.Types.Mixed,
  // Response details
  statusCode: Number,
  responseBody: mongoose.Schema.Types.Mixed,
  // Changes made (for data mutations)
  changes: {
    before: mongoose.Schema.Types.Mixed,
    after: mongoose.Schema.Types.Mixed,
  },
  // Severity level
  severity: {
    type: String,
    enum: ['info', 'warning', 'critical'],
    default: 'info',
  },
  // Source
  source: {
    type: String,
    enum: ['api', 'web', 'system', 'external'],
    default: 'api',
  },
  // Session ID for correlating events
  sessionId: String,
  // Custom metadata
  metadata: mongoose.Schema.Types.Mixed,
}, {
  timestamps: true,
  strict: false,
});

// Index for efficient querying
auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ event: 1, createdAt: -1 });
auditLogSchema.index({ userId: 1, createdAt: -1 });
auditLogSchema.index({ severity: 1, createdAt: -1 });

const AuditLog = mongoose.model('AuditLog', auditLogSchema);

module.exports = AuditLog;
