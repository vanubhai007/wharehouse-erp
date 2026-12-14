import { useAuth } from '../../context/AuthContext';

// Phase D-5B: only the default text (shown when a page passes no
// label/message) is translated here - a page that passes its own English
// override (e.g. <EmptyState message="No customers found." />) keeps that
// override until that specific page is translated.
export function LoadingState({ label }) {
  const { t } = useAuth();
  return <div className="loading-state">{label ?? t('states.loading')}</div>;
}

export function ErrorState({ message, onRetry }) {
  const { t } = useAuth();
  return (
    <div className="error-state">
      <p>{message ?? t('states.error')}</p>
      {onRetry && (
        <button className="btn btn-secondary btn-sm" onClick={onRetry}>
          {t('common.retry')}
        </button>
      )}
    </div>
  );
}

export function EmptyState({ message, action }) {
  const { t } = useAuth();
  return (
    <div className="empty-state">
      <p>{message ?? t('states.empty')}</p>
      {action}
    </div>
  );
}
