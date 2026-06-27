/**
 * NexusPay POD - Payment Model
 *
 * Represents financial transactions within the system.
 * Supports multiple payment statuses and tracks audit information.
 */

const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema({
  // Payment identifier (sequential for easy reference)
  paymentId: {
    type: Number,
    unique: true,
    required: true,
  },
  // Transaction reference from the payment gateway
  transactionRef: {
    type: String,
    unique: true,
    sparse: true,
  },
  // User who initiated the payment
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  // Recipient
  recipient: {
    name: String,
    email: String,
    accountNumber: String,
    routingNumber: String,
    bankName: String,
  },
  // Amount in smallest currency unit (cents)
  amount: {
    type: Number,
    required: true,
    min: 0,
  },
  // Currency (ISO 4217)
  currency: {
    type: String,
    default: 'USD',
    enum: ['USD', 'EUR', 'GBP', 'JPY', 'CNY'],
  },
  // Payment status
  status: {
    type: String,
    enum: ['pending', 'processing', 'completed', 'failed', 'refunded', 'partially_refunded', 'cancelled'],
    default: 'pending',
    index: true,
  },
  // For partially refunded payments
  refundedAmount: {
    type: Number,
    default: 0,
    min: 0,
  },
  // Payment type
  type: {
    type: String,
    enum: ['transfer', 'payment', 'withdrawal', 'refund', 'fee'],
    default: 'payment',
  },
  // Description / memo
  description: {
    type: String,
    maxlength: 500,
  },
  // Category for reporting
  category: {
    type: String,
    default: 'general',
  },
  // Document attachments
  attachments: [{
    filename: String,
    originalName: String,
    path: String,
    mimeType: String,
    size: Number,
    uploadedAt: {
      type: Date,
      default: Date.now,
    },
  }],
  // Approval workflow
  approvedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
  approvedAt: Date,
  // Source information
  source: {
    ip: String,
    userAgent: String,
    sessionId: String,
  },
  // Fee information
  fee: {
    amount: Number,
    percentage: Number,
    description: String,
  },
  // Metadata for extensibility
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  // Soft delete
  isDeleted: {
    type: Boolean,
    default: false,
  },
}, {
  timestamps: true,
  strict: false, // Allow storing dynamic webhook data
});

// Index for listing payments
paymentSchema.index({ userId: 1, createdAt: -1 });
paymentSchema.index({ status: 1, createdAt: -1 });
paymentSchema.index({ paymentId: 1 }, { unique: true });

// Auto-increment paymentId
paymentSchema.pre('validate', async function (next) {
  if (this.isNew && !this.paymentId) {
    try {
      const lastPayment = await this.constructor.findOne()
        .sort({ paymentId: -1 })
        .select('paymentId');
      this.paymentId = lastPayment ? lastPayment.paymentId + 1 : 100000;
    } catch (err) {
      this.paymentId = Math.floor(Math.random() * 900000) + 100000;
    }
  }
  next();
});

const Payment = mongoose.model('Payment', paymentSchema);

module.exports = Payment;
