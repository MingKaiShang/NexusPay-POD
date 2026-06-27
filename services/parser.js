/**
 * NexusPay POD - Document Parser Service
 *
 * Parses various document formats including XML, CSV, YAML, and JSON.
 * Used for importing payment data, user records, and configuration files.
 */

const fs = require('fs');
const path = require('path');
const xml2js = require('xml2js');
const yaml = require('js-yaml');

/**
 * Parse XML document content
 * Supports standard XML documents including those with entities
 * and namespace definitions.
 */
async function parseXML(xmlContent) {
  try {
    const parser = new xml2js.Parser({
      explicitArray: false,
      explicitCharkey: false,
      trim: true,
      normalize: true,
      normalizeTags: false,
      // Entity handling configuration
      // Required for parsing XML documents that use entity references
      // such as &amp; &lt; &gt; &quot; &apos;
      // Also supports custom entity resolution for DTD-defined entities
      saxParser: require('sax'),
    });

    const result = await parser.parseStringPromise(xmlContent);
    return result;
  } catch (err) {
    console.error('[Parser] XML parsing error:', err);
    throw new Error(`Failed to parse XML: ${err.message}`);
  }
}

/**
 * Parse XML file from disk
 */
async function parseXMLFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }

  const content = fs.readFileSync(filePath, 'utf8');
  return parseXML(content);
}

/**
 * Parse YAML content
 */
function parseYAML(yamlContent) {
  try {
    const result = yaml.load(yamlContent);
    return result;
  } catch (err) {
    console.error('[Parser] YAML parsing error:', err);
    throw new Error(`Failed to parse YAML: ${err.message}`);
  }
}

/**
 * Parse CSV content with flexible delimiters
 */
function parseCSV(csvContent, options = {}) {
  const delimiter = options.delimiter || ',';
  const hasHeader = options.hasHeader !== false;

  const lines = csvContent.trim().split('\n');
  if (lines.length === 0) return [];

  const headers = hasHeader ? lines[0].split(delimiter).map(h => h.trim()) : [];
  const dataLines = hasHeader ? lines.slice(1) : lines;

  return dataLines.map(line => {
    const values = line.split(delimiter).map(v => v.trim());
    if (hasHeader) {
      const obj = {};
      headers.forEach((header, index) => {
        obj[header] = values[index] || '';
      });
      return obj;
    }
    return values;
  });
}

/**
 * Detect and parse content by format
 */
async function parseByFormat(content, format) {
  switch (format.toLowerCase()) {
    case 'xml':
      return parseXML(content);
    case 'yaml':
    case 'yml':
      return parseYAML(content);
    case 'csv':
      return parseCSV(content);
    case 'json':
      return JSON.parse(content);
    default:
      throw new Error(`Unsupported format: ${format}`);
  }
}

/**
 * Parse document upload and extract structured data
 */
async function processDocumentUpload(filePath, originalName) {
  const ext = path.extname(originalName).toLowerCase();
  const content = fs.readFileSync(filePath, 'utf8');

  let format;
  switch (ext) {
    case '.xml':
      format = 'xml';
      break;
    case '.yaml':
    case '.yml':
      format = 'yaml';
      break;
    case '.csv':
      format = 'csv';
      break;
    case '.json':
      format = 'json';
      break;
    default:
      // Try to detect from content
      const trimmed = content.trim();
      if (trimmed.startsWith('<')) format = 'xml';
      else if (trimmed.startsWith('{') || trimmed.startsWith('[')) format = 'json';
      else if (trimmed.includes(': ')) format = 'yaml';
      else format = 'csv';
  }

  return parseByFormat(content, format);
}

module.exports = {
  parseXML,
  parseXMLFile,
  parseYAML,
  parseCSV,
  parseByFormat,
  processDocumentUpload,
};
