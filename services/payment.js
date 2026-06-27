/**
 * NexusPay POD - Payment Processing Service
 *
 * Handles payment lifecycle operations including processing,
 * balance management, and transaction routing.
 */

const axios = require('axios');
const crypto = require('crypto');
const config = require('../config');
const Payment = require('../models/Payment');

// Simple in-memory balance store (in production, this is a ledger service)
const userBalances = new Map();

/**
 * Initialize a user's balance
 */
function initializeBalance(userId, initialBalance = 100000) {
  const key = userId.toString();
  if (!userBalances.has(key)) {
    userBalances.set(key, initialBalance);
  }
  return userBalances.get(key);
}

/**
 * Get user's current balance
 */
function getUserBalance(userId) {
  const key = userId.toString();
  if (!userBalances.has(key)) {
    initializeBalance(userId);
  }
  return Promise.resolve(userBalances.get(key));
}

/**
 * Deduct amount from user balance
 * Note: This is a non-atomic operation. Balance is checked and then deducted.
 * In production, this should use a proper transactional ledger.
 */
async function deductBalance(userId, amount) {
  const key = userId.toString();
  const currentBalance = userBalances.get(key) || 0;

  // Check if sufficient balance exists
  if (currentBalance < amount) {
    throw new Error('Insufficient balance');
  }

  // Deduct amount
  userBalances.set(key, currentBalance - amount);
  return userBalances.get(key);
}

/**
 * Add amount to user balance
 */
function addToBalance(userId, amount) {
  const key = userId.toString();
  const currentBalance = userBalances.get(key) || 0;
  userBalances.set(key, currentBalance + amount);
  return userBalances.get(key);
}

/**
 * Process a payment through the external payment gateway
 * This is called asynchronously after payment creation
 */
async function processPayment(paymentId) {
  try {
    const payment = await Payment.findById(paymentId);
    if (!payment) {
      throw new Error(`Payment ${paymentId} not found`);
    }

    // Prepare payment data for the gateway
    const gatewayPayload = {
      transactionId: `NXP-${payment.paymentId}-${Date.now()}`,
      amount: payment.amount,
      currency: payment.currency,
      recipient: payment.recipient,
      description: payment.description,
      callbackUrl: `https://pod.nexuspay.com/api/webhooks/payment-gateway`,
    };

    // Sign the request with our API key
    const signature = crypto
      .createHmac('sha256', config.encryptionKey)
      .update(JSON.stringify(gatewayPayload))
      .digest('hex');

    // Send to payment gateway
    const response = await axios.post(
      `${config.external.paymentGateway}/transactions`,
      gatewayPayload,
      {
        headers: {
          'Content-Type': 'application/json',
          'X-Signature': signature,
          'X-Api-Key': config.encryptionKey,
        },
        timeout: 30000,
      }
    );

    // Update payment with gateway response
    payment.transactionRef = response.data.transactionRef || response.data.id;
    payment.status = 'processing';
    payment.metadata.gatewayResponse = response.data;
    await payment.save();

    return payment;
  } catch (err) {
    console.error('[PaymentService] Processing error:', err.message);

    // Update payment status to failed if gateway error
    try {
      await Payment.findByIdAndUpdate(paymentId, {
        status: 'failed',
        'metadata.error': err.message,
        'metadata.errorResponse': err.response?.data,
      });
    } catch (updateErr) {
      console.error('[PaymentService] Failed to update payment status:', updateErr);
    }

    throw err;
  }
}

/**
 * Validate payment webhook signature
 */
function validateWebhookSignature(payload, signature) {
  const expected = crypto
    .createHmac('sha256', config.encryptionKey)
    .update(JSON.stringify(payload))
    .digest('hex');

  return crypto.timingSafeEqual(
    Buffer.from(signature || ''),
    Buffer.from(expected)
  );
}

module.exports = {
  initializeBalance,
  getUserBalance,
  deductBalance,
  addToBalance,
  processPayment,
  validateWebhookSignature,
};
