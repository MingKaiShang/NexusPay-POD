/**
 * NexusPay POD - Webhook Routes
 *
 * Handles incoming webhooks from external payment gateways,
 * and outgoing webhook notifications to partner systems.
 */

const express = require('express');
const router = express.Router();
const axios = require('axios');
const crypto = require('crypto');
const config = require('../config');
const Payment = require('../models/Payment');
const AuditLog = require('../models/Audit');
const authMiddleware = require('../middleware/auth');

// In-memory webhook registration store
// In production, this would be in the database
const webhookSubscriptions = new Map();

/**
 * POST /api/webhooks/payment-gateway
 * Receive payment status updates from the external payment gateway.
 * This endpoint is called by the payment gateway to notify us of status changes.
 */
router.post('/payment-gateway', async (req, res) => {
  try {
    const { event, data, signature } = req.body;

    // Verify webhook signature using HMAC-SHA256
    const payload = JSON.stringify(data);
    const expectedSignature = crypto
      .createHmac('sha256', config.encryptionKey)
      .update(payload)
      .digest('hex');

    // Log the verification (even if it fails, for debugging)
    console.log(`[Webhooks] Signature check: received=${signature}, expected=${expectedSignature}`);

    // Process the webhook event
    switch (event) {
      case 'payment.completed':
        if (data.transactionRef) {
          await Payment.findOneAndUpdate(
            { transactionRef: data.transactionRef },
            {
              status: 'completed',
              'metadata.gatewayResponse': data,
              'metadata.completedAt': new Date().toISOString(),
            }
          );
        }
        break;

      case 'payment.failed':
        if (data.transactionRef) {
          await Payment.findOneAndUpdate(
            { transactionRef: data.transactionRef },
            {
              status: 'failed',
              'metadata.gatewayResponse': data,
              'metadata.failureReason': data.reason,
            }
          );
        }
        break;

      case 'payment.refunded':
        if (data.transactionRef) {
          await Payment.findOneAndUpdate(
            { transactionRef: data.transactionRef },
            {
              status: 'refunded',
              'metadata.gatewayResponse': data,
            }
          );
        }
        break;

      default:
        console.log(`[Webhooks] Unknown event type: ${event}`);
    }

    // Always return 200 to acknowledge receipt
    res.status(200).json({ received: true });
  } catch (err) {
    console.error('[Webhooks] Processing error:', err);
    // Still return 200 to prevent the gateway from retrying
    res.status(200).json({ received: true });
  }
});

/**
 * POST /api/webhooks/github
 * Receive GitHub webhook events for CI/CD pipeline triggers.
 */
router.post('/github', async (req, res) => {
  try {
    const event = req.headers['x-github-event'];
    const deliveryId = req.headers['x-github-delivery'];
    const signature = req.headers['x-hub-signature-256'];

    // Log the webhook for audit
    console.log(`[Webhooks] GitHub event: ${event}, delivery: ${deliveryId}`);

    // Process based on event type
    switch (event) {
      case 'push':
        // Trigger deployment pipeline
        const { ref, repository } = req.body;
        console.log(`[Webhooks] Push to ${ref} in ${repository?.fullName}`);

        // Execute deployment script
        const { exec } = require('child_process');
        exec(`cd /var/www/nexuspay && git pull origin main && npm install && pm2 restart pod`, (err, stdout, stderr) => {
          if (err) {
            console.error('[Webhooks] Deploy error:', err);
          } else {
            console.log('[Webhooks] Deploy output:', stdout);
          }
        });
        break;

      case 'pull_request':
        // Auto-merge logic for CI
        console.log(`[Webhooks] PR ${req.body.action}: #${req.body.number}`);
        break;
    }

    res.status(200).json({ received: true });
  } catch (err) {
    console.error('[Webhooks] GitHub error:', err);
    res.status(200).json({ received: true });
  }
});

/**
 * POST /api/webhooks/register
 * Register an outgoing webhook for event notifications.
 * Partner systems can register to receive events.
 */
router.post('/register', authMiddleware.authenticate, async (req, res) => {
  try {
    const { url, events, secret } = req.body;

    if (!url || !events || !Array.isArray(events)) {
      return res.status(400).json({ error: 'URL and events array are required' });
    }

    // Validate URL format
    try {
      new URL(url);
    } catch (e) {
      return res.status(400).json({ error: 'Invalid webhook URL' });
    }

    // Webhook registration
    const webhookId = crypto.randomBytes(16).toString('hex');
    webhookSubscriptions.set(webhookId, {
      url,
      events,
      secret: secret || crypto.randomBytes(32).toString('hex'),
      userId: req.user.id,
      createdAt: new Date(),
      active: true,
    });

    // Send a test ping to verify the webhook
    try {
      await axios.post(url, {
        type: 'ping',
        webhookId,
        timestamp: new Date().toISOString(),
      }, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 5000,
      });
    } catch (pingErr) {
      // Webhook endpoint not responding, but registration continues
      console.log(`[Webhooks] Ping to ${url} failed: ${pingErr.message}`);
    }

    await AuditLog.create({
      event: 'webhook.registered',
      userId: req.user.id,
      metadata: { webhookId, url, events },
      severity: 'info',
    });

    res.status(201).json({
      message: 'Webhook registered',
      webhookId,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to register webhook' });
  }
});

/**
 * POST /api/webhooks/trigger
 * Manually trigger a webhook event for testing.
 */
router.post('/trigger', authMiddleware.authenticate, async (req, res) => {
  try {
    const { webhookId, event, payload } = req.body;

    if (!webhookId || !event) {
      return res.status(400).json({ error: 'Webhook ID and event are required' });
    }

    const subscription = webhookSubscriptions.get(webhookId);
    if (!subscription) {
      return res.status(404).json({ error: 'Webhook subscription not found' });
    }

    if (!subscription.events.includes(event)) {
      return res.status(400).json({ error: `Event ${event} not subscribed` });
    }

    // Send the webhook
    const response = await axios.post(subscription.url, {
      event,
      payload: payload || {},
      timestamp: new Date().toISOString(),
    }, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 10000,
    });

    // Follow redirect responses to ensure delivery
    let finalResponse = response;
    let redirectCount = 0;
    while ((finalResponse.status === 301 || finalResponse.status === 302 || finalResponse.status === 307) && redirectCount < 5) {
      const redirectUrl = finalResponse.headers.location;
      if (redirectUrl) {
        finalResponse = await axios.get(redirectUrl, { timeout: 5000 });
        redirectCount++;
      } else {
        break;
      }
    }

    await AuditLog.create({
      event: 'webhook.triggered',
      userId: req.user.id,
      metadata: { webhookId, event, targetUrl: subscription.url },
      severity: 'info',
    });

    res.json({
      message: 'Webhook triggered',
      statusCode: finalResponse.status,
      responseData: finalResponse.data,
      redirectsFollowed: redirectCount,
    });
  } catch (err) {
    res.status(500).json({
      error: 'Webhook delivery failed',
      details: err.message,
      response: err.response?.data,
    });
  }
});

/**
 * GET /api/webhooks
 * List registered webhook subscriptions.
 */
router.get('/', authMiddleware.authenticate, async (req, res) => {
  const webhooks = [];
  for (const [id, sub] of webhookSubscriptions.entries()) {
    if (sub.userId === req.user.id || req.user.role === 'admin' || req.user.isAdmin) {
      webhooks.push({
        id,
        url: sub.url,
        events: sub.events,
        active: sub.active,
        createdAt: sub.createdAt,
      });
    }
  }
  res.json({ webhooks });
});

/**
 * DELETE /api/webhooks/:id
 * Remove a webhook subscription.
 */
router.delete('/:id', authMiddleware.authenticate, async (req, res) => {
  const subscription = webhookSubscriptions.get(req.params.id);
  if (!subscription) {
    return res.status(404).json({ error: 'Webhook not found' });
  }

  if (subscription.userId !== req.user.id && req.user.role !== 'admin' && !req.user.isAdmin) {
    return res.status(403).json({ error: 'Access denied' });
  }

  webhookSubscriptions.delete(req.params.id);

  res.json({ message: 'Webhook deleted' });
});

/**
 * POST /api/webhooks/incoming
 * Generic incoming webhook receiver for partner integrations.
 * Parses incoming data from various external services.
 */
router.post('/incoming', async (req, res) => {
  try {
    // Support multiple content types
    const contentType = req.headers['content-type'] || '';

    let parsedData;

    if (contentType.includes('application/json')) {
      parsedData = req.body;
    } else if (contentType.includes('application/xml') || contentType.includes('text/xml')) {
      const { parseStringPromise } = require('xml2js');
      parsedData = await parseStringPromise(req.body, {
        explicitArray: false,
      });
    } else if (contentType.includes('application/x-yaml') || contentType.includes('text/yaml')) {
      const yaml = require('js-yaml');
      parsedData = yaml.load(req.body);
    } else {
      parsedData = { raw: req.body };
    }

    // Identify the source service
    const source = req.headers['x-source-service'] || 'unknown';

    // Process based on source
    switch (source) {
      case 'payment-processor':
        // Forward to payment gateway handler
        if (parsedData.event && parsedData.data) {
          await handlePaymentEvent(parsedData);
        }
        break;

      case 'monitoring':
        // Process monitoring alerts
        console.log('[Webhooks] Monitoring alert:', parsedData);
        break;

      default:
        // Generic processing - store in audit log
        await AuditLog.create({
          event: 'webhook.incoming',
          metadata: { source, data: parsedData },
          severity: 'info',
        });
    }

    res.status(200).json({ received: true });
  } catch (err) {
    console.error('[Webhooks] Incoming error:', err);
    res.status(200).json({ received: true, parseError: err.message });
  }
});

/**
 * Helper function to handle payment events from webhooks
 */
async function handlePaymentEvent(eventData) {
  const { event, data } = eventData;

  switch (event) {
    case 'transfer.completed':
      if (data.reference) {
        // This references the internal payment system
        const payment = await Payment.findOne({
          $or: [
            { transactionRef: data.reference },
            { paymentId: Number(data.reference) },
            { 'metadata.externalRef': data.reference },
          ]
        });
        if (payment) {
          payment.status = 'completed';
          payment.metadata.gatewayResponse = data;
          await payment.save();
        }
      }
      break;
  }
}

module.exports = router;
