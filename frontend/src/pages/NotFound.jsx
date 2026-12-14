import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function NotFound() {
  const { t } = useAuth();
  return (
    <div className="page">
      <div className="card" style={{ textAlign: 'center' }}>
        <h2>{t('notFound.title')}</h2>
        <p>{t('notFound.message')}</p>
        <Link to="/" className="btn btn-primary">
          {t('notFound.backToDashboard')}
        </Link>
      </div>
    </div>
  );
}
