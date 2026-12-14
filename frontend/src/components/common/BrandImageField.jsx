import { useRef, useState } from 'react';
import { uploadApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { safeUrl } from '../../utils/safeUrl';
import { useAuth } from '../../context/AuthContext';

// Phase G: single-image uploader for Admin Company & Invoice Settings
// (logo, UPI QR, authorized signature). Deliberately does NOT delete the
// previous Cloudinary asset on replace/remove, unlike ItemPhotoManager's
// otherwise-identical pattern - a Settings image is referenced by every
// invoice's companySnapshot at the moment it was issued, so an old asset
// may still be exactly what a previously issued invoice's PDF needs to
// keep rendering. Only the Settings field (the current pointer) changes;
// the old asset is simply left in Cloudinary, orphaned but intact.
export default function BrandImageField({ label, value, onChange, folder = 'settings' }) {
  const { t } = useAuth();
  const inputRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');

  async function handleFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    setError('');
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('files', fileList[0]);
      const res = await uploadApi.upload(folder, formData);
      onChange(res.data.data[0].url);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  const href = safeUrl(value);

  return (
    <div className="form-field">
      <label>{label}</label>
      <div
        className={`main-photo-box ${dragOver ? 'dragover' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFiles(e.dataTransfer.files); }}
      >
        {href ? (
          <img src={href} alt={label} />
        ) : (
          <span className="main-photo-placeholder">{uploading ? t('common.saving') : t('settings.branding.noImage')}</span>
        )}
      </div>
      <input ref={inputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => handleFiles(e.target.files)} />
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button type="button" className="btn btn-sm btn-secondary" onClick={() => inputRef.current?.click()} disabled={uploading}>
          {value ? t('settings.branding.replace') : t('settings.branding.upload')}
        </button>
        {value && (
          <button type="button" className="btn btn-sm btn-danger" onClick={() => onChange('')}>
            {t('common.delete')}
          </button>
        )}
      </div>
      {error && <span className="form-error">{error}</span>}
    </div>
  );
}
