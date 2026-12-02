import React from 'react';
import { formatMoney } from '../../utils/format';

export default function BulkCollectBar({
  totalCount,
  selectedCount,
  selectedTotal,
  allSelected,
  onToggleAll,
  onCollect,
  loading,
}) {
  if (!totalCount) return null;
  return (
    <div className="bulk-collect-bar">
      <label className="bulk-collect-check">
        <input type="checkbox" checked={allSelected} onChange={onToggleAll} />
        Tout sélectionner ({totalCount})
      </label>
      <span className="bulk-collect-summary">
        {selectedCount} sélectionné{selectedCount > 1 ? 's' : ''} · {formatMoney(selectedTotal)}
      </span>
      <button
        type="button"
        className="btn"
        disabled={!selectedCount || loading}
        onClick={onCollect}
      >
        {loading
          ? 'Encaissement…'
          : `Encaisser ${selectedCount || ''} élève${selectedCount > 1 ? 's' : ''}`}
      </button>
    </div>
  );
}
