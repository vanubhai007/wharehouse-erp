const mongoose = require('mongoose');
const { DEFAULT_SETTINGS } = require('../config/constants');

// Single-document collection holding configurable business rules
// (rental rate, GST%, commission%, invoice numbering prefixes, company info).
// All values here are safe defaults - CONFIRM actual business rules with the
// customer and update via the Settings admin screen / PUT /api/settings.
const settingsSchema = new mongoose.Schema(
  {
    singleton: { type: String, default: 'default', unique: true },
    defaultRatePerSqFtPerMonth: { type: Number, default: DEFAULT_SETTINGS.defaultRatePerSqFtPerMonth },
    rentalDaysPerMonth: { type: Number, default: DEFAULT_SETTINGS.rentalDaysPerMonth },
    defaultGstPercent: { type: Number, default: DEFAULT_SETTINGS.defaultGstPercent },
    defaultCommissionPercent: { type: Number, default: DEFAULT_SETTINGS.defaultCommissionPercent },
    defaultCommissionType: { type: String, enum: ['percent', 'fixed'], default: DEFAULT_SETTINGS.defaultCommissionType },
    invoicePrefix: { type: String, default: DEFAULT_SETTINGS.invoicePrefix },
    quotationPrefix: { type: String, default: DEFAULT_SETTINGS.quotationPrefix },
    dispatchNotePrefix: { type: String, default: DEFAULT_SETTINGS.dispatchNotePrefix },
    companyName: { type: String, default: DEFAULT_SETTINGS.companyName },
    companyAddress: { type: String, default: DEFAULT_SETTINGS.companyAddress },
    companyGstin: { type: String, default: DEFAULT_SETTINGS.companyGstin },
    companyPhone: { type: String, default: DEFAULT_SETTINGS.companyPhone },
    companyEmail: { type: String, default: DEFAULT_SETTINGS.companyEmail },
    companyLogoUrl: { type: String, default: '' },
    // Phase G: Invoice Branding. companyPan plus the fields below join the
    // existing 'company' SETTINGS_ACCESS category (Admin-only, see
    // constants.js) with no new permission plumbing needed. upiQrUrl and
    // authorizedSignatureUrl are plain image URLs validated the same way as
    // companyLogoUrl (see utils/fileRefs.js) - a static uploaded image, not
    // a dynamically generated payment QR.
    companyPan: { type: String, default: '' },
    bankDetails: {
      accountName: { type: String, default: '' },
      accountNumber: { type: String, default: '' },
      ifsc: { type: String, default: '' },
      bankName: { type: String, default: '' },
      branch: { type: String, default: '' },
    },
    upiQrUrl: { type: String, default: '' },
    authorizedSignatureUrl: { type: String, default: '' },
    invoiceTermsAndConditions: { type: String, default: '' },
    invoiceFooterText: { type: String, default: '' },
    // Global customer support number, Admin-managed, shown in the Sales
    // Agent Portal (never exposed through the generic SETTINGS_ACCESS
    // category system - Sales Agent isn't part of that at all; the Agent
    // Portal reads this one field directly instead).
    customerSupportPhone: { type: String, default: DEFAULT_SETTINGS.customerSupportPhone },
  },
  { timestamps: true }
);

async function getSettings() {
  let settings = await mongoose.model('Settings').findOne({ singleton: 'default' });
  if (!settings) {
    settings = await mongoose.model('Settings').create({ singleton: 'default' });
  }
  return settings;
}

settingsSchema.statics.getSettings = getSettings;

module.exports = mongoose.model('Settings', settingsSchema);
