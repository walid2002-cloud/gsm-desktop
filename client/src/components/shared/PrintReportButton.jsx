import React, { useState } from 'react';
import { generateReportPdf, openPdfFile, printReport, revealPdfFile } from '../../utils/reportPdf';

function fileNameOf(filePath) {
  return filePath?.split(/[/\\]/).pop() || '';
}

export default function PrintReportButton({
  apiPath,
  label,
  printLabel = 'Imprimer',
  downloadLabel = 'Télécharger PDF',
  className = 'btn secondary btn-sm',
  showPrint = true,
  showDownload = true,
}) {
  const printText = label || printLabel;
  const [printing, setPrinting] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  async function handlePrint() {
    if (printing || !apiPath) return;
    setPrinting(true);
    setError(null);
    try {
      await printReport(apiPath);
    } catch (e) {
      setError(e.message || 'Impression impossible. Utilisez Télécharger PDF.');
    } finally {
      setPrinting(false);
    }
  }

  async function handleDownload() {
    if (generating || !apiPath) return;
    setGenerating(true);
    setError(null);
    setDone(null);
    try {
      const result = await generateReportPdf(apiPath);
      setDone(result.web ? `web:${result.filename || 'rapport'}` : result.path);
    } catch (e) {
      setError(e.message || 'Impossible de générer le PDF.');
    } finally {
      setGenerating(false);
    }
  }

  return (
    <span className="print-report-actions">
      {showPrint && (
        <button type="button" className={className} disabled={printing || !apiPath} onClick={handlePrint}>
          {printing ? 'Préparation…' : printText}
        </button>
      )}
      {showDownload && (
        <button type="button" className={className} disabled={generating || !apiPath} onClick={handleDownload}>
          {generating ? 'Génération…' : downloadLabel}
        </button>
      )}
      {done && (
        <span className="report-actions-success">
          {done.startsWith('web:')
            ? 'Le rapport est dans le nouvel onglet. Enregistrez cet onglet en PDF.'
            : `PDF enregistré : ${fileNameOf(done)}`}
          {!done.startsWith('web:') && (
            <>
              <button type="button" className="link-btn" onClick={() => openPdfFile(done)}>
                Ouvrir
              </button>
              <button type="button" className="link-btn" onClick={() => revealPdfFile(done)}>
                Dossier
              </button>
            </>
          )}
        </span>
      )}
      {error && (
        <span className="form-error" role="alert" style={{ display: 'block', marginTop: 6 }}>
          {error}
        </span>
      )}
    </span>
  );
}
