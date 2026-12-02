/**
 * Imprime du HTML sans pop-up (iframe hors écran).
 * Fonctionne après un fetch async — window.open est bloqué dans ce cas.
 */
export function printHtml(html) {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('title', 'Impression GSM');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText =
      'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;';
    document.body.appendChild(iframe);

    const win = iframe.contentWindow;
    const doc = iframe.contentDocument;
    if (!win || !doc) {
      iframe.remove();
      reject(new Error('Impression impossible.'));
      return;
    }

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      iframe.remove();
    };

    win.addEventListener('afterprint', () => setTimeout(cleanup, 500));

    doc.open();
    doc.write(html);
    doc.close();

    const trigger = () => {
      try {
        win.focus();
        win.print();
        resolve();
      } catch (e) {
        cleanup();
        reject(e);
      }
    };

    setTimeout(trigger, 350);
    setTimeout(cleanup, 120000);
  });
}
