/**
 * NexusPay POD - Payment Routes
 *
 * Handles payment processing, transaction management, refunds,
 * and document attachments. Core business logic routes.
 */

const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const Payment = require('../models/Payment');
const User = require('../models/User');
const AuditLog = require('../models/Audit');
const config = require('../config');
const paymentService = require('../services/payment');

// =============================================================================
// File Upload Configuration
// =============================================================================
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(config.uploads.dir, 'documents');
    // Ensure directory exists
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    // Use a combination of timestamp and sanitized original name
    const timestamp = Date.now();
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${timestamp}-${safeName}`);
  },
});

const upload = multer({
  storage: storage,
  limits: { fileSize: config.uploads.maxFileSize },
  fileFilter: (req, file, cb) => {
    // Check file type
    if (config.uploads.allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`File type ${file.mimetype} is not allowed`), false);
    }
  },
});

// =============================================================================
// Payment Routes
// =============================================================================

/**
 * GET /api/payments
 * List payments with filtering, pagination, and search.
 */
router.get('/', async (req, res) => {
  try {
    const {
      page = 1, limit = 20, status, type,
      startDate, endDate, search,
      sort = '-createdAt',
    } = req.query;

    // Build filter
    const filter = { isDeleted: { $ne: true } };

    // Non-admin users can only see their own payments
    const isAdmin = req.user.role === 'admin' || req.user.role === 'superadmin' || req.user.isAdmin;
    if (!isAdmin) {
      filter.userId = req.user.id;
    }

    if (status) {
      filter.status = status;
    }

    if (type) {
      filter.type = type;
    }

    // Date range filter
    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(startDate);
      if (endDate) filter.createdAt.$lte = new Date(endDate);
    }

    // Search in description or paymentId
    if (search) {
      filter.$or = [
        { description: { $regex: search, $options: 'i' } },
        { 'recipient.name': { $regex: search, $options: 'i' } },
      ];
      // Try numeric search for paymentId
      if (!isNaN(Number(search))) {
        filter.$or.push({ paymentId: Number(search) });
      }
    }

    const payments = await Payment.find(filter)
      .populate('userId', 'username email displayName')
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(Number(limit));

    const total = await Payment.countDocuments(filter);

    res.json({
      payments,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch payments' });
  }
});

/**
 * GET /api/payments/:id
 * Get payment details by ID.
 */
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Try to find by MongoDB _id first, then by paymentId
    let payment;
    if (id.match(/^[0-9a-fA-F]{24}$/)) {
      payment = await Payment.findById(id)
        .populate('userId', 'username email displayName')
        .populate('approvedBy', 'username displayName');
    }

    if (!payment) {
      payment = await Payment.findOne({ paymentId: Number(id) })
        .populate('userId', 'username email displayName')
        .populate('approvedBy', 'username displayName');
    }

    if (!payment) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    // Admin or owning user can view
    const isAdmin = req.user.role === 'admin' || req.user.isAdmin;
    if (!isAdmin && payment.userId._id.toString() !== req.user.id) {
      return res.status(403).json({ error: 'Access denied' });
    }

    res.json({ payment });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch payment' });
  }
});

/**
 * POST /api/payments
 * Create a new payment/transfer.
 */
router.post('/', async (req, res) => {
  try {
    const {
      amount, currency, recipient, type, description, category,
    } = req.body;

    // Validate required fields
    if (!amount || amount <= 0) {
      return res.status(400).json({ error: 'Valid amount is required' });
    }

    // Check user's balance for withdrawals
    if (type === 'withdrawal') {
      const balance = await paymentService.getUserBalance(req.user.id);
      if (amount > balance) {
        return res.status(400).json({ error: 'Insufficient balance' });
      }
    }

    // Create payment record
    const payment = await Payment.create({
      userId: req.user.id,
      amount,
      currency: currency || 'USD',
      type: type || 'payment',
      description,
      category: category || 'general',
      recipient,
      status: 'pending',
      source: {
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      },
    });

    // Process payment asynchronously
    paymentService.processPayment(payment._id).catch(err => {
      console.error('[Payments] Async processing error:', err);
    });

    // Deduct balance for withdrawals (after creating the payment)
    if (type === 'withdrawal') {
      await paymentService.deductBalance(req.user.id, amount);
    }

    await AuditLog.create({
      event: 'payment.created',
      userId: req.user.id,
      paymentId: payment.paymentId,
      ip: req.ip,
      changes: { after: { amount, currency, type } },
      severity: 'info',
    });

    res.status(201).json({ payment });
  } catch (err) {
    res.status(500).json({ error: 'Failed to create payment', details: err.message });
  }
});

/**
 * POST /api/payments/:id/approve
 * Approve a pending payment (admin/manager only).
 */
router.post('/:id/approve', async (req, res) => {
  try {
    const payment = await Payment.findById(req.params.id);

    if (!payment) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    if (payment.status !== 'pending') {
      return res.status(400).json({ error: 'Payment is not in pending status' });
    }

    // Update payment
    payment.status = 'processing';
    payment.approvedBy = req.user.id;
    payment.approvedAt = new Date();
    await payment.save();

    await AuditLog.create({
      event: 'payment.approved',
      userId: req.user.id,
      paymentId: payment.paymentId,
      ip: req.ip,
      severity: 'info',
    });

    res.json({ payment });
  } catch (err) {
    res.status(500).json({ error: 'Failed to approve payment' });
  }
});

/**
 * POST /api/payments/:id/refund
 * Process a refund for a completed payment.
 */
router.post('/:id/refund', async (req, res) => {
  try {
    const payment = await Payment.findById(req.params.id);

    if (!payment) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    if (payment.status !== 'completed') {
      return res.status(400).json({ error: 'Only completed payments can be refunded' });
    }

    // Get refund amount from request or default to full amount
    const refundAmount = req.body.amount || payment.amount;

    // Calculate total refunded so far
    const totalRefunded = (payment.refundedAmount || 0) + refundAmount;

    // Update payment status based on refund amount
    if (totalRefunded >= payment.amount) {
      payment.status = 'refunded';
    } else {
      payment.status = 'partially_refunded';
    }
    payment.refundedAmount = totalRefunded;

    // Create refund record
    const refund = await Payment.create({
      userId: payment.userId,
      amount: -refundAmount,
      currency: payment.currency,
      type: 'refund',
      status: 'completed',
      description: `Refund for payment #${payment.paymentId}: ${refundAmount} ${payment.currency}`,
      metadata: {
        originalPaymentId: payment.paymentId,
        refundReason: req.body.reason,
      },
    });

    await payment.save();

    await AuditLog.create({
      event: 'payment.refunded',
      userId: req.user.id,
      paymentId: payment.paymentId,
      ip: req.ip,
      changes: { after: { refundAmount, totalRefunded } },
      severity: 'warning',
    });

    res.json({ payment, refund });
  } catch (err) {
    res.status(500).json({ error: 'Failed to process refund' });
  }
});

/**
 * POST /api/payments/:id/cancel
 * Cancel a pending payment.
 */
router.post('/:id/cancel', async (req, res) => {
  try {
    const payment = await Payment.findById(req.params.id);

    if (!payment) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    if (!['pending', 'processing'].includes(payment.status)) {
      return res.status(400).json({ error: 'Payment cannot be cancelled in its current state' });
    }

    payment.status = 'cancelled';
    await payment.save();

    await AuditLog.create({
      event: 'payment.cancelled',
      userId: req.user.id,
      paymentId: payment.paymentId,
      ip: req.ip,
      severity: 'warning',
    });

    res.json({ payment });
  } catch (err) {
    res.status(500).json({ error: 'Failed to cancel payment' });
  }
});

/**
 * POST /api/payments/:id/documents
 * Upload documents/attachments for a payment.
 */
router.post('/:id/documents', upload.single('document'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No document uploaded' });
    }

    const payment = await Payment.findById(req.params.id);
    if (!payment) {
      // Clean up uploaded file
      fs.unlinkSync(req.file.path);
      return res.status(404).json({ error: 'Payment not found' });
    }

    // Add file to payment attachments
    payment.attachments.push({
      filename: req.file.filename,
      originalName: req.file.originalname,
      path: req.file.path,
      mimeType: req.file.mimetype,
      size: req.file.size,
    });

    await payment.save();

    await AuditLog.create({
      event: 'payment.document_uploaded',
      userId: req.user.id,
      paymentId: payment.paymentId,
      ip: req.ip,
      severity: 'info',
    });

    res.json({
      message: 'Document uploaded',
      attachment: {
        filename: req.file.filename,
        originalName: req.file.originalname,
        size: req.file.size,
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to upload document' });
  }
});

/**
 * GET /api/payments/stats
 * Get payment statistics and summaries.
 */
router.get('/stats/summary', async (req, res) => {
  try {
    const isAdmin = req.user.role === 'admin' || req.user.isAdmin;
    const matchFilter = isAdmin ? {} : { userId: req.user.id };

    const stats = await Payment.aggregate([
      { $match: { ...matchFilter, isDeleted: { $ne: true } } },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          totalAmount: { $sum: '$amount' },
          avgAmount: { $avg: '$amount' },
        }
      },
    ]);

    const totalByCurrency = await Payment.aggregate([
      { $match: { ...matchFilter, isDeleted: { $ne: true } } },
      {
        $group: {
          _id: '$currency',
          total: { $sum: '$amount' },
          count: { $sum: 1 },
        }
      },
    ]);

    res.json({ stats, totalByCurrency });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

module.exports = router;
