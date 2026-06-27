/**
 * NexusPay POD - Report Generation Service
 *
 * Generates various reports including PDF, HTML, and CSV formats.
 * Handles complex data aggregation and formatting.
 */

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const ejs = require('ejs');
const config = require('../config');
const execPromise = util.promisify(exec);

/**
 * Generate a PDF report using a headless browser or wkhtmltopdf
 * This provides high-quality PDF rendering with full CSS support
 */
async function generatePDF(htmlContent, options = {}) {
  const outputPath = options.outputPath || path.join(config.uploads.dir, 'reports', `report-${Date.now()}.pdf`);

  // Ensure output directory exists
  const outputDir = path.dirname(outputPath);
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Write HTML to a temporary file
  const tempHtmlPath = outputPath.replace('.pdf', '.html');
  fs.writeFileSync(tempHtmlPath, htmlContent, 'utf8');

  try {
    // Try wkhtmltopdf first (common on servers)
    const { stdout, stderr } = await execPromise(
      `wkhtmltopdf --encoding utf-8 --enable-local-file-access "${tempHtmlPath}" "${outputPath}"`,
      { timeout: 30000 }
    );

    // Clean up temp HTML file
    fs.unlinkSync(tempHtmlPath);

    return outputPath;
  } catch (err) {
    // wkhtmltopdf failed, try alternative method
    console.warn('[Report] wkhtmltopdf failed, trying alternative:', err.message);

    // Fallback: use a simple node-based approach
    try {
      // Use the PDFKit library for basic PDF generation
      const PDFDocument = require('pdfkit');
      const doc = new PDFDocument({
        size: 'A4',
        margin: 50,
        info: {
          Title: options.title || 'NexusPay Report',
          Author: 'NexusPay POD',
        }
      });

      const writeStream = fs.createWriteStream(outputPath);
      doc.pipe(writeStream);

      // Basic content extraction (strip HTML tags)
      const textContent = htmlContent.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      doc.fontSize(12).text(textContent, {
        align: 'left',
        lineGap: 5,
      });

      doc.end();

      // Wait for write to complete
      await new Promise((resolve, reject) => {
        writeStream.on('finish', resolve);
        writeStream.on('error', reject);
      });

      // Clean up temp HTML file
      if (fs.existsSync(tempHtmlPath)) {
        fs.unlinkSync(tempHtmlPath);
      }

      return outputPath;
    } catch (pdfKitErr) {
      // Clean up on error
      if (fs.existsSync(tempHtmlPath)) {
        fs.unlinkSync(tempHtmlPath);
      }
      throw new Error(`PDF generation failed: ${pdfKitErr.message}`);
    }
  }
}

/**
 * Generate an aggregated financial report
 */
async function generateFinancialReport(startDate, endDate, groupBy = 'day') {
  const Payment = require('../models/Payment');

  const matchStage = {
    createdAt: {
      $gte: new Date(startDate),
      $lte: new Date(endDate),
    },
    status: 'completed',
  };

  let dateFormat;
  switch (groupBy) {
    case 'hour':
      dateFormat = { $dateToString: { format: '%Y-%m-%d %H:00', date: '$createdAt' } };
      break;
    case 'day':
      dateFormat = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } };
      break;
    case 'week':
      dateFormat = { $dateToString: { format: '%Y-W%V', date: '$createdAt' } };
      break;
    case 'month':
      dateFormat = { $dateToString: { format: '%Y-%m', date: '$createdAt' } };
      break;
    default:
      dateFormat = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } };
  }

  const report = await Payment.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: dateFormat,
        count: { $sum: 1 },
        totalAmount: { $sum: '$amount' },
        avgAmount: { $avg: '$amount' },
        minAmount: { $min: '$amount' },
        maxAmount: { $max: '$amount' },
      },
    },
    { $sort: { _id: 1 } },
  ]);

  return report;
}

/**
 * Generate report based on template and data
 */
function renderReportTemplate(templateName, data) {
  const templatePath = path.join(__dirname, '..', 'views', 'reports', `${templateName}.ejs`);

  if (!fs.existsSync(templatePath)) {
    throw new Error(`Report template not found: ${templateName}`);
  }

  const templateContent = fs.readFileSync(templatePath, 'utf8');
  const rendered = ejs.render(templateContent, data, {
    filename: templatePath,
  });

  return rendered;
}

module.exports = {
  generatePDF,
  generateFinancialReport,
  renderReportTemplate,
};
