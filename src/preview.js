/**
 * Build a safe replay document from accumulated stream markup.
 * Browser-only: uses DOMParser and a sandboxed iframe.
 */
export function preparePreview(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(html || ''), 'text/html');
  const notes = [];

  doc.querySelectorAll('script, iframe, object, embed, base, form').forEach((node) => node.remove());
  doc.querySelectorAll('meta').forEach((node) => {
    const equiv = (node.getAttribute('http-equiv') || '').toLowerCase();
    if (equiv === 'refresh' || equiv === 'set-cookie') node.remove();
  });
  for (const node of doc.querySelectorAll('*')) {
    for (const attr of [...node.attributes]) {
      if (/^on/i.test(attr.name)) node.removeAttribute(attr.name);
    }
  }
  doc.querySelectorAll('link[rel~="stylesheet"]').forEach((node) => {
    const href = node.getAttribute('href') || '';
    if (/^(https?:)?\/\//i.test(href)) {
      notes.push(`Remote stylesheet blocked: ${href}`);
      node.remove();
    }
  });
  doc.querySelectorAll('img[src], source[src], video[poster]').forEach((node) => {
    const value = node.getAttribute('src') || node.getAttribute('poster') || '';
    if (/^(https?:)?\/\//i.test(value)) notes.push(`Remote resource blocked: ${value}`);
  });

  const csp = doc.createElement('meta');
  csp.setAttribute('http-equiv', 'Content-Security-Policy');
  csp.setAttribute('content', "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data:; frame-src 'none'; connect-src 'none'; script-src 'none'");
  doc.head.prepend(csp);

  const base = doc.createElement('style');
  base.textContent = 'html,body{margin:0;padding:0}';
  doc.head.append(base);

  return {
    html: '<!doctype html>' + doc.documentElement.outerHTML,
    notes: [...new Set(notes)],
  };
}
