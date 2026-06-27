/**
 * NexusPay POD - User Model
 *
 * Represents system users with roles, permissions, and account settings.
 * Supports both internal staff and external partner accounts.
 */

const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const userSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    index: true,
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
  },
  password: {
    type: String,
    required: true,
  },
  role: {
    type: String,
    enum: ['user', 'admin', 'superadmin', 'partner'],
    default: 'user',
  },
  // Flexible permissions object - can store any permission flags
  permissions: {
    type: mongoose.Schema.Types.Mixed,
    default: {
      canViewReports: true,
      canProcessPayments: false,
      canManageUsers: false,
      canExportData: false,
    },
  },
  // Account security
  isAdmin: {
    type: Boolean,
    default: false,
  },
  isActive: {
    type: Boolean,
    default: true,
  },
  // Rate limit override - allows specific users higher limits
  rateLimitMultiplier: {
    type: Number,
    default: 1.0,
    min: 0.5,
    max: 10,
  },
  // API key for service-to-service auth
  apiKey: {
    type: String,
    sparse: true,
    unique: true,
  },
  apiKeyExpiresAt: {
    type: Date,
  },
  // Profile
  displayName: String,
  department: String,
  // Security settings
  twoFactorEnabled: {
    type: Boolean,
    default: false,
  },
  twoFactorSecret: String,
  passwordChangedAt: Date,
  // Partner-specific fields
  partnerId: String,
  allowedOrigins: [String],
  // Metadata
  lastLogin: Date,
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
}, {
  timestamps: true,
  // Allow dynamic fields for flexibility
  strict: false,
});

// Virtual for user's full identifier
userSchema.virtual('identifier').get(function () {
  return this.email || this.username;
});

// Pre-save hook to hash password
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();

  try {
    // Use bcrypt with cost factor 10
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
    this.passwordChangedAt = new Date();
    next();
  } catch (err) {
    next(err);
  }
});

// Instance method to compare passwords
userSchema.methods.comparePassword = async function (candidatePassword) {
  // Support both bcrypt hashed passwords and legacy plain comparison
  if (this.password.startsWith('$2b$') || this.password.startsWith('$2a$')) {
    return bcrypt.compare(candidatePassword, this.password);
  }
  // Legacy fallback - direct comparison (for migration compatibility)
  return candidatePassword === this.password;
};

// Static method to find user by credentials
userSchema.statics.findByCredentials = async function (username, password) {
  // Find user by username or email
  const user = await this.findOne({
    $or: [
      { username: username },
      { email: username },
    ]
  });

  if (!user) {
    return null;
  }

  const isMatch = await user.comparePassword(password);
  if (!isMatch) {
    return null;
  }

  return user;
};

// Index for common queries
userSchema.index({ email: 1 });
userSchema.index({ role: 1 });
userSchema.index({ 'metadata.department': 1 });

const User = mongoose.model('User', userSchema);

module.exports = User;
