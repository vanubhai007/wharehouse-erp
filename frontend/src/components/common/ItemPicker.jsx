import { useEffect, useRef, useState } from 'react';
import { itemApi } from '../../api/endpoints';
import { safeImageSrc } from '../../utils/safeUrl';
import { useAuth } from '../../context/AuthContext';

// Optional Item Picker (Phase D) - reused by Sales Inquiry and Buyer
// Inquiry forms. Searches the existing GET /api/items?search= endpoint
// (by Item ID or name - that endpoint already supports both, no new
// backend search route needed). Purely a convenience: selection is never
// required, and the parent's free-text product fields are completely
// untouched by this component. `value` is either null or a populated item
// object ({_id, itemId, name, category, mainPhoto}) as returned by the
// inquiry's own GET endpoint; `onSelect(item | null)` reports a pick or a
// clear - the caller decides what to submit (just the _id).
export default function ItemPicker({ value, onSelect }) {
  const { t } = useAuth();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    setLoading(true);
    const timer = setTimeout(() => {
      itemApi
        .list({ search: query, limit: 8 })
        .then((res) => setResults(res.data.data))
        .catch(() => setResults([]))
        .finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    function handleClickOutside(e) {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  if (value) {
    const thumbHref = safeImageSrc(value.mainPhoto?.url);
    return (
      <div className="item-picker-selected">
        {thumbHref ? <img src={thumbHref} alt={value.name} /> : <span className="item-picker-thumb-placeholder" />}
        <div className="item-picker-selected-info">
          <strong>{value.itemId}</strong> — {value.name}
          {value.category && <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{value.category}</div>}
        </div>
        <button type="button" className="btn btn-sm btn-secondary" onClick={() => onSelect(null)}>{t('common.clear')}</button>
      </div>
    );
  }

  return (
    <div className="item-picker" ref={boxRef}>
      <input
        value={query}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        placeholder={t('inventory.itemPicker.searchPlaceholder')}
      />
      {open && query.trim() && (
        <div className="item-picker-dropdown">
          {loading ? (
            <div className="item-picker-row item-picker-row--empty">{t('common.loading')}</div>
          ) : results.length === 0 ? (
            <div className="item-picker-row item-picker-row--empty">{t('inventory.itemPicker.noResults')}</div>
          ) : (
            results.map((item) => {
              const thumbHref = safeImageSrc(item.mainPhoto?.url);
              return (
                <div key={item._id} className="item-picker-row" onClick={() => { onSelect(item); setQuery(''); setOpen(false); }}>
                  {thumbHref ? <img src={thumbHref} alt={item.name} /> : <span className="item-picker-thumb-placeholder" />}
                  <div>
                    <strong>{item.itemId}</strong> — {item.name}
                    {item.category && <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{item.category}</div>}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
