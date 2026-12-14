import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { agentPortalApi } from '../../api/endpoints';
import { apiErrorMessage, downloadAuthenticated } from '../../api/client';
import { LoadingState, ErrorState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

// GET /api/agent-portal/invoices/:id - the backend verifies this invoice
// is linked to one of this agent's own AgentCommission records before
// returning anything; a 404 here (non-owned invoice) renders through the
// same ErrorState as any other error, with no extra handling needed.
export default function AgentInvoiceDetail() {
  const { t } = useAuth();
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [actionError, setActionError] = useState('');

  function load() {
    setLoading(true);
    setError('');
    agentPortalApi
      .invoice(id)
      .then((res) => setData(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [id]);

  async function handleDownload(mode) {
    setActionError('');
    try {
      await downloadAuthenticated(agentPortalApi.invoicePdfPath(id), `${data.invoice.invoiceNumber}.pdf`, mode);
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;
  const { invoice, commission } = data;

  return (
    <div className="page">
      {actionError && <p className="form-error">{actionError}</p>}
      <div className="page-header">
        <div>
          <h1>{invoice.invoiceNumber}</h1>
          <p>
            {invoice.type} · {formatDate(invoice.invoiceDate)} <StatusBadge status={invoice.status} />
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={() => handleDownload('view')}>{t('agentPortal.actions.viewPrintPdf')}</button>
          <button className="btn btn-secondary" onClick={() => handleDownload('download')}>{t('agentPortal.actions.downloadPdf')}</button>
          <Link className="btn btn-secondary" to="/agent/invoices">{t('agentPortal.invoiceDetail.backToInvoices')}</Link>
        </div>
      </div>

      <div className="form-grid">
        <div className="card">
          <h4>{t('agentPortal.col.buyer')}</h4>
          <p>{invoice.buyer?.businessName || invoice.buyer?.name || invoice.buyerSnapshot?.name}</p>
          <p>{invoice.buyer?.address || invoice.buyerSnapshot?.address}</p>
          <p>{invoice.buyer?.phone || invoice.buyerSnapshot?.phone}</p>
          <p>{t('agentPortal.labels.gstin')} {invoice.buyer?.gstin || invoice.buyerSnapshot?.gstin || '-'}</p>
        </div>
        <div className="card">
          <h4>{t('agentPortal.invoiceDetail.totals')}</h4>
          <p>{t('agentPortal.invoiceDetail.subtotal')} {formatCurrency(invoice.subtotal)}</p>
          <p>{t('agentPortal.invoiceDetail.discount')} {formatCurrency(invoice.discountTotal)}</p>
          <p>{t('agentPortal.invoiceDetail.taxableAmount')} {formatCurrency(invoice.taxableAmount)}</p>
          <p>{t('agentPortal.invoiceDetail.gst')} {formatCurrency(invoice.gstAmount)}</p>
          <p style={{ fontWeight: 700 }}>{t('agentPortal.invoiceDetail.grandTotal')} {formatCurrency(invoice.grandTotal)}</p>
          {invoice.type === 'Invoice' && (
            <>
              <p>{t('agentPortal.invoiceDetail.amountPaid')} {formatCurrency(invoice.amountPaid)}</p>
              <p><StatusBadge status={invoice.paymentStatus} /></p>
            </>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h4>{t('agentPortal.invoiceDetail.lineItems')}</h4>
        <table className="data-table">
          <thead><tr><th>{t('agentPortal.invoiceDetail.col.description')}</th><th>{t('agentPortal.col.qty')}</th><th>{t('agentPortal.invoiceDetail.col.unitPrice')}</th><th>{t('agentPortal.invoiceDetail.col.discount')}</th><th>{t('agentPortal.invoiceDetail.col.gstPercent')}</th><th>{t('agentPortal.invoiceDetail.col.total')}</th></tr></thead>
          <tbody>
            {invoice.lineItems.map((li, idx) => (
              <tr key={idx}>
                <td>{li.description}</td><td>{li.quantity}</td><td>{formatCurrency(li.unitPrice)}</td>
                <td>{formatCurrency(li.discount)}</td><td>{li.gstPercent}%</td><td>{formatCurrency(li.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {commission && (
        <div className="card" style={{ marginTop: 16 }}>
          <h4>{t('agentPortal.invoiceDetail.commissionTitle')}</h4>
          <p>
            {t('agentPortal.invoiceDetail.goodsValueLabel')} {formatCurrency(commission.goodsValue)}<br />
            {t('agentPortal.invoiceDetail.commissionRateLabel')} {commission.commissionPercent}%<br />
            {t('agentPortal.invoiceDetail.commissionAmountLabel')} {formatCurrency(commission.commissionAmount)}<br />
            {t('agentPortal.labels.statusColon')} <StatusBadge status={commission.status} />
          </p>
        </div>
      )}
    </div>
  );
}
