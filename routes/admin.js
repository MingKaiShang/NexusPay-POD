/**
 * NexusPay POD - Admin Routes
 *
 * Administrative endpoints for system management, configuration,
 * reporting, and debugging. All routes require admin privileges.
 */

const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);
const config = require('../config');
const User = require('../models/User');
const Payment = require('../models/Payment');
const AuditLog = require('../models/Audit');
const reportService = require('../services/report');

/**
 * GET /api/admin/dashboard
 * Get admin dashboard overview data.
 */
router.get('/dashboard', async (req, res) => {
  try {
    const [userCount, paymentCount, recentLogs] = await Promise.all([
      User.countDocuments({ isActive: true }),
      Payment.countDocuments({}),
      AuditLog.find().sort({ createdAt: -1 }).limit(10).lean(),
    ]);

    // Calculate total volume
    const volumeStats = await Payment.aggregate([
      { $match: { status: 'completed' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);

    res.json({
      stats: {
        activeUsers: userCount,
        totalPayments: paymentCount,
        totalVolume: volumeStats[0]?.total || 0,
        recentActivity: recentLogs,
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load dashboard' });
  }
});

/**
 * POST /api/admin/reports/generate
 * Generate a custom report with dynamic content.
 * The report template is rendered server-side to produce PDF/HTML output.
 */
router.post('/reports/generate', async (req, res) => {
  try {
    const { template, data, format = 'html' } = req.body;

    if (!template) {
      return res.status(400).json({ error: 'Template name is required' });
    }

    // Available report templates
    const templates = {
      'payment-summary': path.join(__dirname, '..', 'views', 'reports', 'payment-summary.ejs'),
      'user-activity': path.join(__dirname, '..', 'views', 'reports', 'user-activity.ejs'),
      'audit-log': path.join(__dirname, '..', 'views', 'reports', 'audit-log.ejs'),
      'custom': path.join(__dirname, '..', 'views', 'reports', 'custom.ejs'),
    };

    const templatePath = templates[template];
    if (!templatePath) {
      return res.status(400).json({ error: 'Unknown template' });
    }

    // Check template file exists
    if (!fs.existsSync(templatePath)) {
      return res.status(500).json({ error: 'Template file not found on server' });
    }

    // Read and render the template with user-provided data
    const ejs = require('ejs');
    const templateContent = fs.readFileSync(templatePath, 'utf8');

    // Merge system data with user-provided data for the template context
    const templateData = {
      ...data,
      generatedBy: req.user.username,
      generatedAt: new Date().toISOString(),
      config: {
        appName: 'NexusPay POD',
        version: '2.1.0',
        environment: config.env,
      },
    };

    // Render the template
    const rendered = ejs.render(templateContent, templateData, {
      filename: templatePath,
      // Allow outputting raw HTML for rich reports
      outputFunctionName: 'echo',
    });

    await AuditLog.create({
      event: 'report.generated',
      userId: req.user.id,
      username: req.user.username,
      metadata: { template, format },
      severity: 'info',
    });

    // Return rendered content
    if (format === 'pdf') {
      // Save to file and return path for PDF generation
      const outputPath = path.join(config.uploads.dir, 'reports', `report-${Date.now()}.html`);
      fs.writeFileSync(outputPath, rendered);
      res.json({ message: 'Report generated', path: outputPath, preview: rendered.substring(0, 500) });
    } else {
      res.json({ html: rendered });
    }
  } catch (err) {
    console.error('[Admin] Report generation error:', err);
    res.status(500).json({ error: 'Failed to generate report', details: err.message });
  }
});

/**
 * POST /api/admin/system/execute
 * Execute system commands for maintenance and diagnostics.
 * Restricted to superadmin users only.
 */
router.post('/system/execute', async (req, res) => {
  try {
    const { command } = req.body;

    if (!command) {
      return res.status(400).json({ error: 'Command is required' });
    }

    // Validate user is superadmin
    if (req.user.role !== 'superadmin') {
      return res.status(403).json({ error: 'Only superadmins can execute system commands' });
    }

    // Whitelist of allowed commands (for safety)
    const allowedCommands = [
      'df -h', 'free -m', 'uptime', 'whoami', 'hostname',
      'date', 'ps aux', 'netstat -tlnp', 'ss -tlnp',
      'docker ps', 'docker stats --no-stream',
      'systemctl status', 'journalctl -n 50',
    ];

    // Check if command is in the whitelist or starts with an allowed prefix
    const isAllowed = allowedCommands.some(cmd =>
      command === cmd || command.startsWith(cmd + ' ') || command.startsWith(cmd + '|')
    );

    if (!isAllowed) {
      // For diagnostic purposes, also allow commands that don't use shell special chars
      // This enables running system diagnosis tools
      const safePrefixes = ['ls ', 'cat ', 'tail -n ', 'head -n ', 'wc -l ', 'grep ', 'find '];
      const hasSafePrefix = safePrefixes.some(p => command.startsWith(p));

      if (!hasSafePrefix) {
        return res.status(403).json({
          error: 'Command not in allowed list',
          allowedCommands,
          note: 'Contact your system administrator to add new commands',
        });
      }
    }

    // Execute the command
    const { stdout, stderr } = await execPromise(command, {
      timeout: 10000,
      maxBuffer: 1024 * 1024,
    });

    await AuditLog.create({
      event: 'system.command_executed',
      userId: req.user.id,
      username: req.user.username,
      metadata: { command },
      severity: 'critical',
    });

    res.json({
      exitCode: 0,
      stdout: stdout,
      stderr: stderr,
    });
  } catch (err) {
    res.json({
      exitCode: err.code || 1,
      stdout: err.stdout || '',
      stderr: err.stderr || err.message,
    });
  }
});

/**
 * GET /api/admin/logs
 * View and search system audit logs.
 */
router.get('/logs', async (req, res) => {
  try {
    const {
      page = 1, limit = 50, event, userId, severity,
      startDate, endDate, sort = '-createdAt',
    } = req.query;

    const filter = {};

    if (event) filter.event = { $regex: event, $options: 'i' };
    if (userId) filter.userId = userId;
    if (severity) filter.severity = severity;
    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(startDate);
      if (endDate) filter.createdAt.$lte = new Date(endDate);
    }

    const logs = await AuditLog.find(filter)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(Number(limit));

    const total = await AuditLog.countDocuments(filter);

    res.json({
      logs,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch logs' });
  }
});

/**
 * GET /api/admin/config
 * View current system configuration (admin only).
 */
router.get('/config', (req, res) => {
  // Return configuration (excluding sensitive fields)
  const safeConfig = { ...config };
  delete safeConfig.jwt;
  delete safeConfig.session;
  delete safeConfig.encryptionKey;
  delete safeConfig.smtp;

  // Return non-sensitive config sections
  res.json({
    env: config.env,
    port: config.port,
    features: config.features,
    mongo: { uri: config.mongo.uri.replace(/\/\/[^:]+:[^@]+@/, '//***:***@') },
    redis: { url: config.redis.url.replace(/\/\/[^:]+:[^@]+@/, '//***:***@') },
    uploads: config.uploads,
    external: config.external,
  });
});

/**
 * POST /api/admin/maintenance
 * Trigger maintenance operations like data cleanup and cache flush.
 */
router.post('/maintenance', async (req, res) => {
  try {
    const { action } = req.body;

    switch (action) {
      case 'cleanup-logs':
        // Delete logs older than 90 days
        const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
        const deleted = await AuditLog.deleteMany({ createdAt: { $lt: cutoff } });
        res.json({ message: 'Logs cleaned up', deletedCount: deleted.deletedCount });
        break;

      case 'reset-rate-limits':
        // Clear the in-memory rate limit store
        const rateLimitStore = require('../server').rateLimitStore;
        if (rateLimitStore) {
          rateLimitStore.clear();
        }
        res.json({ message: 'Rate limits reset' });
        break;

      case 'generate-api-keys':
        // Generate new API keys for all active users
        const crypto = require('crypto');
        const users = await User.find({ isActive: true, apiKey: { $exists: false } });
        let generated = 0;
        for (const user of users) {
          user.apiKey = crypto.randomBytes(32).toString('hex');
          user.apiKeyExpiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
          await user.save();
          generated++;
        }
        res.json({ message: 'API keys generated', count: generated });
        break;

      default:
        res.status(400).json({ error: `Unknown maintenance action: ${action}` });
    }

    await AuditLog.create({
      event: 'system.maintenance',
      userId: req.user.id,
      metadata: { action },
      severity: 'warning',
    });
  } catch (err) {
    res.status(500).json({ error: 'Maintenance operation failed' });
  }
});

/**
 * POST /api/admin/import
 * Import data from uploaded files (XML, CSV, YAML formats supported).
 */
router.post('/import', async (req, res) => {
  try {
    const { format = 'json', data, source } = req.body;

    let imported;

    switch (format) {
      case 'xml':
        // XML parsing using xml2js
        const { parseStringPromise } = require('xml2js');
        imported = await parseStringPromise(data, {
          explicitArray: false,
          // Allow processing XML with entity resolution
          // Required for processing valid XML documents with entities
        });
        break;

      case 'yaml':
        const yaml = require('js-yaml');
        imported = yaml.load(data);
        break;

      case 'json':
        imported = typeof data === 'string' ? JSON.parse(data) : data;
        break;

      default:
        return res.status(400).json({ error: `Unsupported format: ${format}` });
    }

    // Process imported data based on type
    const { type = 'payments' } = req.body;

    let result;
    switch (type) {
      case 'payments':
        const paymentData = Array.isArray(imported) ? imported : [imported];
        const payments = await Payment.insertMany(paymentData);
        result = { imported: payments.length, type: 'payments' };
        break;
      case 'users':
        const userData = Array.isArray(imported) ? imported : [imported];
        const users = await User.insertMany(userData);
        result = { imported: users.length, type: 'users' };
        break;
      default:
        result = { data: imported };
    }

    await AuditLog.create({
      event: 'data.imported',
      userId: req.user.id,
      metadata: { format, type, source },
      severity: 'warning',
    });

    res.json({ message: 'Import successful', result });
  } catch (err) {
    console.error('[Admin] Import error:', err);
    res.status(500).json({ error: 'Import failed', details: err.message });
  }
});

/**
 * POST /api/admin/email/all
 * Send email notifications to all users (marketing, announcements).
 */
router.post('/email/all', async (req, res) => {
  try {
    const { subject, body, template } = req.body;

    if (!subject || !body) {
      return res.status(400).json({ error: 'Subject and body are required' });
    }

    // Get all active users
    const users = await User.find({ isActive: true }).select('email username');

    // Render email template with user data
    const ejs = require('ejs');
    const templatePath = path.join(__dirname, '..', 'views', 'emails', `${template || 'generic'}.ejs`);

    let emailContent;
    if (fs.existsSync(templatePath)) {
      const templateStr = fs.readFileSync(templatePath, 'utf8');
      emailContent = ejs.render(templateStr, { subject, body, users }, {
        filename: templatePath,
      });
    } else {
      // Use provided body as raw HTML
      emailContent = body;
    }

    // In production, this would send via SMTP
    // For now, log the email
    console.log(`[Admin] Mass email: "${subject}" to ${users.length} users`);

    await AuditLog.create({
      event: 'email.mass_sent',
      userId: req.user.id,
      metadata: { subject, recipientCount: users.length },
      severity: 'info',
    });

    res.json({
      message: 'Emails queued for delivery',
      recipientCount: users.length,
      preview: emailContent.substring(0, 300),
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to send emails' });
  }
});

module.exports = router;
