import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { warehouseApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState } from '../../components/common/States';
import Modal from '../../components/common/Modal';
import LocationForm from './LocationForm';
import { useAuth } from '../../context/AuthContext';

function occupancyColor(pct) {
  if (pct >= 90) return 'var(--color-danger)';
  if (pct >= 60) return 'var(--color-warning)';
  return 'var(--color-success)';
}

export default function WarehouseMap() {
  const { can, t, user } = useAuth();
  // Final Change Phase, Change 4: see CustomerList.jsx for the full rationale.
  const isAdmin = user?.role === 'Admin';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState('');
  const [archivedLocations, setArchivedLocations] = useState([]);
  const [showArchived, setShowArchived] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState(null);
  const [restoreReason, setRestoreReason] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState('');

  function load() {
    setLoading(true);
    warehouseApi
      .occupancyMap()
      .then((res) => setData(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);

  function loadArchived() {
    warehouseApi
      .listLocations({ includeArchived: 'true' })
      .then((res) => setArchivedLocations(res.data.data.filter((l) => l.isArchived)));
  }

  async function handleDelete() {
    const reason = archiveReason.trim();
    if (!reason) {
      setArchiveError(t('common.reasonRequired'));
      return;
    }
    setArchiving(true);
    setArchiveError('');
    try {
      await warehouseApi.deleteLocation(archiveTarget._id, { reason });
      setArchiveTarget(null);
      setArchiveReason('');
      load();
      if (showArchived) loadArchived();
    } catch (err) {
      setArchiveError(apiErrorMessage(err));
    } finally {
      setArchiving(false);
    }
  }

  async function handleRestore() {
    const reason = restoreReason.trim();
    if (!reason) {
      setRestoreError(t('common.reasonRequired'));
      return;
    }
    setRestoring(true);
    setRestoreError('');
    try {
      await warehouseApi.restoreLocation(restoreTarget._id, { reason });
      setRestoreTarget(null);
      setRestoreReason('');
      load();
      loadArchived();
    } catch (err) {
      setRestoreError(apiErrorMessage(err));
    } finally {
      setRestoring(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  const byZone = {};
  for (const loc of data.locations) {
    if (!byZone[loc.zone]) byZone[loc.zone] = [];
    byZone[loc.zone].push(loc);
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('warehouse.title')}</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <Link className="btn btn-secondary" to="/warehouse/rental-report">{t('warehouse.rentalReport')}</Link>
          <button className="btn btn-primary" onClick={() => setShowForm(true)}>{t('warehouse.newLocation')}</button>
        </div>
      </div>

      {isAdmin && (
        <div className="toolbar">
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => {
                setShowArchived(e.target.checked);
                if (e.target.checked) loadArchived();
              }}
            />
            {t('warehouse.showArchivedLocations')}
          </label>
        </div>
      )}

      <div className="stat-cards">
        <div className="stat-card"><div className="label">{t('warehouse.totalArea')}</div><div className="value">{data.totals.totalAreaSqFt} sq ft</div></div>
        <div className="stat-card"><div className="label">{t('warehouse.occupied')}</div><div className="value">{data.totals.occupiedAreaSqFt} sq ft</div></div>
        <div className="stat-card"><div className="label">{t('warehouse.available')}</div><div className="value">{data.totals.availableAreaSqFt} sq ft</div></div>
        <div className="stat-card"><div className="label">{t('warehouse.occupancy')}</div><div className="value">{data.totals.occupancyPercent}%</div></div>
      </div>

      {Object.entries(byZone).map(([zone, locs]) => (
        <div className="card" key={zone} style={{ marginBottom: 16 }}>
          <h3>{t('warehouse.zone', { zone })}</h3>
          <div className="form-grid">
            {locs.map((loc) => (
              <div key={loc._id} style={{ border: '1px solid var(--color-border)', borderRadius: 8, padding: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                  <span>{loc.code}</span>
                  <span>{loc.occupancyPercent}%</span>
                </div>
                <div style={{ background: 'var(--color-track-bg)', borderRadius: 6, height: 8, marginTop: 6, overflow: 'hidden' }}>
                  <div style={{ width: `${loc.occupancyPercent}%`, height: '100%', background: occupancyColor(loc.occupancyPercent) }} />
                </div>
                <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 6 }}>
                  {t('warehouse.occupiedOf', { occupied: loc.occupiedAreaSqFt, total: loc.areaSqFt, count: loc.itemCount })}
                </div>
                <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
                  <button className="btn btn-sm btn-secondary" onClick={() => setEditing(loc)}>{t('common.edit')}</button>
                  {can('warehouseLocations', 'singleDelete') && (
                    <button className="btn btn-sm btn-danger" onClick={() => setArchiveTarget(loc)}>{t('common.delete')}</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}

      {data.locations.length === 0 && <p style={{ color: 'var(--color-text-muted)' }}>{t('warehouse.noLocations')}</p>}

      {isAdmin && showArchived && (
        <div className="card" style={{ marginTop: 16 }}>
          <h3>{t('warehouse.archivedLocations')}</h3>
          {archivedLocations.length === 0 ? (
            <p style={{ color: 'var(--color-text-muted)' }}>{t('warehouse.noArchivedLocations')}</p>
          ) : (
            <table className="data-table">
              <thead><tr><th>{t('warehouse.col.code')}</th><th>{t('warehouse.col.zone')}</th><th>{t('warehouse.col.archiveReason')}</th><th>{t('common.actions')}</th></tr></thead>
              <tbody>
                {archivedLocations.map((loc) => (
                  <tr key={loc._id}>
                    <td>{loc.code}</td>
                    <td>{loc.zone}</td>
                    <td>{loc.archiveReason || '-'}</td>
                    <td>
                      {isAdmin && can('warehouseLocations', 'restore') && (
                        <button className="btn btn-sm btn-primary" onClick={() => { setRestoreTarget(loc); setRestoreReason(''); setRestoreError(''); }}>
                          {t('common.restore')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {showForm && <LocationForm onClose={() => setShowForm(false)} onSaved={() => { setShowForm(false); load(); }} />}
      {editing && <LocationForm location={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {archiveTarget && (
        <Modal
          title={t('warehouse.deleteTitle')}
          onClose={() => { setArchiveTarget(null); setArchiveReason(''); setArchiveError(''); }}
        >
          {archiveError && <p className="form-error">{archiveError}</p>}
          <p>{t('warehouse.deleteBody', { code: archiveTarget.code })}</p>
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={archiveReason} onChange={(e) => setArchiveReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setArchiveTarget(null); setArchiveReason(''); setArchiveError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={handleDelete} disabled={archiving || !archiveReason.trim()}>
              {archiving ? t('common.saving') : t('common.delete')}
            </button>
          </div>
        </Modal>
      )}
      {restoreTarget && (
        <Modal
          title={t('warehouse.restoreTitle')}
          onClose={() => { setRestoreTarget(null); setRestoreReason(''); setRestoreError(''); }}
        >
          {restoreError && <p className="form-error">{restoreError}</p>}
          <p>{t('warehouse.restoreBody', { code: restoreTarget.code })}</p>
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={restoreReason} onChange={(e) => setRestoreReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setRestoreTarget(null); setRestoreReason(''); setRestoreError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleRestore} disabled={restoring || !restoreReason.trim()}>
              {restoring ? t('common.restoring') : t('common.restore')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
