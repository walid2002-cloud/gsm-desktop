import React, { useState } from 'react';
import Modal from '../shared/Modal';
import { api } from '../../api/client';
import ImportPreviewTable from './ImportPreviewTable';
import {
  readFileAsBase64,
  isAllowedImportFile,
  downloadImportTemplate,
  downloadErrorReport,
} from '../../utils/importFile';

const FIELD_LABELS = {
  full_name: 'Nom complet',
  phone: 'Téléphone',
  email: 'Email',
  level: 'Classe',
  subject: 'Matière',
  percentage: 'Pourcentage',
};

export default function ImportTeachersModal({ open, onClose, onSuccess }) {
  const [step, setStep] = useState('choose');
  const [fileMeta, setFileMeta] = useState(null);
  const [preview, setPreview] = useState(null);
  const [columnMap, setColumnMap] = useState({});
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(null);
  const [result, setResult] = useState(null);
  const [dragOver, setDragOver] = useState(false);

  if (!open) return null;

  function reset() {
    setStep('choose');
    setFileMeta(null);
    setPreview(null);
    setColumnMap({});
    setErr(null);
    setResult(null);
  }

  function handleClose() {
    reset();
    onClose();
  }

  async function processFile(file) {
    if (!file || !isAllowedImportFile(file)) {
      setErr('Format non supporté. Utilisez .xlsx, .xls ou .csv');
      return;
    }
    setErr(null);
    setLoading(true);
    try {
      const fileBase64 = await readFileAsBase64(file);
      const meta = { fileName: file.name, fileBase64 };
      setFileMeta(meta);
      const data = await api('/import/teachers/preview', {
        method: 'POST',
        body: { ...meta, columnMap: Object.keys(columnMap).length ? columnMap : undefined },
      });
      setPreview(data);
      setColumnMap(data.mapping || {});
      setStep(data.needsMapping ? 'mapping' : 'preview');
    } catch (e) {
      setErr(e.message || 'Erreur');
    } finally {
      setLoading(false);
    }
  }

  async function applyMappingAndPreview() {
    if (!fileMeta) return;
    setLoading(true);
    setErr(null);
    try {
      const data = await api('/import/teachers/preview', {
        method: 'POST',
        body: { ...fileMeta, columnMap },
      });
      setPreview(data);
      if (data.needsMapping) {
        setErr('Certaines colonnes obligatoires ne sont pas mappées.');
        return;
      }
      setStep('preview');
    } catch (e) {
      setErr(e.message || 'Erreur');
    } finally {
      setLoading(false);
    }
  }

  async function commitImport() {
    if (!preview?.rows) return;
    setLoading(true);
    setErr(null);
    try {
      const rows = preview.rows.filter((r) => r.status === 'valid' || r.status === 'duplicate');
      const res = await api('/import/teachers/commit', { method: 'POST', body: { rows } });
      setResult({
        ...res.stats,
        errorRows: preview.rows.filter((r) => r.status === 'error'),
      });
      setStep('result');
      onSuccess?.();
    } catch (e) {
      setErr(e.message || 'Erreur import');
    } finally {
      setLoading(false);
    }
  }

  const summary = preview?.summary;

  return (
    <Modal wide title="Importer des professeurs" onClose={handleClose}>
      {err && <p className="form-error">{err}</p>}

      {step === 'choose' && (
        <>
          <p className="muted">Créez les professeurs et leurs affectations classe / matière / pourcentage.</p>
          <div className="import-actions-top">
            <button type="button" className="btn secondary" onClick={() => downloadImportTemplate('teachers/template', 'gsm-modele-professeurs.xlsx').catch((e) => setErr(e.message))}>
              Télécharger un modèle
            </button>
          </div>
          <div
            className={`import-dropzone ${dragOver ? 'drag-over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              processFile(e.dataTransfer.files?.[0]);
            }}
          >
            <p>Glissez votre fichier ici</p>
            <label className="btn btn-lg">
              Choisir un fichier
              <input type="file" accept=".csv,.xlsx,.xls" hidden onChange={(e) => processFile(e.target.files?.[0])} />
            </label>
          </div>
          {loading && <p className="muted">Lecture en cours…</p>}
        </>
      )}

      {step === 'mapping' && preview && (
        <>
          <p>Associez les colonnes du fichier.</p>
          <div className="import-mapping-grid">
            {Object.entries(FIELD_LABELS).map(([field, label]) => (
              <div key={field} className="field">
                <label>{label}{field !== 'phone' && field !== 'email' ? ' *' : ''}</label>
                <select value={columnMap[field] || ''} onChange={(e) => setColumnMap({ ...columnMap, [field]: e.target.value })}>
                  <option value="">— Colonne —</option>
                  {(preview.headers || []).map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <button type="button" className="btn btn-lg" disabled={loading} onClick={applyMappingAndPreview}>Vérifier</button>
        </>
      )}

      {step === 'preview' && preview && (
        <>
          <div className="import-summary-chips">
            <span className="summary-chip import-chip-valid">{summary.valid} valides</span>
            <span className="summary-chip import-chip-dup">{summary.duplicate} doublons</span>
            <span className="summary-chip import-chip-err">{summary.error} erreurs</span>
          </div>
          <ImportPreviewTable rows={preview.rows} type="teachers" />
          <div className="import-footer-actions">
            <button type="button" className="btn secondary" onClick={() => setStep('choose')}>Changer de fichier</button>
            {summary.valid > 0 && (
              <button type="button" className="btn btn-lg" disabled={loading} onClick={commitImport}>
                Importer {summary.valid} affectation{summary.valid > 1 ? 's' : ''}
              </button>
            )}
          </div>
        </>
      )}

      {step === 'result' && result && (
        <>
          <div className="success-banner"><strong>Import terminé</strong></div>
          <ul className="import-result-list">
            <li>{result.teachers_created} professeur{result.teachers_created > 1 ? 's' : ''} créé{result.teachers_created > 1 ? 's' : ''}</li>
            <li>{result.assignments_added} affectation{result.assignments_added > 1 ? 's' : ''} ajoutée{result.assignments_added > 1 ? 's' : ''}</li>
            {result.skipped > 0 && <li>{result.skipped} ignorée{result.skipped > 1 ? 's' : ''}</li>}
          </ul>
          <div className="import-footer-actions">
            <button type="button" className="btn btn-lg" onClick={handleClose}>Fermer</button>
            {result.errorRows?.length > 0 && (
              <button type="button" className="btn secondary" onClick={() => downloadErrorReport('teachers', result.errorRows).catch((e) => setErr(e.message))}>
                Télécharger rapport d&apos;erreurs
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
