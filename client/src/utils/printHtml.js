/**
 * Imprime uniquement le rapport.
 * Le navigateur imprimait toute la page quand le rapport était dans une iframe cachée.
 */
export function printHtml(html) {
  return new Promise((resolve, reject) => {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const styleText = [...parsed.querySelectorAll('style')].map((node) => node.textContent || '').join('\n');
    const scoped = styleText.replace(/(^|[^\w-])body(?![\w-])/g, '$1:host');
    const title = parsed.querySelector('title')?.textContent || 'GSM';

    document.getElementById('gsm-print-host')?.remove();
    const host = document.createElement('div');
    host.id = 'gsm-print-host';
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${scoped}</style>${parsed.body?.innerHTML || ''}`;

    let sheet = document.getElementById('gsm-print-style');
    if (!sheet) {
      sheet = document.createElement('style');
      sheet.id = 'gsm-print-style';
      document.head.appendChild(sheet);
    }
    sheet.textContent = `
      @media print {
        body > *:not(#gsm-print-host) { display: none !important; }
        #gsm-print-host { display: block !important; }
      }
    `;

    const previousTitle = document.title;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      host.remove();
      document.title = previousTitle;
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);

    document.title = title;
    setTimeout(() => {
      try {
        window.print();
        resolve();
      } catch (e) {
        cleanup();
        reject(e);
      }
    }, 50);
    setTimeout(cleanup, 120000);
  });
}
