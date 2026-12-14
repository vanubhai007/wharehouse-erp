// Central place for enums and CONFIGURABLE business-rule defaults.
// Values marked "CONFIRM WITH BUSINESS" are safe defaults chosen because no
// confirmed rule was provided. They can be overridden per-tenant via the
// Settings document (see models/Settings.js) without code changes.

const ROLES = {
  ADMIN: 'Admin',
  WAREHOUSE_MANAGER: 'Warehouse Manager',
  WAREHOUSE_STAFF: 'Warehouse Staff',
  ACCOUNTS: 'Accounts',
  SALES_MANAGER: 'Sales/Buyer Manager',
  OWNER_APPROVER: 'Owner/Approver',
  SALES_AGENT: 'Sales Agent',
};

const ALL_ROLES = Object.values(ROLES);

// Roles allowed to view and decide the approval queue on behalf of an owner.
const APPROVAL_ROLES = [ROLES.OWNER_APPROVER, ROLES.WAREHOUSE_MANAGER, ROLES.ADMIN];

// Roles allowed to view each group of reports (and the matching dashboard
// figures). Based on who manages the underlying data, plus Owner/Approver
// for oversight. Mirrored in frontend/src/pages/reports/ReportsHub.jsx.
const REPORT_ACCESS = {
  operational: ALL_ROLES,
  costs: [ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER, ROLES.ACCOUNTS, ROLES.OWNER_APPROVER],
  sales: [ROLES.ADMIN, ROLES.ACCOUNTS, ROLES.SALES_MANAGER, ROLES.OWNER_APPROVER],
  finance: [ROLES.ADMIN, ROLES.ACCOUNTS, ROLES.OWNER_APPROVER],
  audit: [ROLES.ADMIN],
};

const ITEM_STATUS = [
  'Handover Pending',
  'Received',
  'In Warehouse',
  'Under Refurbishment',
  'Available for Sale',
  'Sale Proposed',
  'Approval Pending',
  'Approved',
  'Sold',
  'Dispatch Pending',
  'Dispatched',
  'Closed',
];

// Allowed forward transitions. Admin/Warehouse Manager may also move an item
// back one step (e.g. to correct a mistake); that is enforced in the
// controller, not here.
const ITEM_STATUS_TRANSITIONS = {
  'Handover Pending': ['Received'],
  Received: ['In Warehouse'],
  'In Warehouse': ['Under Refurbishment', 'Available for Sale'],
  'Under Refurbishment': ['In Warehouse', 'Available for Sale'],
  'Available for Sale': ['Sale Proposed'],
  'Sale Proposed': ['Approval Pending', 'Available for Sale'],
  'Approval Pending': ['Approved', 'Available for Sale'],
  Approved: ['Sold', 'Available for Sale'],
  Sold: ['Dispatch Pending'],
  'Dispatch Pending': ['Dispatched'],
  Dispatched: ['Closed'],
  Closed: [],
};

// A sale that has gone all the way through: used to hide these items from
// the default active Inventory List (opt-in via ?excludeCompleted=true -
// see itemController.js's buildItemFilter) without changing ITEM_STATUS or
// any existing transition/filter behavior.
const COMPLETED_ITEM_STATUSES = ['Sold', 'Dispatch Pending', 'Dispatched', 'Closed'];

const EXPENSE_CATEGORIES = [
  'Warehouse Rental',
  'Refurbishment',
  'Marketing',
  'Inbound Logistics',
  'Outbound Logistics',
  'Commission',
  'Other',
];

const PAYMENT_STATUS = ['Unpaid', 'Partially Paid', 'Paid'];

const PAYMENT_DIRECTION = ['Receivable', 'Payable']; // from buyer / to owner

const DISPATCH_STATUS = ['Pending', 'Scheduled', 'Dispatched', 'Delivered', 'Closed'];

const CUSTOMER_TYPES = ['Individual Owner', 'Business Owner', 'Buyer', 'Vendor'];

// A Sales Inquiry is a general lead/prospect inquiry - it may or may not
// already be tied to a registered Buyer record (see models/SalesInquiry.js).
const SALES_INQUIRY_SOURCE = ['Website', 'Phone', 'Walk-in', 'Email', 'Referral', 'Other'];
// 'Waiting for Stock' and 'Newly Available' added for the Lead-to-Stock
// Availability Alert feature - appended, not inserted, so existing stored
// values and array-index assumptions elsewhere are unaffected.
const SALES_INQUIRY_STATUS = ['New', 'Contacted', 'Qualified', 'Converted', 'Closed', 'Lost', 'Waiting for Stock', 'Newly Available'];
const INQUIRY_PRIORITY = ['Low', 'Medium', 'High'];
const BUYER_ENQUIRY_STATUS = ['Open', 'Negotiating', 'Converted', 'Closed'];

// Lead-to-Stock Availability Alert feature (Phase A onward).
const STOCK_MATCH_TYPES = ['Strict', 'Flexible'];
const FOLLOW_UP_OUTCOMES = ['Contacted', 'Interested', 'Not Interested', 'Follow-up Required', 'Converted to Sale'];
const WHATSAPP_ALERT_STATUS = ['NotSent', 'DemoSent', 'Sent', 'Failed'];

// Default configurable business rules (see Settings model for live values).
const DEFAULT_SETTINGS = {
  // CONFIRM WITH BUSINESS: rate per sq.ft per month used when a warehouse
  // zone does not define its own rate.
  defaultRatePerSqFtPerMonth: 10,
  // CONFIRM WITH BUSINESS: rental is billed pro-rata by calendar day.
  // 0 = use the actual number of days in each calendar month as the
  // denominator (28/29/30/31). Set to a fixed number (e.g. 30) to instead
  // always divide by a flat 30-day month.
  rentalDaysPerMonth: 0,
  // CONFIRM WITH BUSINESS: GST rate applied when an item/invoice does not
  // specify its own rate.
  defaultGstPercent: 18,
  // CONFIRM WITH BUSINESS: default commission charged to the owner on sale.
  defaultCommissionPercent: 10,
  defaultCommissionType: 'percent', // 'percent' | 'fixed'
  invoicePrefix: 'HRW-INV-',
  quotationPrefix: 'HRW-QTN-',
  dispatchNotePrefix: 'HRW-DSP-',
  companyName: 'HR Warehouse',
  companyAddress: 'Add your registered business address in Settings',
  companyGstin: '',
  companyPhone: '',
  companyEmail: '',
  customerSupportPhone: '',
};

// Roles allowed to READ each category of company settings (Task 4 - Company
// Settings Access Control). Admin always sees every field regardless of this
// map; PUT /api/settings stays Admin-only for every category (see
// settingsRoutes.js) - this map only governs what GET returns to other roles.
const SETTINGS_ACCESS = {
  company: [ROLES.ADMIN], // sensitive - never exposed to any other role
  rental: [ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER, ROLES.ACCOUNTS, ROLES.OWNER_APPROVER],
  tax: [ROLES.ADMIN, ROLES.ACCOUNTS, ROLES.SALES_MANAGER, ROLES.OWNER_APPROVER],
  numbering: [ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER, ROLES.ACCOUNTS, ROLES.SALES_MANAGER],
};

// Maps each Settings model field to the SETTINGS_ACCESS category that
// governs who may read it.
// Phase D-2: the dynamic Role x Module permission matrix. Sales Agent is
// deliberately excluded (Decision A) - its access stays governed solely by
// SALES_AGENT_ALLOWED_BASE_PATHS and the Agent Portal's own self-scoping,
// never by this matrix. Financial/recovery/approval/auth/user-management/
// settings/upload/report/dashboard routes are deliberately excluded too
// (Decision B) - they keep their existing hardcoded authorize() calls,
// completely untouched. The 11 modules below and their current, re-derived
// hardcoded role sets become this matrix's seed data - see
// scripts/seedRolePermissions.js.
const PERMISSION_ROLES = ALL_ROLES.filter((r) => r !== ROLES.SALES_AGENT);

const PERMISSION_MODULES = [
  'customers',
  'buyers',
  'buyerEnquiries', // deliberately separate from 'buyers' - Decision D
  'salesAgents',
  'items',
  'warehouseLocations',
  'expenses',
  'refurbishment',
  'saleProposals',
  'salesInquiries',
  'dispatch',
  // Added for Permanent Invoice Delete only - no other invoice route is
  // governed by this module; create/edit/singleDelete/restore on its own
  // module entry below exist purely for Admin's Manage Permissions UI and
  // are otherwise unused.
  'invoices',
  // Owner Space Rent Management, Phase 1a. 'create' governs both space
  // records and rent payments; 'singleDelete' governs voiding a rent
  // payment (same slot convention as every other void/archive action in
  // this matrix). No bulkDelete/restore meaning exists for this module.
  'ownerRent',
];

const PERMISSION_ACTIONS = ['view', 'create', 'edit', 'singleDelete', 'bulkDelete', 'restore'];

// Page sizes the invoice PDF endpoint accepts (Phase G). 'a4' is the
// default when the query param is omitted; any other value is a 400, never
// silently coerced.
const INVOICE_PDF_FORMATS = ['a4', 'a5'];

const SETTINGS_FIELD_CATEGORIES = {
  companyName: 'company',
  companyAddress: 'company',
  companyGstin: 'company',
  companyPhone: 'company',
  companyEmail: 'company',
  companyLogoUrl: 'company',
  // Phase G: Invoice Branding - all in the same Admin-only 'company'
  // category as the fields above, so no new access-control logic is needed.
  companyPan: 'company',
  bankDetails: 'company',
  upiQrUrl: 'company',
  authorizedSignatureUrl: 'company',
  invoiceTermsAndConditions: 'company',
  invoiceFooterText: 'company',
  defaultRatePerSqFtPerMonth: 'rental',
  rentalDaysPerMonth: 'rental',
  defaultGstPercent: 'tax',
  defaultCommissionPercent: 'tax',
  defaultCommissionType: 'tax',
  invoicePrefix: 'numbering',
  quotationPrefix: 'numbering',
  dispatchNotePrefix: 'numbering',
};

module.exports = {
  ROLES,
  ALL_ROLES,
  APPROVAL_ROLES,
  REPORT_ACCESS,
  SETTINGS_ACCESS,
  SETTINGS_FIELD_CATEGORIES,
  ITEM_STATUS,
  ITEM_STATUS_TRANSITIONS,
  COMPLETED_ITEM_STATUSES,
  EXPENSE_CATEGORIES,
  PAYMENT_STATUS,
  PAYMENT_DIRECTION,
  DISPATCH_STATUS,
  CUSTOMER_TYPES,
  SALES_INQUIRY_SOURCE,
  SALES_INQUIRY_STATUS,
  INQUIRY_PRIORITY,
  BUYER_ENQUIRY_STATUS,
  DEFAULT_SETTINGS,
  PERMISSION_ROLES,
  PERMISSION_MODULES,
  PERMISSION_ACTIONS,
  STOCK_MATCH_TYPES,
  FOLLOW_UP_OUTCOMES,
  WHATSAPP_ALERT_STATUS,
  INVOICE_PDF_FORMATS,
};
