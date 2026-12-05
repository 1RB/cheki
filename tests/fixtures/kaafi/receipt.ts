/**
 * Synthetic eBirr bilingual receipt pages in KAAFI's layout (the structure of
 * a real receipt page, 2026-12-01; every value invented).
 */
export const SYNTH_KAAFI_TOKEN = "AbCdEfGhIjKlMnOpQrSt_-";
export const SYNTH_KAAFI_LINK = `https://receipt.ebirr.com/kaafimf/${SYNTH_KAAFI_TOKEN}`;
export const SYNTH_KAAFI_RECEIPT_NO = "800000000001";
export const SYNTH_KAAFI_SENDER_WALLET = "251911000001";
export const SYNTH_KAAFI_RECEIVER_WALLET = "251922000002";

const cell = (s: string) => `<td>${s}</td>`;
const row = (...cells: string[]) => `<tr>${cells.map(cell).join("")}</tr>`;

export function kaafiPage(opts: { issuer?: string; amount?: string; receiptNo?: string } = {}): string {
  const issuer = opts.issuer ?? "Kaafii Micro Finance Institution S.C";
  const amount = opts.amount ?? "ETB 500";
  const receiptNo = opts.receiptNo ?? SYNTH_KAAFI_RECEIPT_NO;
  return `<!DOCTYPE html><html><head><title>ebirr receipt</title><style>td{padding:2px}</style></head><body>
<div><table>
${row("Ebirr Receipt")}
${row(issuer)}
${row("VAT Reg.", "0000000000")}
${row("TIN No.", "0000000000")}
</table></div>
<table>
${row("", "የክፍያ መረጃ/Transaction information")}
${row("", "DATE:", "2026-05-07 13:09:25 +0300 EAT")}
${row("", "RECEIPT NO:", receiptNo)}
${row("", "AMOUNT:", amount)}
</table>
<table>
${row("Sender Info")}
${row("የከፋይ ስም/Sender Name")}${row("TEST SENDER KAAFI")}
${row("የከፍይ ኢ-ብር ቁጥር./Sender Ebirr no.")}${row(SYNTH_KAAFI_SENDER_WALLET)}
${row("የከፋይ አካውንት አይነት/Sender Type")}${row("Customer")}
${row("Receiver Info")}
${row("የተቀባይ ስም/Receiver name")}${row("TEST RECEIVER KAAFI")}
${row("ተቀባይ ሞባይል.Receiver Account/Mobile")}${row(SYNTH_KAAFI_RECEIVER_WALLET)}
${row("የክፍያው ሁኔታ/transaction status")}${row("Completed")}
</table>
<table>
${row("የክፍያ ዝርዝር/Transaction details")}
${row("የክፍያ ቁጥር/Receipt No.", "የክፍያ ቀን/Payment date", "የተከፈለው መጠን/Settled Amount")}
${row(receiptNo, "2026-05-07 13:09:25 +0300 EAT", "500")}
${row("ቅናሽ/Discount Amount", "ETB 0.0")}
${row("ክፍያዎች /CHARGES", "ETB 0")}
${row("5% የአደጋ አስተዳደር ክፍያ/Disaster Management Charge", "ETB 0")}
${row("15% ቫት/VAT", "ETB 0")}
${row("ጠቅላላ የተክፈለ/Total Amount Paid", "ETB 500")}
${row("የገንዘቡ ልክ በፊደል/Total Amount in word", "ETB Five Hundred Birr")}
${row("የክፍያ ዘዴ/Payment Mode", "P2PTransfer")}
${row("የክፍያ ምክንያት/Payment Reason", `Sent ETB500 to ${SYNTH_KAAFI_RECEIVER_WALLET} from ${SYNTH_KAAFI_SENDER_WALLET}`)}
${row("የክፍያ መንገድ/Payment channel", "Mobile App")}
</table>
<div>ኢ-ብር ስለተጠቀሙ እናመሰግናለን/ Thank you for using ebirr</div>
</body></html>`;
}

export const SYNTH_KAAFI_NOT_FOUND = `<!DOCTYPE html><html><body><h1 style="color:red">Not Found Page</h1></body></html>`;
