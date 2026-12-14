import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { reportApi, customerApi, buyerApi } from '../../api/endpoints';
import { apiErrorMessage, downloadAuthenticated } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';
import { ROLES, ALL_ROLES } from '../../utils/constants';

// Mirrors REPORT_ACCESS in backend/config/constants.js. The backend enforces
// access; this only hides tabs the current role cannot open.
const REPORT_ROLES = {
  operational: ALL_ROLES,
  costs: [ROLES.ADMIN, ROLES.WAREHOUSE_MANAGER, ROLES.ACCOUNTS, ROLES.OWNER_APPROVER],
  sales: [ROLES.ADMIN, ROLES.ACCOUNTS, ROLES.SALES_MANAGER, ROLES.OWNER_APPROVER],
  finance: [ROLES.ADMIN, ROLES.ACCOUNTS, ROLES.OWNER_APPROVER],
  audit: [ROLES.ADMIN],
};

function partyName(p) {
  return p ? p.businessName || p.name || '-' : '-';
}

// Phase 7 (Multi-Owner Reports & Dashboard): matches the enums in
// backend/config/constants.js for the three status filters below.
const PAYMENT_STATUS_OPTIONS = ['Unpaid', 'Partially Paid', 'Paid'];
const SETTLEMENT_STATUS_OPTIONS = ['Pending', 'Partially Settled', 'Settled', 'Reversed'];
const DISPATCH_STATUS_OPTIONS = ['Pending', 'Scheduled', 'Dispatched', 'Delivered', 'Closed'];

function buildReports(t, buyersById) {
  return [
    {
      key: 'inventory', label: t('reports.tab.inventory'), path: '/reports/inventory', fetch: reportApi.inventory,
      roles: REPORT_ROLES.operational,
      pdfName: 'current-inventory-report',
      columns: [
        { header: t('reports.col.itemId'), cell: (r) => r.itemId },
        { header: t('reports.col.name'), cell: (r) => r.name },
        { header: t('reports.col.owner'), cell: (r) => r.owner?.businessName || r.owner?.name },
        { header: t('common.status'), cell: (r) => <StatusBadge status={r.status} /> },
        { header: t('reports.col.location'), cell: (r) => r.currentLocation?.code || '-' },
        { header: t('reports.col.purchaseCost'), cell: (r) => formatCurrency(r.purchaseCost) },
      ],
    },
    {
      key: 'cost-sheet', label: t('reports.tab.costSheet'), path: '/reports/cost-sheet', fetch: reportApi.costSheet,
      roles: REPORT_ROLES.costs,
      pdfName: 'item-wise-cost-sheet',
      rows: (data) => data,
      columns: [
        { header: t('reports.col.item'), cell: (r) => `${r.item.itemId} - ${r.item.name}` },
        { header: t('reports.col.baseCost'), cell: (r) => formatCurrency(r.costSheet.baseCost) },
        { header: t('reports.col.rental'), cell: (r) => formatCurrency(r.costSheet.rental) },
        { header: t('reports.col.refurbishment'), cell: (r) => formatCurrency(r.costSheet.refurbishment) },
        { header: t('reports.col.marketing'), cell: (r) => formatCurrency(r.costSheet.marketing) },
        { header: t('reports.col.logistics'), cell: (r) => formatCurrency(r.costSheet.logistics) },
        { header: t('reports.col.totalCost'), cell: (r) => formatCurrency(r.costSheet.totalCost) },
      ],
    },
    {
      key: 'expenses', label: t('reports.tab.expenses'), path: '/reports/expenses', fetch: reportApi.expenses,
      roles: REPORT_ROLES.costs,
      pdfName: 'expense-report',
      rows: (data) => data.expenses,
      columns: [
        { header: t('reports.col.date'), cell: (r) => formatDate(r.date) },
        { header: t('reports.col.item'), cell: (r) => r.item?.itemId || r.itemSnapshot?.itemId || '-' },
        { header: t('reports.col.category'), cell: (r) => r.category },
        { header: t('reports.col.amount'), cell: (r) => formatCurrency(r.amount) },
        { header: t('reports.col.vendor'), cell: (r) => r.vendor || '-' },
        { header: t('common.status'), cell: (r) => <StatusBadge status={r.paymentStatus} /> },
      ],
    },
    {
      key: 'refurbishment', label: t('reports.tab.refurbishment'), path: '/reports/refurbishment', fetch: reportApi.refurbishment,
      roles: REPORT_ROLES.operational,
      pdfName: 'refurbishment-report',
      columns: [
        { header: t('reports.col.item'), cell: (r) => r.item?.itemId },
        { header: t('reports.col.work'), cell: (r) => r.workDescription },
        { header: t('reports.col.assignedTo'), cell: (r) => r.assignedTo },
        { header: t('reports.col.cost'), cell: (r) => formatCurrency(r.repairCost) },
        { header: t('common.status'), cell: (r) => <StatusBadge status={r.status} /> },
      ],
    },
    {
      key: 'sales', label: t('reports.tab.sales'), path: '/reports/sales', fetch: reportApi.sales,
      roles: REPORT_ROLES.sales,
      pdfName: 'sales-report',
      rows: (data) => data.proposals,
      columns: [
        { header: t('reports.col.proposalNumber'), cell: (r) => r.proposalNumber },
        { header: t('reports.col.item'), cell: (r) => r.item?.itemId },
        { header: t('reports.col.buyer'), cell: (r) => r.buyer?.businessName || r.buyer?.name },
        { header: t('reports.col.price'), cell: (r) => formatCurrency(r.proposedPrice) },
        { header: t('reports.col.margin'), cell: (r) => formatCurrency(r.marginAmount) },
        { header: t('common.status'), cell: (r) => <StatusBadge status={r.status} /> },
      ],
    },
    {
      key: 'pending-approvals', label: t('reports.tab.pendingApprovals'), path: '/reports/pending-approvals', fetch: reportApi.pendingApprovals,
      roles: REPORT_ROLES.operational,
      pdfName: 'pending-approvals',
      columns: [
        { header: t('reports.col.proposalNumber'), cell: (r) => r.saleProposal?.proposalNumber },
        { header: t('reports.col.requested'), cell: (r) => formatDate(r.requestedAt) },
        { header: t('reports.col.decision'), cell: (r) => <StatusBadge status={r.decision} /> },
      ],
    },
    {
      key: 'outstanding', label: t('reports.tab.outstanding'), path: '/reports/outstanding-payments', fetch: reportApi.outstandingPayments,
      roles: REPORT_ROLES.finance,
      pdfName: 'outstanding-payments',
      rows: (data) => data.invoices,
      columns: [
        { header: t('reports.col.invoiceNumber'), cell: (r) => r.invoiceNumber },
        { header: t('reports.col.buyer'), cell: (r) => r.buyer?.businessName || r.buyer?.name },
        { header: t('reports.col.grandTotal'), cell: (r) => formatCurrency(r.grandTotal) },
        { header: t('reports.col.paid'), cell: (r) => formatCurrency(r.amountPaid) },
        { header: t('reports.col.balance'), cell: (r) => formatCurrency(r.grandTotal - r.amountPaid) },
        { header: t('common.status'), cell: (r) => <StatusBadge status={r.paymentStatus} /> },
      ],
    },
    {
      key: 'settlements', label: t('reports.tab.settlements'), path: '/reports/settlements', fetch: reportApi.settlements,
      roles: REPORT_ROLES.finance,
      pdfName: 'commission-settlement-report',
      rows: (data) => data.settlements,
      columns: [
        { header: t('reports.col.item'), cell: (r) => r.item?.itemId },
        { header: t('reports.col.owner'), cell: (r) => r.owner?.businessName || r.owner?.name },
        { header: t('reports.col.commission'), cell: (r) => formatCurrency(r.commissionAmount) },
        { header: t('reports.col.ownerPayable'), cell: (r) => formatCurrency(r.ownerPayable) },
        { header: t('common.status'), cell: (r) => <StatusBadge status={r.status} /> },
      ],
    },
    {
      key: 'dispatch', label: t('reports.tab.dispatch'), path: '/reports/dispatch', fetch: reportApi.dispatch,
      roles: REPORT_ROLES.operational,
      pdfName: 'dispatch-report',
      columns: [
        { header: t('reports.col.dispatchNumber'), cell: (r) => r.dispatchNumber },
        { header: t('reports.col.item'), cell: (r) => r.item?.itemId },
        { header: t('reports.col.buyer'), cell: (r) => r.buyer?.businessName || r.buyer?.name },
        { header: t('common.status'), cell: (r) => <StatusBadge status={r.status} /> },
      ],
    },
    {
      key: 'audit', label: t('reports.tab.audit'), path: '/reports/audit', fetch: reportApi.audit,
      roles: REPORT_ROLES.audit,
      pdfName: 'audit-activity-log',
      columns: [
        { header: t('reports.col.when'), cell: (r) => formatDate(r.createdAt) },
        { header: t('reports.col.entity'), cell: (r) => r.entityType },
        { header: t('reports.col.action'), cell: (r) => r.action },
        { header: t('reports.col.by'), cell: (r) => r.performedByName || t('reports.systemUser') },
      ],
    },
    // Phase 7 (Multi-Owner Reports & Dashboard): the 8 reports below all
    // support date-range + entity filters (applied via the "filters" array,
    // rendered generically below) and format=excel in addition to PDF. Each
    // report's `totalsRow` mirrors the exact backend-computed total already
    // sent in its own JSON response, so the on-screen total can never drift
    // from the exported PDF/Excel figure.
    {
      key: 'master-sales', label: t('reports.tab.masterSales'), path: '/reports/master-sales', fetch: reportApi.masterSales,
      roles: REPORT_ROLES.sales,
      pdfName: 'master-sales-report',
      rows: (data) => data.invoices,
      totalsRow: (data) => [t('reports.totalLabel'), '', '', '', formatCurrency(data.grandTotalSum), formatCurrency(data.amountPaidSum), '', ''],
      filters: [
        { key: 'from', type: 'date', labelKey: 'reports.filter.from' },
        { key: 'to', type: 'date', labelKey: 'reports.filter.to' },
        { key: 'buyer', type: 'buyer', labelKey: 'reports.filter.buyer' },
        { key: 'invoiceNumber', type: 'text', labelKey: 'reports.filter.invoiceNumber' },
        { key: 'status', type: 'select', labelKey: 'reports.filter.status', options: PAYMENT_STATUS_OPTIONS },
      ],
      columns: [
        { header: t('reports.col.invoiceNumber'), cell: (r) => r.invoiceNumber },
        { header: t('reports.col.date'), cell: (r) => formatDate(r.invoiceDate) },
        { header: t('reports.col.buyer'), cell: (r) => partyName(r.buyer) },
        { header: t('reports.col.ownerCount'), cell: (r) => r.ownerCount },
        { header: t('reports.col.grandTotal'), cell: (r) => formatCurrency(r.grandTotal) },
        { header: t('reports.col.paid'), cell: (r) => formatCurrency(r.amountPaid) },
        { header: t('reports.col.balance'), cell: (r) => formatCurrency(r.grandTotal - r.amountPaid) },
        { header: t('common.status'), cell: (r) => <StatusBadge status={r.paymentStatus} /> },
      ],
    },
    {
      key: 'owner-wise-sales', label: t('reports.tab.ownerWiseSales'), path: '/reports/owner-wise-sales', fetch: reportApi.ownerWiseSales,
      roles: REPORT_ROLES.sales,
      pdfName: 'owner-wise-sales-report',
      rows: (data) => data.rows,
      totalsRow: (data) => [t('reports.totalLabel'), '', '', '', '', formatCurrency(data.totalValue)],
      filters: [
        { key: 'from', type: 'date', labelKey: 'reports.filter.from' },
        { key: 'to', type: 'date', labelKey: 'reports.filter.to' },
        { key: 'owner', type: 'owner', labelKey: 'reports.filter.owner' },
        { key: 'buyer', type: 'buyer', labelKey: 'reports.filter.buyer' },
      ],
      // Same Proposal # repeats across every item line that belongs to one
      // multi-owner proposal - the backend sends one row per item on purpose.
      columns: [
        { header: t('reports.col.proposalNumber'), cell: (r) => r.proposalNumber },
        { header: t('reports.col.owner'), cell: (r) => r.owner },
        { header: t('reports.col.buyer'), cell: (r) => r.buyer },
        { header: t('reports.col.item'), cell: (r) => r.item },
        { header: t('reports.col.quantity'), cell: (r) => r.quantity },
        { header: t('reports.col.value'), cell: (r) => formatCurrency(r.lineValue) },
      ],
    },
    {
      key: 'buyer-payments', label: t('reports.tab.buyerPayments'), path: '/reports/buyer-payments', fetch: reportApi.buyerPayments,
      roles: REPORT_ROLES.finance,
      pdfName: 'buyer-payment-report',
      rows: (data) => data.payments,
      totalsRow: (data) => [t('reports.totalLabel'), '', '', formatCurrency(data.totalReceived), '', ''],
      filters: [
        { key: 'from', type: 'date', labelKey: 'reports.filter.from' },
        { key: 'to', type: 'date', labelKey: 'reports.filter.to' },
        { key: 'buyer', type: 'buyer', labelKey: 'reports.filter.buyer' },
        { key: 'invoiceNumber', type: 'text', labelKey: 'reports.filter.invoiceNumber' },
      ],
      columns: [
        { header: t('reports.col.date'), cell: (r) => formatDate(r.date) },
        { header: t('reports.col.invoiceNumber'), cell: (r) => r.invoice?.invoiceNumber || '-' },
        { header: t('reports.col.buyer'), cell: (r) => partyName(buyersById[String(r.invoice?.buyer)]) },
        { header: t('reports.col.amount'), cell: (r) => formatCurrency(r.amount) },
        { header: t('reports.col.mode'), cell: (r) => r.mode },
        { header: t('reports.col.reference'), cell: (r) => r.referenceNumber || '-' },
      ],
    },
    {
      key: 'payment-allocations', label: t('reports.tab.paymentAllocations'), path: '/reports/payment-allocations', fetch: reportApi.paymentAllocations,
      roles: REPORT_ROLES.finance,
      pdfName: 'payment-allocation-report',
      rows: (data) => data.allocations,
      totalsRow: (data) => [t('reports.totalLabel'), '', '', '', formatCurrency(data.totalAllocated)],
      filters: [
        { key: 'from', type: 'date', labelKey: 'reports.filter.from' },
        { key: 'to', type: 'date', labelKey: 'reports.filter.to' },
        { key: 'owner', type: 'owner', labelKey: 'reports.filter.owner' },
        { key: 'buyer', type: 'buyer', labelKey: 'reports.filter.buyer' },
      ],
      columns: [
        { header: t('reports.col.invoiceNumber'), cell: (r) => r.invoice?.invoiceNumber || '-' },
        { header: t('reports.col.buyer'), cell: (r) => partyName(buyersById[String(r.invoice?.buyer)]) },
        { header: t('reports.col.proposalNumber'), cell: (r) => r.saleProposal?.proposalNumber || '-' },
        { header: t('reports.col.owner'), cell: (r) => partyName(r.owner) },
        { header: t('reports.col.allocated'), cell: (r) => formatCurrency(r.amount) },
      ],
    },
    {
      key: 'owner-commission', label: t('reports.tab.ownerCommission'), path: '/reports/owner-commission', fetch: reportApi.ownerCommission,
      roles: REPORT_ROLES.finance,
      pdfName: 'owner-commission-report',
      rows: (data) => data.settlements,
      totalsRow: (data) => [t('reports.totalLabel'), '', '', '', '', formatCurrency(data.totalCommission)],
      filters: [
        { key: 'from', type: 'date', labelKey: 'reports.filter.from' },
        { key: 'to', type: 'date', labelKey: 'reports.filter.to' },
        { key: 'owner', type: 'owner', labelKey: 'reports.filter.owner' },
      ],
      // commissionAmount/commissionRate are the saved snapshot on each
      // Settlement, never recomputed from a current commission rate.
      columns: [
        { header: t('reports.col.proposalNumber'), cell: (r) => r.saleProposal?.proposalNumber || '-' },
        { header: t('reports.col.owner'), cell: (r) => partyName(r.owner) },
        { header: t('reports.col.salePrice'), cell: (r) => formatCurrency(r.salePrice) },
        { header: t('reports.col.type'), cell: (r) => r.commissionType },
        { header: t('reports.col.rate'), cell: (r) => (r.commissionType === 'percent' ? `${r.commissionRate}%` : formatCurrency(r.commissionRate)) },
        { header: t('reports.col.commission'), cell: (r) => formatCurrency(r.commissionAmount) },
      ],
    },
    {
      key: 'owner-settlement', label: t('reports.tab.ownerSettlement'), path: '/reports/owner-settlement', fetch: reportApi.ownerSettlement,
      roles: REPORT_ROLES.finance,
      pdfName: 'owner-settlement-report',
      rows: (data) => data.settlements,
      totalsRow: (data) => [t('reports.totalLabel'), '', formatCurrency(data.totalOwnerPayable), formatCurrency(data.totalSettled), formatCurrency(data.totalPending), ''],
      filters: [
        { key: 'from', type: 'date', labelKey: 'reports.filter.from' },
        { key: 'to', type: 'date', labelKey: 'reports.filter.to' },
        { key: 'owner', type: 'owner', labelKey: 'reports.filter.owner' },
        { key: 'status', type: 'select', labelKey: 'reports.filter.status', options: SETTLEMENT_STATUS_OPTIONS },
      ],
      columns: [
        { header: t('reports.col.proposalNumber'), cell: (r) => r.saleProposal?.proposalNumber || '-' },
        { header: t('reports.col.owner'), cell: (r) => partyName(r.owner) },
        { header: t('reports.col.ownerPayable'), cell: (r) => formatCurrency(r.ownerPayable) },
        { header: t('reports.col.settled'), cell: (r) => formatCurrency(r.amountSettled) },
        { header: t('reports.col.remaining'), cell: (r) => formatCurrency(r.ownerPayable - r.amountSettled) },
        { header: t('common.status'), cell: (r) => <StatusBadge status={r.status} /> },
      ],
    },
    {
      key: 'combined-dispatch', label: t('reports.tab.combinedDispatch'), path: '/reports/combined-dispatch', fetch: reportApi.combinedDispatch,
      roles: REPORT_ROLES.operational,
      pdfName: 'combined-dispatch-report',
      rows: (data) => (Array.isArray(data) ? data : []),
      filters: [
        { key: 'from', type: 'date', labelKey: 'reports.filter.from' },
        { key: 'to', type: 'date', labelKey: 'reports.filter.to' },
        { key: 'buyer', type: 'buyer', labelKey: 'reports.filter.buyer' },
        { key: 'status', type: 'select', labelKey: 'reports.filter.status', options: DISPATCH_STATUS_OPTIONS },
      ],
      columns: [
        { header: t('reports.col.dispatchNumber'), cell: (r) => r.dispatchNumber },
        { header: t('reports.col.invoiceNumber'), cell: (r) => r.invoice?.invoiceNumber || '-' },
        { header: t('reports.col.buyer'), cell: (r) => partyName(r.buyer) },
        { header: t('reports.col.items'), cell: (r) => r.itemCount },
        { header: t('common.status'), cell: (r) => <StatusBadge status={r.status} /> },
        { header: t('reports.col.scheduled'), cell: (r) => (r.scheduledDate ? formatDate(r.scheduledDate) : '-') },
        { header: t('reports.col.delivered'), cell: (r) => (r.deliveredDate ? formatDate(r.deliveredDate) : '-') },
      ],
    },
    {
      key: 'hr-mart-income', label: t('reports.tab.hrMartIncome'), path: '/reports/hr-mart-income', fetch: reportApi.hrMartIncome,
      roles: REPORT_ROLES.finance,
      // Approved rename: "HR Mart Income" -> "Net Commission Income" (same
      // formula). The tab `key`/`path`/`fetch` are internal wiring, left
      // unchanged; only the user-visible label and downloaded filename
      // reflect the new terminology.
      pdfName: 'net-commission-income-report',
      rows: (data) => data.byOwner,
      totalsRow: (data) => [t('reports.totalLabel'), formatCurrency(data.totalOwnerCommission)],
      extraSummary: (data) => [
        { label: t('reports.summary.agentCommissionCost'), value: formatCurrency(data.totalAgentCommission) },
        { label: t('reports.summary.netIncome'), value: formatCurrency(data.netIncome) },
      ],
      filters: [
        { key: 'from', type: 'date', labelKey: 'reports.filter.from' },
        { key: 'to', type: 'date', labelKey: 'reports.filter.to' },
      ],
      columns: [
        { header: t('reports.col.owner'), cell: (r) => partyName(r.owner) },
        { header: t('reports.col.ownerCommission'), cell: (r) => formatCurrency(r.total) },
      ],
    },
  ];
}

export default function ReportsHub() {
  const { user, t } = useAuth();

  // Phase 7: Owner (Customer) and Buyer lists, loaded once - used both to
  // populate the owner/buyer filter dropdowns below and to resolve a raw
  // Buyer id (e.g. a Payment's invoice.buyer) to a display name, since some
  // Phase 7 report rows only carry that id rather than a populated object.
  const [customers, setCustomers] = useState([]);
  const [buyers, setBuyers] = useState([]);
  useEffect(() => {
    customerApi.list({ limit: 500 }).then((res) => setCustomers(res.data.data)).catch(() => {});
    buyerApi.list({ limit: 500 }).then((res) => setBuyers(res.data.data)).catch(() => {});
  }, []);
  const buyersById = useMemo(() => Object.fromEntries(buyers.map((b) => [String(b._id), b])), [buyers]);

  const REPORTS = buildReports(t, buyersById);
  const visibleReports = REPORTS.filter((r) => r.roles.includes(user?.role));

  // Final Change Phase, Change 1: a Dashboard card links here as
  // '/reports?tab=<key>&category=<x>' - picked up once, on first mount,
  // as the initial active tab/filter. An unknown or not-permitted-for-this-
  // role tab value falls back to the first visible report exactly as
  // before this change, never a crash or a restricted report leaking
  // through the URL.
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const requestedCategory = searchParams.get('category');
  const initial = (requestedTab && visibleReports.find((r) => r.key === requestedTab)) || visibleReports[0];

  const [active, setActive] = useState(initial);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  // Phase 7: filter values for the active report's own `filters` array
  // (date range, owner, buyer, invoice #, status). Reset whenever the tab
  // changes so switching reports never silently carries a stale filter
  // from one report's field into another's query.
  const [filterValues, setFilterValues] = useState({});

  // `active` is kept in sync by key, not by reference, since REPORTS is
  // rebuilt (with freshly-translated labels) on every render.
  const activeReport = REPORTS.find((r) => r.key === active?.key) || visibleReports[0];
  // Only meaningful for the 'expenses' tab's own category filter - applied
  // only on the initial, URL-driven load so switching tabs by hand (via
  // the buttons below) always shows the full, unfiltered report.
  const activeCategory = activeReport?.key === requestedTab ? requestedCategory : null;

  function fetchWith(params) {
    setLoading(true);
    setError('');
    activeReport
      .fetch(params)
      .then((res) => setData(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }

  // Tab switch (or the one-time URL-driven category): always starts from a
  // clean filter state and an unfiltered fetch for the newly active report.
  useEffect(() => {
    setFilterValues({});
    fetchWith(activeCategory ? { category: activeCategory } : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeReport?.key, activeCategory]);

  function activeFilterParams() {
    return Object.fromEntries(Object.entries(filterValues).filter(([, v]) => v !== '' && v != null));
  }

  function applyFilters() {
    fetchWith(activeFilterParams());
  }

  function clearFilters() {
    setFilterValues({});
    fetchWith(undefined);
  }

  function retry() {
    if (activeReport.filters) applyFilters();
    else fetchWith(activeCategory ? { category: activeCategory } : undefined);
  }

  async function handleDownloadPdf() {
    setDownloading(true);
    setDownloadError('');
    try {
      // Report PDFs are dated in IST, matching the date printed inside them.
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const params = activeReport.filters ? activeFilterParams() : undefined;
      await downloadAuthenticated(reportApi.pdfPath(activeReport.path, params), `${activeReport.pdfName}-${day}.pdf`);
    } catch (err) {
      setDownloadError(apiErrorMessage(err));
    } finally {
      setDownloading(false);
    }
  }

  async function handleDownloadExcel() {
    setDownloading(true);
    setDownloadError('');
    try {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      await downloadAuthenticated(reportApi.exportPath(activeReport.path, activeFilterParams(), 'excel'), `${activeReport.pdfName}-${day}.xlsx`);
    } catch (err) {
      setDownloadError(apiErrorMessage(err));
    } finally {
      setDownloading(false);
    }
  }

  const rows = data ? (activeReport.rows ? activeReport.rows(data) : Array.isArray(data) ? data : []) : [];
  const totals = data && activeReport.totalsRow ? activeReport.totalsRow(data) : null;
  const extraSummary = data && activeReport.extraSummary ? activeReport.extraSummary(data) : null;

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('reports.title')}</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-secondary" onClick={handleDownloadPdf} disabled={downloading}>
            {downloading ? t('reports.preparingPdf') : t('reports.downloadPdf')}
          </button>
          {activeReport.filters && (
            <button className="btn btn-secondary" onClick={handleDownloadExcel} disabled={downloading}>
              {downloading ? t('reports.preparingExcel') : t('reports.downloadExcel')}
            </button>
          )}
        </div>
      </div>

      {downloadError && <p className="form-error">{downloadError}</p>}

      <div className="toolbar" style={{ flexWrap: 'wrap' }}>
        {visibleReports.map((r) => (
          <button key={r.key} className={`btn btn-sm ${activeReport.key === r.key ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setActive(r)}>
            {r.label}
          </button>
        ))}
      </div>

      {activeReport.filters && (
        <div className="toolbar" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
          {activeReport.filters.map((f) => {
            if (f.type === 'date') {
              return <input key={f.key} type="date" className="form-control" style={{ width: 160 }} title={t(f.labelKey)} value={filterValues[f.key] || ''} onChange={(e) => setFilterValues((v) => ({ ...v, [f.key]: e.target.value }))} />;
            }
            if (f.type === 'text') {
              return <input key={f.key} type="text" className="form-control" style={{ width: 160 }} placeholder={t(f.labelKey)} value={filterValues[f.key] || ''} onChange={(e) => setFilterValues((v) => ({ ...v, [f.key]: e.target.value }))} />;
            }
            if (f.type === 'owner') {
              return (
                <select key={f.key} className="form-control" style={{ width: 180 }} value={filterValues[f.key] || ''} onChange={(e) => setFilterValues((v) => ({ ...v, [f.key]: e.target.value }))}>
                  <option value="">{t('reports.filter.allOwners')}</option>
                  {customers.map((c) => <option key={c._id} value={c._id}>{partyName(c)}</option>)}
                </select>
              );
            }
            if (f.type === 'buyer') {
              return (
                <select key={f.key} className="form-control" style={{ width: 180 }} value={filterValues[f.key] || ''} onChange={(e) => setFilterValues((v) => ({ ...v, [f.key]: e.target.value }))}>
                  <option value="">{t('reports.filter.allBuyers')}</option>
                  {buyers.map((b) => <option key={b._id} value={b._id}>{partyName(b)}</option>)}
                </select>
              );
            }
            if (f.type === 'select') {
              return (
                <select key={f.key} className="form-control" style={{ width: 160 }} value={filterValues[f.key] || ''} onChange={(e) => setFilterValues((v) => ({ ...v, [f.key]: e.target.value }))}>
                  <option value="">{t('reports.filter.allStatuses')}</option>
                  {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              );
            }
            return null;
          })}
          <button className="btn btn-sm btn-primary" onClick={applyFilters}>{t('reports.filter.apply')}</button>
          <button className="btn btn-sm btn-secondary" onClick={clearFilters}>{t('reports.filter.clear')}</button>
        </div>
      )}

      {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={retry} /> : rows.length === 0 ? (
        <EmptyState message={t('reports.noData')} />
      ) : (
        <table className="data-table">
          <thead><tr>{activeReport.columns.map((c) => <th key={c.header}>{c.header}</th>)}</tr></thead>
          <tbody>
            {rows.map((row, idx) => (
              <tr key={row._id || idx}>
                {activeReport.columns.map((c) => <td key={c.header}>{c.cell(row)}</td>)}
              </tr>
            ))}
          </tbody>
          {totals && (
            <tfoot>
              <tr>{totals.map((v, i) => <td key={i}><strong>{v}</strong></td>)}</tr>
            </tfoot>
          )}
        </table>
      )}

      {extraSummary && (
        <div style={{ marginTop: 12 }}>
          {extraSummary.map((s) => (
            <p key={s.label} style={{ margin: '2px 0' }}><strong>{s.label}:</strong> {s.value}</p>
          ))}
        </div>
      )}
    </div>
  );
}
