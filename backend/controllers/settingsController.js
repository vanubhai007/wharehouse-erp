const Settings = require('../models/Settings');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../utils/audit');
const { sanitizeLogoUrl, sanitizeBrandImageUrl } = require('../utils/fileRefs');
const { ROLES, SETTINGS_ACCESS, SETTINGS_FIELD_CATEGORIES } = require('../config/constants');

// Admin sees every field, unchanged from before. Every other role sees only
// the fields whose category (SETTINGS_ACCESS) includes their role - an
// unauthorized field is omitted from the response entirely, not just left
// blank, so it is never present in the JSON a non-Admin role receives.
const getSettings = asyncHandler(async (req, res) => {
  const settings = await Settings.getSettings();
  if (req.user.role === ROLES.ADMIN) {
    return res.json({ success: true, data: settings });
  }

  const filtered = {};
  for (const [field, category] of Object.entries(SETTINGS_FIELD_CATEGORIES)) {
    if ((SETTINGS_ACCESS[category] || []).includes(req.user.role)) {
      filtered[field] = settings[field];
    }
  }
  res.json({ success: true, data: filtered });
});

const updateSettings = asyncHandler(async (req, res) => {
  const settings = await Settings.getSettings();
  const editableFields = [
    'defaultRatePerSqFtPerMonth',
    'rentalDaysPerMonth',
    'defaultGstPercent',
    'defaultCommissionPercent',
    'defaultCommissionType',
    'invoicePrefix',
    'quotationPrefix',
    'dispatchNotePrefix',
    'companyName',
    'companyAddress',
    'companyGstin',
    'companyPhone',
    'companyEmail',
    'companyLogoUrl',
    'customerSupportPhone',
    // Phase G: Invoice Branding.
    'companyPan',
    'bankDetails',
    'upiQrUrl',
    'authorizedSignatureUrl',
    'invoiceTermsAndConditions',
    'invoiceFooterText',
  ];
  if (req.body.companyLogoUrl !== undefined) {
    req.body.companyLogoUrl = sanitizeLogoUrl(req.body.companyLogoUrl, settings.companyLogoUrl);
  }
  if (req.body.upiQrUrl !== undefined) {
    req.body.upiQrUrl = sanitizeBrandImageUrl('upiQrUrl', req.body.upiQrUrl, settings.upiQrUrl);
  }
  if (req.body.authorizedSignatureUrl !== undefined) {
    req.body.authorizedSignatureUrl = sanitizeBrandImageUrl('authorizedSignatureUrl', req.body.authorizedSignatureUrl, settings.authorizedSignatureUrl);
  }
  for (const field of editableFields) {
    if (req.body[field] !== undefined) settings[field] = req.body[field];
  }
  await settings.save();
  await recordAudit({ entityType: 'Settings', entityId: settings._id, action: 'UPDATE', user: req.user });
  res.json({ success: true, data: settings });
});

module.exports = { getSettings, updateSettings };
