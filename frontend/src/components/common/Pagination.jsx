import { useAuth } from '../../context/AuthContext';

export default function Pagination({ page, totalPages, onChange }) {
  const { t } = useAuth();
  if (totalPages <= 1) return null;
  return (
    <div className="pagination">
      <button className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        {t('pagination.previous')}
      </button>
      <span>{t('pagination.pageOf', { page, totalPages })}</span>
      <button className="btn btn-secondary btn-sm" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>
        {t('pagination.next')}
      </button>
    </div>
  );
}
