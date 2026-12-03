const ALLOWED = ['.csv', '.xlsx', '.xls'];

export function isAllowedImportFile(file) {
  const name = (file?.name || '').toLowerCase();
  return ALLOWED.some((ext) => name.endsWith(ext));
}

export function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        const base64 = result.split(',')[1] || result;
        resolve(base64);
      } else if (result instanceof ArrayBuffer) {
        let binary = '';
        const bytes = new Uint8Array(result);
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        resolve(btoa(binary));
      } else {
        reject(new Error('Lecture du fichier impossible'));
      }
    };
    reader.onerror = () => reject(new Error('Lecture du fichier impossible'));
    reader.readAsDataURL(file);
  });
}

export async function downloadImportTemplate(path, filename) {
  const { isSupabaseMode } = await import('../lib/supabase');
  if (isSupabaseMode) {
    const { api } = await import('../api/client');
    await api(`/import/${path}`);
    return;
  }
  const { getToken, API_BASE } = await import('../api/client');
  const token = getToken();
  const res = await fetch(`${API_BASE}/api/import/${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error('Téléchargement impossible');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function downloadErrorReport(type, rows) {
  const { isSupabaseMode } = await import('../lib/supabase');
  if (isSupabaseMode) {
    const { api } = await import('../api/client');
    await api(`/import/${type}/error-report`, { method: 'POST', body: { rows } });
    return;
  }
  const { getToken, API_BASE } = await import('../api/client');
  const token = getToken();
  const res = await fetch(`${API_BASE}/api/import/${type}/error-report`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ rows }),
  });
  if (!res.ok) throw new Error('Téléchargement impossible');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = type === 'students' ? 'gsm-import-eleves-erreurs.xlsx' : 'gsm-import-profs-erreurs.xlsx';
  a.click();
  URL.revokeObjectURL(url);
}
