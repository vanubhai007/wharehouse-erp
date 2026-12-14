import Modal from './Modal';
import { useAuth } from '../../context/AuthContext';

// Generic confirmation dialog for destructive/irreversible actions.
export default function ConfirmDialog({ title, message, confirmLabel, danger, onConfirm, onCancel }) {
  const { t } = useAuth();
  return (
    <Modal
      title={title ?? t('confirmDialog.defaultTitle')}
      onClose={onCancel}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button className={danger ? 'btn btn-danger' : 'btn btn-primary'} onClick={onConfirm}>
            {confirmLabel ?? t('common.confirm')}
          </button>
        </>
      }
    >
      <p>{message}</p>
    </Modal>
  );
}
