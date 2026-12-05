/**
 * Synthetic Abay Bank share pages (the structure of a real abaymobile.com.et
 * /info/ page, 2026-12-01; every value invented, images left out).
 */
export const SYNTH_ABAY_REFERENCE = "000FTRM250000001";
/** Reference No + 11 digits (inferred: the payer account's last 11). */
export const SYNTH_ABAY_TOKEN = `${SYNTH_ABAY_REFERENCE}00000000123`;
export const SYNTH_ABAY_LINK = `https://abaymobile.com.et/info/${SYNTH_ABAY_TOKEN}`;

const tr = (label: string, value: string) =>
  `<tr><td class="table-cell bold t-left">${label}</td><td class="table-cell t-right">${value}</td></tr>`;

export function abayPage(opts: { reference?: string; linkToken?: string; amount?: string } = {}): string {
  const reference = opts.reference ?? SYNTH_ABAY_REFERENCE;
  const linkToken = opts.linkToken ?? SYNTH_ABAY_TOKEN;
  return `<!DOCTYPE html><html lang="en"><head><title>Abay Bank Info</title><script>var x = "<td>Amount</td>";</script></head>
<body><div id="invoice"><table><tr><td><span>Abay Bank S.C</span></td></tr></table>
<table id="txn_tbl" cellspacing="0">
<tr class="table-header"><td colspan="2" class="table-cell bold t-center">Transaction Details</td></tr>
${tr("Payer Name", "TEST PAYER ABAY")}
${tr("Payer Account", "10***********123")}
${tr("Receiver Name", "TEST RECEIVER ABAY")}
${tr("Receiver Account", "20***********456")}
${tr("Type", "Mobile Banking Account Transfer")}
${tr("Reference No", reference)}
${tr("Date", "15/06/2025")}
${tr("Remark", "test &amp; payment")}
${tr("Amount", opts.amount ?? "ETB 500")}
${tr("Service fee", "ETB 2")}
${tr("15% VAT on service fee", "ETB 0.3")}
</table></div>
<button onclick="window.location.href='https://abaymobile.com.et/vat/${linkToken}'">View VAT</button>
<button onclick="window.location.href='https://abaymobile.com.et/download-pdf/${linkToken}'">Download PDF</button>
</body></html>`;
}

/** Abay's unknown-token page as served on 2026-12-05 (styles left out): "404" and "Not Found" sit in separate elements. */
export const SYNTH_ABAY_NOT_FOUND =
  '<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <title>Abay Bank Info</title>\n</head>\n<body>\n  <div class="container">\n    <div class="error-code">404</div>\n    <div class="message">Not Found</div>\n    \n  </div>\n</body>\n</html>\n';
