const express = require('express');
const cors = require('cors');
const morgan = require('morgan');

const { notFound, errorHandler } = require('./middleware/errorHandler');
const { parseTrustProxy } = require('./middleware/rateLimit');

const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const salesAgentRoutes = require('./routes/salesAgentRoutes');
const agentCommissionRoutes = require('./routes/agentCommissionRoutes');
const agentCommissionRecoveryRoutes = require('./routes/agentCommissionRecoveryRoutes');
const ownerSettlementRecoveryRoutes = require('./routes/ownerSettlementRecoveryRoutes');
const agentPortalRoutes = require('./routes/agentPortalRoutes');
const customerRoutes = require('./routes/customerRoutes');
const buyerRoutes = require('./routes/buyerRoutes');
const itemRoutes = require('./routes/itemRoutes');
const warehouseRoutes = require('./routes/warehouseRoutes');
const expenseRoutes = require('./routes/expenseRoutes');
const refurbishmentRoutes = require('./routes/refurbishmentRoutes');
const saleProposalRoutes = require('./routes/saleProposalRoutes');
const salesInquiryRoutes = require('./routes/salesInquiryRoutes');
const approvalRoutes = require('./routes/approvalRoutes');
const invoiceRoutes = require('./routes/invoiceRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const paymentAllocationRoutes = require('./routes/paymentAllocationRoutes');
const buyerAdvanceLedgerRoutes = require('./routes/buyerAdvanceLedgerRoutes');
const settlementRoutes = require('./routes/settlementRoutes');
const ownerRentRoutes = require('./routes/ownerRentRoutes');
const dispatchRoutes = require('./routes/dispatchRoutes');
const combinedDispatchRoutes = require('./routes/combinedDispatchRoutes');
const reportRoutes = require('./routes/reportRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const settingsRoutes = require('./routes/settingsRoutes');
const uploadRoutes = require('./routes/uploadRoutes');
const permissionRoutes = require('./routes/permissionRoutes');

const app = express();

// Trusted reverse-proxy hops in front of the app (TRUST_PROXY, e.g. 1 on
// Render) so req.ip - used by the auth rate limits - is the real client.
// Unset or invalid means X-Forwarded-For is not trusted at all.
const trustProxyHops = parseTrustProxy(process.env.TRUST_PROXY);
if (trustProxyHops > 0) app.set('trust proxy', trustProxyHops);

const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:5173').split(',');
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));
if (process.env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

app.get('/api/health', (req, res) => {
  res.json({ success: true, message: 'HR Warehouse ERP API is running', time: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/sales-agents', salesAgentRoutes);
app.use('/api/agent-commissions', agentCommissionRoutes);
app.use('/api/agent-commission-recoveries', agentCommissionRecoveryRoutes);
app.use('/api/owner-settlement-recoveries', ownerSettlementRecoveryRoutes);
app.use('/api/agent-portal', agentPortalRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/buyers', buyerRoutes);
app.use('/api/items', itemRoutes);
app.use('/api/warehouse', warehouseRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/refurbishments', refurbishmentRoutes);
app.use('/api/sale-proposals', saleProposalRoutes);
app.use('/api/sales-inquiries', salesInquiryRoutes);
app.use('/api/approvals', approvalRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/payment-allocations', paymentAllocationRoutes);
app.use('/api/buyer-advance-ledger', buyerAdvanceLedgerRoutes);
app.use('/api/settlements', settlementRoutes);
app.use('/api/owner-rent', ownerRentRoutes);
app.use('/api/dispatches', dispatchRoutes);
app.use('/api/combined-dispatches', combinedDispatchRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/permissions', permissionRoutes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
