from io import BytesIO

import pdfplumber
import requests
from urllib.parse import quote

from cheki.banks.base import BankVerifier
from cheki.errors import ReceiptNotFoundError, UpstreamError
from cheki.result import VerificationResult, VerificationStatus


class ZemenVerifier(BankVerifier):
    """Zemen Bank receipt verifier.

    Zemen serves a public PDF receipt at:
        https://share.zemenbank.com/ft/<TOKEN>/pdf

    TOKEN is the last 8 digits of the payer's account followed by the
    16-character reference (confirmed on a real receipt, 2026-12-01). Pass the
    24-character token from a share link or QR as ``reference``, or the
    reference with ``account_number`` (the payer's account). The reference
    alone is not found.
    """

    BANK_CODE = "zemen"
    BANK_NAME = "Zemen Bank"

    def verify(self, reference: str, **kwargs: object) -> VerificationResult:
        account = "".join(ch for ch in str(kwargs.get("account_number", "") or "") if ch.isdigit())[-8:]
        is_token = len(reference) == 24 and reference[:8].isdigit()
        token = reference if is_token or not account else f"{account}{reference}"
        url = f"https://share.zemenbank.com/ft/{quote(token, safe='')}/pdf"
        try:
            resp = self._get(url)
        except requests.RequestException as exc:
            raise UpstreamError(f"Zemen receipt endpoint unreachable: {exc}") from exc

        if resp.status_code == 404:
            raise ReceiptNotFoundError("Zemen did not find a receipt for this reference.")
        if resp.status_code != 200 or not resp.content.startswith(b"%PDF"):
            raise UpstreamError(f"Zemen returned status {resp.status_code} and no PDF.")

        text = ""
        with pdfplumber.open(BytesIO(resp.content)) as pdf:
            text = "\n".join(page.extract_text() or "" for page in pdf.pages)

        if not text or "Zemen" not in text:
            raise ReceiptNotFoundError("Zemen PDF did not contain a valid receipt.")

        return VerificationResult(
            bank=self.BANK_CODE,
            reference=reference,
            status=VerificationStatus.VERIFIED,
            exists=True,
            source_url=url,
            raw={"pdf_text": text},
            message="Zemen receipt downloaded. Detailed parsing is not yet implemented.",
        )
