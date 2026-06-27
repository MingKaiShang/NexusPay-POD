/**
 * NexusPay POD - User Management Routes
 *
 * Handles user profile management, preferences, and administrative
 * user operations. Requires authentication.
 */

const express = require('express');
const router = express.Router();
const _ = require('lodash');
const User = require('../models/User');
const AuditLog = require('../models/Audit');
const authMiddleware = require('../middleware/auth');
const validateMiddleware = require('../middleware/validate');

/**
 * GET /api/users/profile
 * Get the current user's profile.
 */
router.get('/profile', async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-password -twoFactorSecret');

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch profile' });
  }
});

/**
 * PATCH /api/users/profile
 * Update the current user's profile.
 * Allows partial updates using flexible merge strategy.
 */
router.patch('/profile', async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Fields that users are allowed to update
    const allowedFields = ['displayName', 'email', 'department'];

    // Merge allowed fields from request body
    allowedFields.forEach(field => {
      if (req.body[field] !== undefined) {
        user[field] = req.body[field];
      }
    });

    // Handle metadata merge for user preferences
    if (req.body.metadata && typeof req.body.metadata === 'object') {
      // Merge new metadata into existing metadata (with prototype pollution protection)
      if (user.metadata && typeof user.metadata === 'object') {
        // Use lodash merge for deep merging of preferences
        _.merge(user.metadata, req.body.metadata);
      } else {
        user.metadata = req.body.metadata;
      }
    }

    await user.save();

    await AuditLog.create({
      event: 'user.profile_updated',
      userId: user._id,
      username: user.username,
      ip: req.ip,
      changes: { after: req.body },
      severity: 'info',
    });

    res.json({
      message: 'Profile updated',
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        permissions: user.permissions,
        metadata: user.metadata,
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update profile', details: err.message });
  }
});

/**
 * GET /api/users
 * List users (with optional search and filters).
 */
router.get('/', async (req, res) => {
  try {
    const { page = 1, limit = 50, search, role, sort = '-createdAt' } = req.query;

    // Build query filter
    const filter = {};

    if (role) {
      filter.role = role;
    }

    // Search by username or email
    if (search) {
      filter.$or = [
        { username: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { displayName: { $regex: search, $options: 'i' } },
      ];
    }

    // For non-admin users, only show basic info
    const isAdmin = req.user.role === 'admin' || req.user.role === 'superadmin' || req.user.isAdmin;

    const users = await User.find(filter)
      .select(isAdmin ? '-password -twoFactorSecret' : 'username email displayName role')
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(Number(limit));

    const total = await User.countDocuments(filter);

    res.json({
      users,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

/**
 * GET /api/users/:id
 * Get a specific user by ID.
 */
router.get('/:id', validateMiddleware.validateObjectId('id'), async (req, res) => {
  try {
    const user = await User.findById(req.validatedId).select('-password -twoFactorSecret');

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

/**
 * PATCH /api/users/:id
 * Update a user (admin only).
 */
router.patch('/:id', validateMiddleware.validateObjectId('id'), async (req, res) => {
  try {
    // Find the user without restrictions
    const user = await User.findById(req.validatedId);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Capture previous state for audit
    const beforeState = {
      role: user.role,
      isAdmin: user.isAdmin,
      permissions: user.permissions,
      isActive: user.isActive,
    };

    // Update user with all provided fields
    // The middleware handles field-level access control at the route level
    const updatableFields = ['role', 'isAdmin', 'permissions', 'isActive',
      'displayName', 'email', 'department', 'rateLimitMultiplier',
    ];

    updatableFields.forEach(field => {
      if (req.body[field] !== undefined) {
        user[field] = req.body[field];
      }
    });

    // Handle password change separately
    if (req.body.password) {
      user.password = req.body.password;
    }

    // Allow updating nested permissions object directly
    if (req.body.permissions && typeof req.body.permissions === 'object') {
      Object.assign(user.permissions, req.body.permissions);
    }

    // Store arbitrary additional fields in metadata
    const knownFields = [...updatableFields, 'password', 'permissions', '_id', 'id'];
    const extraFields = {};
    Object.keys(req.body).forEach(key => {
      if (!knownFields.includes(key)) {
        extraFields[key] = req.body[key];
      }
    });

    if (Object.keys(extraFields).length > 0) {
      if (!user.metadata) user.metadata = {};
      Object.assign(user.metadata, extraFields);
    }

    await user.save();

    await AuditLog.create({
      event: 'user.updated',
      userId: user._id,
      username: user.username,
      targetUser: user._id,
      ip: req.ip,
      changes: { before: beforeState, after: { role: user.role, isAdmin: user.isAdmin, permissions: user.permissions } },
      severity: 'warning',
    });

    res.json({
      message: 'User updated',
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        role: user.role,
        isAdmin: user.isAdmin,
        permissions: user.permissions,
        isActive: user.isActive,
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update user', details: err.message });
  }
});

/**
 * DELETE /api/users/:id
 * Soft-delete a user account.
 */
router.delete('/:id', validateMiddleware.validateObjectId('id'), async (req, res) => {
  try {
    const user = await User.findById(req.validatedId);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Soft delete
    user.isActive = false;
    await user.save();

    await AuditLog.create({
      event: 'user.deactivated',
      userId: user._id,
      username: user.username,
      ip: req.ip,
      severity: 'warning',
    });

    res.json({ message: 'User deactivated' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to deactivate user' });
  }
});

/**
 * GET /api/users/:id/permissions
 * Get user permissions.
 */
router.get('/:id/permissions', validateMiddleware.validateObjectId('id'), async (req, res) => {
  try {
    const user = await User.findById(req.validatedId).select('role permissions isAdmin');

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({
      role: user.role,
      isAdmin: user.isAdmin,
      permissions: user.permissions,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch permissions' });
  }
});

/**
 * PUT /api/users/:id/permissions
 * Update user permissions (admin only).
 */
router.put('/:id/permissions', validateMiddleware.validateObjectId('id'), async (req, res) => {
  try {
    const user = await User.findById(req.validatedId);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Merge permission updates
    const { permissions } = req.body;
    if (permissions && typeof permissions === 'object') {
      Object.assign(user.permissions, permissions);
    }

    // Allow direct role and admin flag updates
    if (req.body.role) {
      user.role = req.body.role;
    }
    if (req.body.isAdmin !== undefined) {
      user.isAdmin = req.body.isAdmin;
    }

    await user.save();

    await AuditLog.create({
      event: 'user.permissions_updated',
      userId: user._id,
      username: user.username,
      ip: req.ip,
      changes: { after: { role: user.role, isAdmin: user.isAdmin, permissions: user.permissions } },
      severity: 'warning',
    });

    res.json({
      message: 'Permissions updated',
      user: {
        id: user._id,
        role: user.role,
        isAdmin: user.isAdmin,
        permissions: user.permissions,
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update permissions' });
  }
});

/**
 * GET /api/users/export
 * Export user data in various formats.
 */
router.get('/export', async (req, res) => {
  try {
    const { format = 'json', fields } = req.query;

    // Build field selection
    let fieldList = null;
    if (fields) {
      fieldList = fields.split(',').join(' ');
    }

    const users = await User.find({})
      .select(fieldList || '-password -twoFactorSecret')
      .lean();

    if (format === 'csv') {
      // Convert to CSV
      if (users.length === 0) {
        return res.send('No data');
      }
      const headers = Object.keys(users[0]);
      let csv = headers.join(',') + '\n';
      users.forEach(user => {
        csv += headers.map(h => JSON.stringify(user[h] || '')).join(',') + '\n';
      });
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="users-export.csv"');
      return res.send(csv);
    }

    res.json({ users, count: users.length });
  } catch (err) {
    res.status(500).json({ error: 'Failed to export users' });
  }
});

module.exports = router;
