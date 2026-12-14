import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { agentPortalApi } from '../../api/endpoints';
import { apiErrorMessage, downloadAuthenticated } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import Pagination from '../../components/common/Pagination';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

const PAGE_SIZE = 15;

// GET /api/agent-portal/invoices - every invoice linked through this
// agent's own commission records, Void/Cancelled included and clearly
// badged (never hidden). Same capped-fetch + client-pagination pattern as
// My Sales, for the same filter/page-race reason.
export default function AgentInvoiceList() {
  const { t } = useAuth();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloadError, setDownloadError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  function load() {
    setLoading(true);
    setError('');
    agentPortalApi
      .invoices({ limit: 100, status: statusFilter || undefined, from: dateFrom || undefined, to: dateTo || undefined, search: search || undefined })
      .then((res) => setRows(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [search, statusFilter, dateFrom, dateTo]);
  useEffect(() => setPage(1), [search, statusFilter, dateFrom, dateTo]);

  async function handleDownload(invoiceId, invoiceNumber) {
    setDownloadError('');
    try {
      await downloadAuthenticated(agentPortalApi.invoicePdfPath(invoiceId), `${invoiceNumber}.pdf`, 'download');
    } catch (err) {
      setDownloadError(apiErrorMessage(err));
    }
  }

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('agentPortal.invoiceList.title')}</h1>
      </div>

      {downloadError && <p className="form-error">{downloadError}</p>}

      <div className="toolbar" style={{ flexWrap: 'wrap' }}>
        <input
          placeholder={t('agentPortal.invoiceList.searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ minWidth: 240 }}
        />
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">{t('agentPortal.filters.allStatuses')}</option>
          <option value="Active">{t('status.active')}</option>
          <option value="Cancelled">{t('status.cancelled')}</option>
          <option value="Void">{t('status.void')}</option>
        </select>
        <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
          {t('agentPortal.filters.from')} <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        </label>
        <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
          {t('agentPortal.filters.to')} <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        </label>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : loading ? (
        <LoadingState />
      ) : rows.length === 0 ? (
        <EmptyState message={t('agentPortal.invoiceList.empty')} />
      ) : (
        <>
          <table className="data-table">
            <thead>
              <tr><th>{t('agentPortal.col.invoiceNumber')}</th><th>{t('agentPortal.col.buyer')}</th><th>{t('agentPortal.col.date')}</th><th>{t('agentPortal.col.amount')}</th><th>{t('common.status')}</th><th></th></tr>
            </thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.invoiceId}>
                  <td>{r.invoiceNumber}</td>
                  <td>{r.buyer?.businessName || r.buyer?.name || '-'}</td>
                  <td>{formatDate(r.invoiceDate)}</td>
                  <td>{formatCurrency(r.grandTotal)}</td>
                  <td><StatusBadge status={r.invoiceStatus} /></td>
                  <td>
                    <Link className="btn btn-sm btn-secondary" to={`/agent/invoices/${r.invoiceId}`}>{t('agentPortal.actions.view')}</Link>{' '}
                    <button className="btn btn-sm btn-secondary" onClick={() => handleDownload(r.invoiceId, r.invoiceNumber)}>{t('agentPortal.actions.pdf')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} totalPages={totalPages} onChange={setPage} />
        </>
      )}
    </div>
  );
}
