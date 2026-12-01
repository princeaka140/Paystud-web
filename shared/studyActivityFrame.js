// The outer document controls where its child can navigate. The activity's own
// policy is installed before the first byte of model-authored markup is parsed.
const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const head = frames => `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}; frame-src ${frames}"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">`;

export function activityFrameDocument(html) {
  const document = head("'none'") + html;
  const srcdoc = document.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return head("about:") + '<style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block}</style>' +
    `<iframe title="Activity workspace" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${srcdoc}"></iframe>`;
}
