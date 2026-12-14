import { useAuth } from '../../context/AuthContext';

// Phase D-6A: `size` is optional and defaults to 'md', which is exactly the
// single fixed width every Modal used before this prop existed (520px, see
// .modal-box in index.css) - every existing call site with no `size` prop
// renders byte-for-byte as before. 'sm' keeps compact reason/confirmation
// dialogs (Archive/Restore, etc.) tight; 'lg' is for the few genuinely large
// forms (Customer, Item, User) that benefit from more horizontal room on
// desktop. All three stay full-width under the backdrop's own padding on
// narrow viewports, same as today.
export default function Modal({ title, onClose, children, footer, size = 'md' }) {
  const { t } = useAuth();
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal-box modal-box--${size}`}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h3 style={{ margin: 0 }}>{title}</h3>
          <button className="btn btn-sm btn-secondary" onClick={onClose} aria-label={t('common.close')}>
            {t('common.close')}
          </button>
        </div>
        <div>{children}</div>
        {footer && <div style={{ marginTop: 20, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>{footer}</div>}
      </div>
    </div>
  );
}
