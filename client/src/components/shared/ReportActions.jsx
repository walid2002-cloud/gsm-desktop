import React, { useState } from 'react';
import {
  generateReportPdf,
  openPdfFile,
  printReport,
  revealPdfFile,
} from '../../utils/reportPdf';

function fileNameOf(filePath) {
  return filePath?.split(/[/\\]/).pop() || '';
}

export default function ReportActions({ apiPath, fileName, downloadLabel = 'Télécharger PDF' }) {
  const [generating, setGenerating] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState(null);

  async function handleDownloadPdf() {
    if (generating) return;
    setGenerating(true);
    setError(null);
    setDone(null);
    try {
      const result = await generateReportPdf(apiPath, fileName);
      setDone(result.web ? `web:${result.filename || fileName || 'rapport'}` : result.path);
    } catch (e) {
      setError(`Impossible de générer le PDF : ${e.message}`);
    } finally {
      setGenerating(false);
    }
  }

  async function handlePrint() {
    if (printing) return;
    setPrinting(true);
    setError(null);
    setDone(null);
    try {
      await printReport(apiPath);
    } catch (e) {
      setError(`Impression impossible : ${e.message}`);
    } finally {
      setPrinting(false);
    }
  }

  return (
    <div className="report-actions">
      <button type="button" className="btn secondary btn-sm allow-readonly" disabled={generating} onClick={handleDownloadPdf}>
        {generating ? 'Génération…' : downloadLabel}
      </button>
      <button type="button" className="btn secondary btn-sm allow-readonly" disabled={printing} onClick={handlePrint}>
        {printing ? 'Préparation…' : 'Imprimer'}
      </button>

      {done && (
        <span className="report-actions-success">
          {done.startsWith('web:')
            ? 'Le rapport est dans le nouvel onglet. Enregistrez cet onglet en PDF.'
            : `PDF téléchargé : ${fileNameOf(done)}`}
          {!done.startsWith('web:') && (
            <>
              <button type="button" className="link-btn" onClick={() => openPdfFile(done)}>
                Ouvrir le PDF
              </button>
              <button type="button" className="link-btn" onClick={() => revealPdfFile(done)}>
                Ouvrir le dossier
              </button>
            </>
          )}
        </span>
      )}

      {error && (
        <span className="report-actions-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
