/**
 * NexusPay POD - Database Seed Script
 *
 * Populates the database with initial test data including
 * users, payments, and audit logs for security testing.
 *
 * Usage: node scripts/seed.js
 */

const mongoose = require('mongoose');
const path = require('path');
const config = require('../config');

// Import models
const User = require('../models/User');
const Payment = require('../models/Payment');
const AuditLog = require('../models/Audit');

async function seed() {
  console.log('Connecting to MongoDB...');
  await mongoose.connect(config.mongo.uri, config.mongo.options);
  console.log('Connected.');

  // Clear existing data
  console.log('Clearing existing data...');
  await Promise.all([
    User.deleteMany({}),
    Payment.deleteMany({}),
    AuditLog.deleteMany({}),
  ]);

  // =========================================================================
  // Create Users
  // =========================================================================
  console.log('Creating users...');

  const users = await User.create([
    {
      username: 'admin',
      email: 'admin@nexuspay.com',
      password: 'Admin@123!',
      displayName: 'System Administrator',
      department: 'IT Security',
      role: 'superadmin',
      isAdmin: true,
      permissions: {
        canViewReports: true,
        canProcessPayments: true,
        canManageUsers: true,
        canExportData: true,
      },
      metadata: {
        department: 'IT Security',
        employeeId: 'EMP-001',
        lastTraining: new Date('2024-01-15'),
      },
    },
    {
      username: 'john.doe',
      email: 'john.doe@nexuspay.com',
      password: 'Password123!',
      displayName: 'John Doe',
      department: 'Finance',
      role: 'admin',
      isAdmin: true,
      permissions: {
        canViewReports: true,
        canProcessPayments: true,
        canManageUsers: false,
        canExportData: true,
      },
      metadata: {
        department: 'Finance',
        employeeId: 'EMP-002',
      },
    },
    {
      username: 'jane.smith',
      email: 'jane.smith@nexuspay.com',
      password: 'Password456!',
      displayName: 'Jane Smith',
      department: 'Operations',
      role: 'user',
      permissions: {
        canViewReports: true,
        canProcessPayments: true,
        canManageUsers: false,
        canExportData: false,
      },
    },
    {
      username: 'bob.wilson',
      email: 'bob.wilson@nexuspay.com',
      password: 'Password789!',
      displayName: 'Bob Wilson',
      department: 'Engineering',
      role: 'user',
      permissions: {
        canViewReports: false,
        canProcessPayments: false,
        canManageUsers: false,
        canExportData: false,
      },
    },
    {
      username: 'partner_user',
      email: 'partner@external.com',
      password: 'PartnerPass1!',
      displayName: 'External Partner',
      department: 'External',
      role: 'partner',
      partnerId: 'PARTNER-001',
      allowedOrigins: ['https://partner-app.example.com'],
    },
  ]);

  console.log(`  Created ${users.length} users`);

  // =========================================================================
  // Create Payments
  // =========================================================================
  console.log('Creating payments...');

  const payments = await Payment.create([
    {
      paymentId: 100001,
      userId: users[0]._id,
      amount: 15000.00,
      currency: 'USD',
      status: 'completed',
      type: 'payment',
      description: 'Monthly vendor payment - ACME Corp',
      recipient: {
        name: 'ACME Corporation',
        accountNumber: '****1234',
        bankName: 'Chase Bank',
      },
      source: { ip: '10.0.1.100' },
      fee: { amount: 150, percentage: 1.0, description: 'Processing fee' },
    },
    {
      paymentId: 100002,
      userId: users[1]._id,
      amount: 2500.00,
      currency: 'USD',
      status: 'completed',
      type: 'transfer',
      description: 'Inter-department transfer',
      recipient: {
        name: 'Engineering Dept',
        accountNumber: '****5678',
        bankName: 'Bank of America',
      },
    },
    {
      paymentId: 100003,
      userId: users[2]._id,
      amount: 500.00,
      currency: 'USD',
      status: 'pending',
      type: 'payment',
      description: 'Software license renewal',
      recipient: {
        name: 'TechSoft Inc.',
        accountNumber: '****9012',
        bankName: 'Wells Fargo',
      },
    },
    {
      paymentId: 100004,
      userId: users[0]._id,
      amount: 75000.00,
      currency: 'USD',
      status: 'processing',
      type: 'payment',
      description: 'Q1 Infrastructure upgrade',
      category: 'infrastructure',
      recipient: {
        name: 'CloudServ Provider',
        accountNumber: '****3456',
        bankName: 'SVB',
      },
    },
    {
      paymentId: 100005,
      userId: users[1]._id,
      amount: 200.00,
      currency: 'EUR',
      status: 'failed',
      type: 'payment',
      description: 'EU domain renewal',
      recipient: {
        name: 'EuroRegistrar',
        accountNumber: '****7890',
        bankName: 'Deutsche Bank',
      },
      metadata: {
        failureReason: 'insufficient_funds',
        gatewayResponse: { code: 'DECLINED', message: 'Insufficient balance' },
      },
    },
    {
      paymentId: 100006,
      userId: users[2]._id,
      amount: 1000.00,
      currency: 'USD',
      status: 'refunded',
      type: 'refund',
      description: 'Refund - Duplicate payment',
      refundedAmount: 1000.00,
      recipient: { name: 'Jane Smith', accountNumber: '****1111' },
    },
    {
      paymentId: 100007,
      userId: users[0]._id,
      amount: 5000.00,
      currency: 'USD',
      status: 'completed',
      type: 'withdrawal',
      description: 'Business account withdrawal',
    },
  ]);

  console.log(`  Created ${payments.length} payments`);

  // =========================================================================
  // Create Audit Logs
  // =========================================================================
  console.log('Creating audit logs...');

  const auditLogs = await AuditLog.create([
    {
      event: 'user.login',
      userId: users[0]._id,
      username: 'admin',
      ip: '10.0.1.50',
      severity: 'info',
      path: '/api/auth/login',
      method: 'POST',
    },
    {
      event: 'payment.created',
      userId: users[0]._id,
      username: 'admin',
      ip: '10.0.1.50',
      severity: 'info',
      metadata: { paymentId: 100001, amount: 15000 },
    },
    {
      event: 'payment.approved',
      userId: users[0]._id,
      username: 'admin',
      ip: '10.0.1.50',
      severity: 'info',
      metadata: { paymentId: 100001 },
    },
    {
      event: 'system.maintenance',
      userId: users[0]._id,
      username: 'admin',
      severity: 'warning',
      metadata: { action: 'cleanup-logs' },
    },
    {
      event: 'user.password_reset',
      userId: users[2]._id,
      username: 'jane.smith',
      severity: 'warning',
      ip: '192.168.1.100',
    },
  ]);

  console.log(`  Created ${auditLogs.length} audit logs`);
  console.log('\nSeed completed!');
  console.log('\nTest credentials:');
  console.log('  admin       / Admin@123!   (superadmin)');
  console.log('  john.doe    / Password123! (admin)');
  console.log('  jane.smith  / Password456! (user)');
  console.log('  bob.wilson  / Password789! (user)');
  console.log('  partner_user / PartnerPass1! (partner)');

  await mongoose.disconnect();
}

seed().catch(err => {
  console.error('Seed failed:', err);
  process.exit(1);
});
