import { useRef, useState } from 'react';
import { uploadApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { safeUrl } from '../../utils/safeUrl';
import { useAuth } from '../../context/AuthContext';

const MAX_ADDITIONAL_PHOTOS = 10;

// Item Photo Management (Phase C). Controlled component - the parent (
// ItemForm for create, ItemDetail for edit) owns mainPhoto/photos state and
// persists it; this component only handles upload/remove/swap. A single
// onChange({ mainPhoto, photos }) always carries BOTH fields together,
// even when only one actually changed - the "set as main" swap moves one
// photo out of the gallery and the previous main photo into it in the same
// call, so the parent can persist both in one atomic request rather than
// two separate PUTs that could race and lose one of the two updates.
// Reuses the same /api/uploads/items endpoint and .upload-zone/
// .thumb-gallery/.thumb CSS as the existing FileUpload component, so it
// matches the app's existing theme and responsive behavior exactly.
export default function ItemPhotoManager({ mainPhoto, photos = [], onChange }) {
  const { t } = useAuth();
  const mainInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const [uploadingMain, setUploadingMain] = useState(false);
  const [uploadingGallery, setUploadingGallery] = useState(false);
  const [galleryDragOver, setGalleryDragOver] = useState(false);
  const [mainDragOver, setMainDragOver] = useState(false);
  const [error, setError] = useState('');

  async function uploadMainPhoto(fileList) {
    if (!fileList || fileList.length === 0) return;
    setError('');
    setUploadingMain(true);
    try {
      const formData = new FormData();
      formData.append('files', fileList[0]);
      const res = await uploadApi.upload('items', formData);
      const uploaded = res.data.data[0];
      const previous = mainPhoto;
      onChange({ mainPhoto: uploaded, photos });
      if (previous?.publicId) uploadApi.remove(previous.publicId).catch(() => {});
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setUploadingMain(false);
    }
  }

  function removeMainPhoto() {
    if (mainPhoto?.publicId) uploadApi.remove(mainPhoto.publicId).catch(() => {});
    onChange({ mainPhoto: null, photos });
  }

  async function uploadAdditionalPhotos(fileList) {
    if (!fileList || fileList.length === 0) return;
    setError('');
    if (photos.length >= MAX_ADDITIONAL_PHOTOS) {
      setError(t('inventory.photoManager.maxPhotosReached', { max: MAX_ADDITIONAL_PHOTOS }));
      return;
    }
    const remainingSlots = MAX_ADDITIONAL_PHOTOS - photos.length;
    const all = Array.from(fileList);
    const toUpload = all.slice(0, remainingSlots);
    setUploadingGallery(true);
    try {
      const formData = new FormData();
      toUpload.forEach((f) => formData.append('files', f));
      const res = await uploadApi.upload('items', formData);
      onChange({ mainPhoto, photos: [...photos, ...res.data.data] });
      if (all.length > toUpload.length) {
        setError(t('inventory.photoManager.maxPhotosReached', { max: MAX_ADDITIONAL_PHOTOS }));
      }
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setUploadingGallery(false);
    }
  }

  function removeAdditionalPhoto(idx) {
    const target = photos[idx];
    onChange({ mainPhoto, photos: photos.filter((_, i) => i !== idx) });
    if (target?.publicId) uploadApi.remove(target.publicId).catch(() => {});
  }

  // Safe swap (requirement 4): the chosen additional photo becomes
  // mainPhoto; the previous mainPhoto (if any) moves back into the
  // additional-photos array rather than being discarded. Net additional-
  // photo count never increases, so the 10-photo cap can never be
  // violated by this operation. Both fields are sent together in one
  // onChange call so the parent can persist the swap atomically.
  function setAsMain(idx) {
    const chosen = photos[idx];
    const rest = photos.filter((_, i) => i !== idx);
    const nextPhotos = mainPhoto ? [mainPhoto, ...rest] : rest;
    onChange({ mainPhoto: chosen, photos: nextPhotos });
  }

  const mainHref = safeUrl(mainPhoto?.url);
  const galleryFull = photos.length >= MAX_ADDITIONAL_PHOTOS;

  return (
    <div>
      <div className="form-field">
        <label>{t('inventory.photoManager.mainPhotoLabel')}</label>
        <div
          className={`main-photo-box ${mainDragOver ? 'dragover' : ''}`}
          onClick={() => mainInputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setMainDragOver(true); }}
          onDragLeave={() => setMainDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setMainDragOver(false); uploadMainPhoto(e.dataTransfer.files); }}
        >
          {mainHref ? (
            <img src={mainHref} alt={mainPhoto.originalName || t('inventory.photoManager.mainPhotoLabel')} />
          ) : (
            <span className="main-photo-placeholder">
              {uploadingMain ? t('common.saving') : t('inventory.photoManager.noMainPhoto')}
            </span>
          )}
        </div>
        <input
          ref={mainInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => uploadMainPhoto(e.target.files)}
        />
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => mainInputRef.current?.click()} disabled={uploadingMain}>
            {mainPhoto ? t('inventory.photoManager.replace') : t('inventory.photoManager.upload')}
          </button>
          {mainPhoto && (
            <button type="button" className="btn btn-sm btn-danger" onClick={removeMainPhoto}>
              {t('common.delete')}
            </button>
          )}
        </div>
      </div>

      <div className="form-field" style={{ marginTop: 20 }}>
        <label>{t('inventory.photoManager.additionalPhotosLabel', { count: photos.length, max: MAX_ADDITIONAL_PHOTOS })}</label>
        <div
          className={`upload-zone ${galleryDragOver ? 'dragover' : ''}`}
          onClick={() => !galleryFull && galleryInputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); if (!galleryFull) setGalleryDragOver(true); }}
          onDragLeave={() => setGalleryDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setGalleryDragOver(false); if (!galleryFull) uploadAdditionalPhotos(e.dataTransfer.files); }}
        >
          {uploadingGallery
            ? t('common.saving')
            : galleryFull
              ? t('inventory.photoManager.maxPhotosReached', { max: MAX_ADDITIONAL_PHOTOS })
              : t('inventory.photoManager.dragDropHint')}
        </div>
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => uploadAdditionalPhotos(e.target.files)}
        />
        {error && <span className="form-error">{error}</span>}
        {photos.length > 0 && (
          <div className="thumb-gallery">
            {photos.map((p, idx) => {
              const href = safeUrl(p.url);
              return (
                <div className="thumb" key={p.publicId || p._id || idx}>
                  {href ? <img src={href} alt={p.originalName || 'Photo'} /> : <span>{t('inventory.photoManager.unavailable')}</span>}
                  <button type="button" className="remove-btn" onClick={() => removeAdditionalPhoto(idx)} title={t('common.delete')}>×</button>
                  <button type="button" className="set-main-btn" onClick={() => setAsMain(idx)} title={t('inventory.photoManager.setAsMain')}>
                    {t('inventory.photoManager.setAsMainShort')}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
