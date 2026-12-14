import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { warehouseApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

export default function RentalReport() {
  const { t } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [asOf, setAsOf] = useState(new Date().toISOString().slice(0, 10));

  function load() {
    setLoading(true);
    warehouseApi
      .rentalReport({ asOf })
      .then((res) => setData(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [asOf]);

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('warehouse.rentalReport.pageTitle')}</h1>
        <Link className="btn btn-secondary" to="/warehouse">{t('warehouse.rentalReport.backToMap')}</Link>
      </div>
      <div className="toolbar">
        <label style={{ fontSize: 13, fontWeight: 600 }}>{t('warehouse.rentalReport.asOf')}</label>
        <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
      </div>

      {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={load} /> : !data || data.rows.length === 0 ? (
        <EmptyState message={t('warehouse.rentalReport.noHistory')} />
      ) : (
        <>
          <div className="card" style={{ marginBottom: 16 }}>
            <strong>{t('warehouse.rentalReport.totalAccumulated', { amount: formatCurrency(data.totalRental) })}</strong>
          </div>
          <table className="data-table">
            <thead><tr><th>{t('warehouse.rentalReport.col.itemId')}</th><th>{t('warehouse.rentalReport.col.itemName')}</th><th>{t('warehouse.rentalReport.col.owner')}</th><th>{t('warehouse.rentalReport.col.accumulatedRental')}</th></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.itemId}>
                  <td>{r.itemId}</td>
                  <td>{r.itemName}</td>
                  <td>{r.owner} ({r.ownerId})</td>
                  <td>{formatCurrency(r.accumulatedRental)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 12 }}>
        {t('warehouse.rentalReport.note', { date: formatDate(asOf) })}
      </p>
    </div>
  );
}
