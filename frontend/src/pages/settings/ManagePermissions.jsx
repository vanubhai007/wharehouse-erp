import { useEffect, useState } from 'react';
import { permissionApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState } from '../../components/common/States';
import { useAuth } from '../../context/AuthContext';

const MODULE_LABEL_KEYS = {
  customers: 'permissions.module.customers',
  buyers: 'permissions.module.buyers',
  buyerEnquiries: 'permissions.module.buyerEnquiries',
  salesAgents: 'permissions.module.salesAgents',
  items: 'permissions.module.items',
  warehouseLocations: 'permissions.module.warehouseLocations',
  expenses: 'permissions.module.expenses',
  refurbishment: 'permissions.module.refurbishment',
  saleProposals: 'permissions.module.saleProposals',
  salesInquiries: 'permissions.module.salesInquiries',
  dispatch: 'permissions.module.dispatch',
  invoices: 'permissions.module.invoices',
};

const ACTION_LABEL_KEYS = [
  ['view', 'permissions.action.view'],
  ['create', 'permissions.action.create'],
  ['edit', 'permissions.action.edit'],
  ['singleDelete', 'permissions.action.singleDelete'],
  ['bulkDelete', 'permissions.action.bulkDelete'],
  ['restore', 'permissions.action.restore'],
];

// Phase D-2: Admin-only page (gated by RoleRoute in App.jsx, same pattern
// as /users and /settings). This page only ever edits the modules the
// backend's authorizeModule middleware actually governs - financial,
// auth, user-management and Sales-Agent-only routes are never shown here
// because they are not configurable at all (see the D-2 blueprint).
// 'invoices' (Permanent Invoice Delete) is the one exception added later -
// it governs only its own singleDelete action, not the rest of the module.
export default function ManagePermissions() {
  const { user, refreshPermissions, t } = useAuth();
  const [rows, setRows] = useState([]);
  const [selectedRole, setSelectedRole] = useState('');
  const [editedModules, setEditedModules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  function load() {
    setLoading(true);
    setError('');
    permissionApi
      .list()
      .then((res) => {
        const data = res.data.data;
        setRows(data);
        const first = data[0];
        if (first) {
          setSelectedRole(first.role);
          setEditedModules(first.modules);
        }
      })
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);

  function selectRole(role) {
    setSelectedRole(role);
    setSuccessMessage('');
    setSaveError('');
    const row = rows.find((r) => r.role === role);
    setEditedModules(row ? row.modules : []);
  }

  function toggle(moduleName, action) {
    setEditedModules((prev) => prev.map((m) => (m.module === moduleName ? { ...m, [action]: !m[action] } : m)));
  }

  async function handleSave() {
    setSaving(true);
    setSaveError('');
    setSuccessMessage('');
    try {
      const res = await permissionApi.update(selectedRole, editedModules);
      setRows((prev) => prev.map((r) => (r.role === selectedRole ? res.data.data : r)));
      setSuccessMessage(t('permissions.savedFor', { role: selectedRole }));
      // If the Admin just edited their own role, refresh the Sidebar's own
      // fetched matrix too, so it reflects the change without a reload.
      if (user?.role === selectedRole) refreshPermissions();
    } catch (err) {
      setSaveError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('permissions.title')}</h1>
      </div>
      <p style={{ color: 'var(--color-text-muted)', marginTop: -8 }}>
        {t('permissions.notice')}
      </p>

      {successMessage && <p style={{ color: 'var(--color-success)' }}>{successMessage}</p>}
      {saveError && <p className="form-error">{saveError}</p>}

      <div className="toolbar">
        <select value={selectedRole} onChange={(e) => selectRole(e.target.value)}>
          {rows.map((r) => (
            <option key={r.role} value={r.role}>{r.role}</option>
          ))}
        </select>
        <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
          {saving ? t('common.saving') : t('permissions.saveChanges')}
        </button>
      </div>

      <div className="permissions-table-wrap">
        <table className="data-table permissions-table">
          <thead>
            <tr>
              <th>{t('permissions.module')}</th>
              {ACTION_LABEL_KEYS.map(([key, labelKey]) => <th key={key}>{t(labelKey)}</th>)}
            </tr>
          </thead>
          <tbody>
            {editedModules.map((m) => (
              <tr key={m.module}>
                <td>{t(MODULE_LABEL_KEYS[m.module]) || m.module}</td>
                {ACTION_LABEL_KEYS.map(([key]) => (
                  <td key={key}>
                    <input type="checkbox" checked={!!m[key]} onChange={() => toggle(m.module, key)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
