import { API_BASE, api, getToken } from '../api/client';
import { printHtml } from './printHtml';
import { isSupabaseMode } from '../lib/supabase';

function isDesktop() {
  return Boolean(window.gsmDesktop?.saveReportPdf);
}

export function isDesktopReportAvailable() {
  return isDesktop();
}

async function fetchReportHtml(apiPath) {
  if (isSupabaseMode) {
    const data = await api(apiPath.startsWith('/') ? apiPath : `/${apiPath}`);
    if (data?.__html) {
      return { html: data.__html, filename: data.filename || 'GSM_rapport.pdf' };
    }
    throw new Error('Rapport HTML indisponible');
  }

  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}/api${apiPath}`, { headers });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || res.statusText || 'Impossible de charger le rapport');
  }
  const html = await res.text();
  const rawName = res.headers.get('X-GSM-Filename');
  let filename = 'GSM_rapport.pdf';
  try {
    filename = decodeURIComponent(rawName || filename);
  } catch {
    filename = rawName || filename;
  }
  return { html, filename };
}

/** @returns {Promise<{success: true, path?: string, web?: boolean, filename?: string}>} */
export async function generateReportPdf(apiPath, fileName) {
  if (window.gsmDesktop?.saveReportPdf && !isSupabaseMode) {
    const result = await window.gsmDesktop.saveReportPdf({
      apiPath,
      token: getToken(),
      fileName,
    });
    if (!result?.success) throw new Error(result?.error || 'Erreur PDF');
    return result;
  }

  const { html, filename } = await fetchReportHtml(apiPath);
  await printHtml(html);
  return { success: true, web: true, filename: fileName || filename };
}

/** @returns {Promise<{success: true, cancelled?: boolean, web?: boolean}>} */
export async function printReport(apiPath) {
  if (window.gsmDesktop?.printReport && !isSupabaseMode) {
    const result = await window.gsmDesktop.printReport({
      apiPath,
      token: getToken(),
    });
    if (!result?.success) throw new Error(result?.error || 'Erreur impression');
    return result;
  }

  const { html } = await fetchReportHtml(apiPath);
  await printHtml(html);
  return { success: true, web: true };
}

export function openPdfFile(filePath) {
  window.gsmDesktop?.openFile?.(filePath);
}

export function revealPdfFile(filePath) {
  window.gsmDesktop?.revealFile?.(filePath);
}

export function buildClassReportPath(levelId, month, mode = 'month', extra = {}) {
  const params = new URLSearchParams({ level_id: levelId, month, mode });
  if (extra.subjectId) params.set('subject_id', extra.subjectId);
  return `/pdf-reports/class?${params}`;
}

export function buildTeacherReportPath(teacherId, month, extra = {}) {
  const params = new URLSearchParams({ teacher_id: teacherId, month });
  if (extra.levelId) params.set('level_id', extra.levelId);
  if (extra.subjectId) params.set('subject_id', extra.subjectId);
  return `/pdf-reports/teacher?${params}`;
}

export function buildCenterReportPath(month) {
  const params = new URLSearchParams();
  if (month) params.set('month', month);
  const q = params.toString();
  return `/pdf-reports/center${q ? `?${q}` : ''}`;
}

export function buildStudentReportPath(studentId, month) {
  const params = new URLSearchParams({ student_id: studentId });
  if (month) params.set('month', month);
  return `/pdf-reports/student?${params}`;
}
