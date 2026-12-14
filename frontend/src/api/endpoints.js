import client from './client';

export const authApi = {
  register: (data) => client.post('/auth/register', data),
  login: (data) => client.post('/auth/login', data),
  logout: () => client.post('/auth/logout'),
  me: () => client.get('/auth/me'),
  forgotPassword: (data) => client.post('/auth/forgot-password', data),
  resetPassword: (token, data) => client.post(`/auth/reset-password/${token}`, data),
  signup: (data) => client.post('/auth/signup', data),
  verifyEmail: (data) => client.post('/auth/verify-email', data),
  resendVerification: (data) => client.post('/auth/resend-verification', data),
  updatePreferences: (data) => client.put('/auth/preferences', data),
  changePassword: (data) => client.post('/auth/change-password', data),
};

export const userApi = {
  list: (params) => client.get('/users', { params }),
  create: (data) => client.post('/users', data),
  update: (id, data) => client.put(`/users/${id}`, data),
  resetPassword: (id, data) => client.post(`/users/${id}/reset-password`, data),
  deactivate: (id) => client.post(`/users/${id}/deactivate`),
  approve: (id, data) => client.post(`/users/${id}/approve`, data),
  reject: (id) => client.post(`/users/${id}/reject`),
};

export const permissionApi = {
  mine: () => client.get('/permissions/mine'),
  list: () => client.get('/permissions'),
  update: (role, modules) => client.put('/permissions', { role, modules }),
};

export const customerApi = {
  list: (params) => client.get('/customers', { params }),
  get: (id) => client.get(`/customers/${id}`),
  profile: (id) => client.get(`/customers/${id}/profile`),
  create: (data) => client.post('/customers', data),
  update: (id, data) => client.put(`/customers/${id}`, data),
  setActive: (id, isActive) => client.post(`/customers/${id}/active`, { isActive }),
  archive: (id, data) => client.post(`/customers/${id}/archive`, data),
  restore: (id, data) => client.post(`/customers/${id}/restore`, data),
  deleteCustomer: (id, data) => client.delete(`/customers/${id}`, { data }),
  uploadDocs: (id, formData) => client.post(`/customers/${id}/documents`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
  removeDoc: (id, fileId) => client.delete(`/customers/${id}/documents/${fileId}`),
};

export const buyerApi = {
  list: (params) => client.get('/buyers', { params }),
  get: (id) => client.get(`/buyers/${id}`),
  create: (data) => client.post('/buyers', data),
  update: (id, data) => client.put(`/buyers/${id}`, data),
  archive: (id, data) => client.post(`/buyers/${id}/archive`, data),
  restore: (id, data) => client.post(`/buyers/${id}/restore`, data),
  deleteBuyer: (id, data) => client.delete(`/buyers/${id}`, { data }),
  listEnquiries: (params) => client.get('/buyers/enquiries', { params }),
  getEnquiry: (id) => client.get(`/buyers/enquiries/${id}`),
  createEnquiry: (data) => client.post('/buyers/enquiries', data),
  updateEnquiry: (id, data) => client.put(`/buyers/enquiries/${id}`, data),
  negotiate: (id, data) => client.post(`/buyers/enquiries/${id}/negotiate`, data),
  updateEnquiryStatus: (id, status) => client.post(`/buyers/enquiries/${id}/status`, { status }),
  convertEnquiryToBuyer: (id) => client.post(`/buyers/enquiries/${id}/convert-to-buyer`),
  deleteEnquiry: (id, data) => client.delete(`/buyers/enquiries/${id}`, { data }),
};

export const salesInquiryApi = {
  list: (params) => client.get('/sales-inquiries', { params }),
  get: (id) => client.get(`/sales-inquiries/${id}`),
  create: (data) => client.post('/sales-inquiries', data),
  update: (id, data) => client.put(`/sales-inquiries/${id}`, data),
  updateStatus: (id, data) => client.post(`/sales-inquiries/${id}/status`, data),
  recordFollowUpOutcome: (id, data) => client.post(`/sales-inquiries/${id}/follow-up-outcome`, data),
  listAlerts: (id) => client.get(`/sales-inquiries/${id}/alerts`),
  retryWhatsAppAlert: (id, alertId) => client.post(`/sales-inquiries/${id}/alerts/${alertId}/retry-whatsapp`),
  convertToBuyer: (id) => client.post(`/sales-inquiries/${id}/convert-to-buyer`),
  deleteInquiry: (id, data) => client.delete(`/sales-inquiries/${id}`, { data }),
};

export const itemApi = {
  list: (params) => client.get('/items', { params }),
  get: (id) => client.get(`/items/${id}`),
  create: (data) => client.post('/items', data),
  update: (id, data) => client.put(`/items/${id}`, data),
  archive: (id, data) => client.post(`/items/${id}/archive`, data),
  restore: (id, data) => client.post(`/items/${id}/restore`, data),
  deleteItem: (id, data) => client.delete(`/items/${id}`, { data }),
  changeStatus: (id, data) => client.post(`/items/${id}/status`, data),
  moveLocation: (id, data) => client.post(`/items/${id}/move-location`, data),
  costSheet: (id) => client.get(`/items/${id}/cost-sheet`),
  history: (id) => client.get(`/items/${id}/history`),
  addMedia: (id, formData) => client.post(`/items/${id}/media`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
  removeMedia: (id, fileId) => client.delete(`/items/${id}/media/${fileId}`),
  exportPdfPath: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
    return qs ? `/items/export/pdf?${qs}` : '/items/export/pdf';
  },
  statusCounts: (params) => client.get('/items/status-counts', { params }),
};

export const warehouseApi = {
  listLocations: (params) => client.get('/warehouse/locations', { params }),
  createLocation: (data) => client.post('/warehouse/locations', data),
  updateLocation: (id, data) => client.put(`/warehouse/locations/${id}`, data),
  archiveLocation: (id, data) => client.post(`/warehouse/locations/${id}/archive`, data),
  restoreLocation: (id, data) => client.post(`/warehouse/locations/${id}/restore`, data),
  deleteLocation: (id, data) => client.delete(`/warehouse/locations/${id}`, { data }),
  occupancyMap: () => client.get('/warehouse/occupancy-map'),
  rentalReport: (params) => client.get('/warehouse/rental-report', { params }),
};

export const ownerRentApi = {
  pending: () => client.get('/owner-rent/pending'),
  spaceHistory: (ownerId) => client.get(`/owner-rent/${ownerId}/space`),
  createSpaceRecord: (ownerId, data) => client.post(`/owner-rent/${ownerId}/space`, data),
  ledger: (ownerId, params) => client.get(`/owner-rent/${ownerId}/ledger`, { params }),
  payments: (ownerId) => client.get(`/owner-rent/${ownerId}/payments`),
  createPayment: (ownerId, data) => client.post(`/owner-rent/${ownerId}/payments`, data),
  voidPayment: (ownerId, paymentId, data) => client.post(`/owner-rent/${ownerId}/payments/${paymentId}/void`, data),
};

export const expenseApi = {
  list: (params) => client.get('/expenses', { params }),
  create: (data) => client.post('/expenses', data),
  update: (id, data) => client.put(`/expenses/${id}`, data),
  archive: (id, data) => client.post(`/expenses/${id}/archive`, data),
  restore: (id, data) => client.post(`/expenses/${id}/restore`, data),
  addReceipts: (id, formData) => client.post(`/expenses/${id}/receipts`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
};

export const refurbishmentApi = {
  list: (params) => client.get('/refurbishments', { params }),
  create: (data) => client.post('/refurbishments', data),
  update: (id, data) => client.put(`/refurbishments/${id}`, data),
  start: (id) => client.post(`/refurbishments/${id}/start`),
  complete: (id, data) => client.post(`/refurbishments/${id}/complete`, data),
  approve: (id) => client.post(`/refurbishments/${id}/approve`),
  addPhotos: (id, formData) => client.post(`/refurbishments/${id}/photos`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
};

export const saleProposalApi = {
  list: (params) => client.get('/sale-proposals', { params }),
  get: (id) => client.get(`/sale-proposals/${id}`),
  create: (data) => client.post('/sale-proposals', data),
  createDraft: (data) => client.post('/sale-proposals/draft', data),
  updateDraft: (id, data) => client.put(`/sale-proposals/${id}`, data),
  submitDraft: (id) => client.post(`/sale-proposals/${id}/submit`),
  submitForApproval: (id) => client.post(`/sale-proposals/${id}/submit-for-approval`),
  cancel: (id) => client.post(`/sale-proposals/${id}/cancel`),
  deleteProposal: (id, data) => client.delete(`/sale-proposals/${id}`, { data }),
};

export const approvalApi = {
  pending: () => client.get('/approvals/pending'),
  list: (params) => client.get('/approvals', { params }),
  decide: (id, data) => client.post(`/approvals/${id}/decide`, data),
};

export const invoiceApi = {
  list: (params) => client.get('/invoices', { params }),
  get: (id) => client.get(`/invoices/${id}`),
  createFromProposal: (data) => client.post('/invoices/from-proposal', data),
  createDirect: (data) => client.post('/invoices/direct', data),
  createCombined: (data) => client.post('/invoices/combined', data),
  createQuotation: (data) => client.post('/invoices/quotation', data),
  void: (id, data) => client.post(`/invoices/${id}/void`, data),
  deleteInvoice: (id, data) => client.delete(`/invoices/${id}`, { data }),
  // Phase G: format is 'a4' (default) or 'a5', validated server-side.
  pdfPath: (id, format = 'a4') => `/invoices/${id}/pdf?format=${format}`,
};

export const paymentApi = {
  list: (params) => client.get('/payments', { params }),
  create: (data) => client.post('/payments', data),
  void: (id, data) => client.post(`/payments/${id}/void`, data),
  receiptPath: (id) => `/payments/${id}/receipt`,
  addProof: (id, formData) => client.post(`/payments/${id}/proof`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
};

export const paymentAllocationApi = {
  list: (params) => client.get('/payment-allocations', { params }),
  create: (data) => client.post('/payment-allocations', data),
  invoiceSummary: (invoiceId) => client.get(`/payment-allocations/invoice/${invoiceId}/summary`),
};

export const salesAgentApi = {
  list: (params) => client.get('/sales-agents', { params }),
  get: (id) => client.get(`/sales-agents/${id}`),
  create: (data) => client.post('/sales-agents', data),
  update: (id, data) => client.put(`/sales-agents/${id}`, data),
  updateCommission: (id, data) => client.put(`/sales-agents/${id}/commission`, data),
  resetPassword: (id, data) => client.post(`/sales-agents/${id}/reset-password`, data),
  archive: (id, data) => client.post(`/sales-agents/${id}/archive`, data),
  restore: (id, data) => client.post(`/sales-agents/${id}/restore`, data),
  deleteAgent: (id, data) => client.delete(`/sales-agents/${id}`, { data }),
};

export const agentPortalApi = {
  dashboard: () => client.get('/agent-portal/dashboard'),
  commissions: (params) => client.get('/agent-portal/commissions', { params }),
  owners: () => client.get('/agent-portal/owners'),
  owner: (ownerId) => client.get(`/agent-portal/owners/${ownerId}`),
  buyers: () => client.get('/agent-portal/buyers'),
  buyer: (buyerId) => client.get(`/agent-portal/buyers/${buyerId}`),
  sales: (params) => client.get('/agent-portal/sales', { params }),
  invoices: (params) => client.get('/agent-portal/invoices', { params }),
  invoice: (id) => client.get(`/agent-portal/invoices/${id}`),
  invoicePdfPath: (id) => `/agent-portal/invoices/${id}/pdf`,
  performance: (params) => client.get('/agent-portal/performance', { params }),
  leads: () => client.get('/agent-portal/leads'),
  recordLeadFollowUpOutcome: (id, data) => client.post(`/agent-portal/leads/${id}/follow-up-outcome`, data),
};

export const agentRecoveryApi = {
  mine: () => client.get('/agent-commission-recoveries/mine'),
};

export const agentCommissionApi = {
  list: (params) => client.get('/agent-commissions', { params }),
  pay: (id, data) => client.post(`/agent-commissions/${id}/pay`, data),
  reverse: (id, data) => client.post(`/agent-commissions/${id}/reverse`, data),
};

export const buyerAdvanceLedgerApi = {
  list: (buyerId) => client.get(`/buyer-advance-ledger/${buyerId}`),
  refund: (buyerId, data) => client.post(`/buyer-advance-ledger/${buyerId}/refund`, data),
};

export const settlementApi = {
  list: (params) => client.get('/settlements', { params }),
  create: (data) => client.post('/settlements', data),
  settle: (id, data) => client.post(`/settlements/${id}/settle`, data),
  ledger: (id) => client.get(`/settlements/${id}/ledger`),
  reverse: (id, data) => client.post(`/settlements/${id}/reverse`, data),
};

export const agentCommissionRecoveryApi = {
  list: (params) => client.get('/agent-commission-recoveries', { params }),
  get: (id) => client.get(`/agent-commission-recoveries/${id}`),
  addReceipt: (id, data) => client.post(`/agent-commission-recoveries/${id}/receipt`, data),
  cancel: (id, data) => client.post(`/agent-commission-recoveries/${id}/cancel`, data),
  writeOff: (id, data) => client.post(`/agent-commission-recoveries/${id}/write-off`, data),
};

export const ownerSettlementRecoveryApi = {
  list: (params) => client.get('/owner-settlement-recoveries', { params }),
  get: (id) => client.get(`/owner-settlement-recoveries/${id}`),
  addReceipt: (id, data) => client.post(`/owner-settlement-recoveries/${id}/receipt`, data),
  cancel: (id, data) => client.post(`/owner-settlement-recoveries/${id}/cancel`, data),
  writeOff: (id, data) => client.post(`/owner-settlement-recoveries/${id}/write-off`, data),
};

export const dispatchApi = {
  list: (params) => client.get('/dispatches', { params }),
  get: (id) => client.get(`/dispatches/${id}`),
  create: (data) => client.post('/dispatches', data),
  update: (id, data) => client.put(`/dispatches/${id}`, data),
  schedule: (id, data) => client.post(`/dispatches/${id}/schedule`, data),
  markDispatched: (id, data) => client.post(`/dispatches/${id}/dispatch`, data),
  confirmDelivery: (id) => client.post(`/dispatches/${id}/confirm-delivery`),
  close: (id) => client.post(`/dispatches/${id}/close`),
  addProof: (id, formData) => client.post(`/dispatches/${id}/proof`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
  removeProof: (id, fileId) => client.delete(`/dispatches/${id}/proof/${fileId}`),
  pdfPath: (id) => `/dispatches/${id}/pdf`,
};

export const combinedDispatchApi = {
  list: (params) => client.get('/combined-dispatches', { params }),
  get: (id) => client.get(`/combined-dispatches/${id}`),
  create: (data) => client.post('/combined-dispatches', data),
  update: (id, data) => client.put(`/combined-dispatches/${id}`, data),
  schedule: (id, data) => client.post(`/combined-dispatches/${id}/schedule`, data),
  markDispatched: (id, data) => client.post(`/combined-dispatches/${id}/dispatch`, data),
  confirmDelivery: (id) => client.post(`/combined-dispatches/${id}/confirm-delivery`),
  close: (id) => client.post(`/combined-dispatches/${id}/close`),
};

export const reportApi = {
  inventory: (params) => client.get('/reports/inventory', { params }),
  ownerWiseInventory: (params) => client.get('/reports/inventory/owner-wise', { params }),
  costSheet: (params) => client.get('/reports/cost-sheet', { params }),
  expenses: (params) => client.get('/reports/expenses', { params }),
  refurbishment: (params) => client.get('/reports/refurbishment', { params }),
  sales: (params) => client.get('/reports/sales', { params }),
  pendingApprovals: () => client.get('/reports/pending-approvals'),
  outstandingPayments: () => client.get('/reports/outstanding-payments'),
  settlements: (params) => client.get('/reports/settlements', { params }),
  dispatch: (params) => client.get('/reports/dispatch', { params }),
  audit: (params) => client.get('/reports/audit', { params }),
  pdfPath: (path, params) => {
    const qs = new URLSearchParams({ ...params, format: 'pdf' }).toString();
    return `${path}?${qs}`;
  },
  // Phase 7 (Multi-Owner Reports & Dashboard).
  masterSales: (params) => client.get('/reports/master-sales', { params }),
  ownerWiseSales: (params) => client.get('/reports/owner-wise-sales', { params }),
  buyerPayments: (params) => client.get('/reports/buyer-payments', { params }),
  paymentAllocations: (params) => client.get('/reports/payment-allocations', { params }),
  ownerCommission: (params) => client.get('/reports/owner-commission', { params }),
  ownerSettlement: (params) => client.get('/reports/owner-settlement', { params }),
  combinedDispatch: (params) => client.get('/reports/combined-dispatch', { params }),
  hrMartIncome: (params) => client.get('/reports/hr-mart-income', { params }),
  exportPath: (path, params, format) => {
    const qs = new URLSearchParams({ ...params, format }).toString();
    return `${path}?${qs}`;
  },
};

export const dashboardApi = {
  get: () => client.get('/dashboard'),
};

export const settingsApi = {
  get: () => client.get('/settings'),
  update: (data) => client.put('/settings', data),
};

export const uploadApi = {
  upload: (folder, formData) => client.post(`/uploads/${folder}`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
  remove: (publicId) => client.delete(`/uploads/${encodeURIComponent(publicId)}`),
};
