/**
 * Wraps untrusted HTML (notebook outputs, converted Word files) for a `sandbox=""` iframe.
 * The sandbox blocks scripts; the policy also blocks network loads, so a file cannot ping a tracker
 * or pull remote images. Inline images and styles still work.
 */
export function sandboxedDocument(html: string): string {
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">`,
    '<style>body{margin:0;padding:1rem;font:0.875rem/1.5 system-ui,sans-serif;color:#1f2328;overflow-wrap:anywhere}',
    'img,svg{max-width:100%;height:auto}table{border-collapse:collapse}td,th{border:1px solid #d0d7de;padding:0.25rem 0.5rem}</style>',
    '</head><body>',
    html,
    '</body></html>',
  ].join('');
}
