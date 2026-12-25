import re
from datetime import datetime
from io import BytesIO
from typing import Any

import pdfplumber
import requests

from cheki.banks.base import BankVerifier
from cheki.errors import ReceiptNotFoundError, UpstreamError
from cheki.result import VerificationResult, VerificationStatus

# Same shapes as the manifest's CBE formats (src/lib/manifest/banks.json), current first.
_FT_REFERENCE = re.compile(r"FT[A-Za-z0-9]{8,12}", re.IGNORECASE)
_RECEIPT_ID = re.compile(r"(?:v\d{1,2}-)?[A-Za-z0-9]{10,64}")

# CBE's receipt page asks its own server for the receipt with no app headers.
_RECEIPT_ID_URL = "https://mbreciept.cbe.com.et/api/receipt/{}"
_RECEIPT_ID_HEADERS = {
    "Referer": "https://mbreciept.cbe.com.et/",
    "Accept": "application/json",
}
_NOT_RETURNED = (
    "CBE did not return this receipt, so it is not confirmed. CBE's receipt service currently answers only "
    "for recent receipts; for an older receipt use its FT reference with account_number."
)
_NOT_SETTLED = "CBE has this receipt but does not mark the payment as completed, so it is not confirmed."
_CURRENCY = re.compile(r"\b(ETB|USD|EUR|GBP)\b", re.IGNORECASE)


def _text(value: object) -> str | None:
    if isinstance(value, str):
        return value.strip() or None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    return None


def _money(value: object) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    raw = _text(value)
    if raw is None:
        return None
    match = re.search(r"\d[\d,]{0,30}(?:\.\d{1,2})?", raw[:200])
    if not match:
        return None
    try:
        return float(match.group(0).replace(",", ""))
    except ValueError:
        return None


def _could_not_retrieve(resp: requests.Response) -> bool:
    """CBE's 502 envelope for an id it returns nothing for (seen 2026-12-24)."""
    try:
        doc = resp.json()
    except ValueError:
        return False
    if not isinstance(doc, dict) or doc.get("error") is not True:
        return False
    text = " ".join(v for v in (doc.get("message"), doc.get("statusMessage")) if isinstance(v, str))
    return "could not retrieve the transaction" in text[:300].lower()


def _status(payment: dict) -> str | None:
    """CBE's payment status, read the way CBE's own receipt page reads it."""
    def up(v: object) -> str:
        return (_text(v) or "").upper()
    if up(payment.get("status")) == "FAILED" or up(payment.get("statusDesc")) == "FAILURE":
        return "Failed"
    third = up(payment.get("thirdPartyStatus"))
    if third and third != "SUCCESS" and up(payment.get("platformTransactionType")) != "A2A":
        return f"Failed ({third[:24]})"
    return _text(payment.get("status")) or _text(payment.get("statusDesc")) or _text(payment.get("thirdPartyStatus"))


def _settled(payment: dict) -> bool:
    """Whether CBE's own page would stamp this payment as completed (same rule as src/lib/parsers/cbe.ts)."""
    def up(v: object) -> str:
        return (_text(v) or "").upper()
    if up(payment.get("status")) == "FAILED" or up(payment.get("statusDesc")) == "FAILURE":
        return False
    third = up(payment.get("thirdPartyStatus"))
    if third:
        return third == "SUCCESS"
    return up(payment.get("status")) in ("", "COMPLETED")


class CBEVerifier(BankVerifier):
    """Commercial Bank of Ethiopia receipt verifier.

    Current format: the Receipt ID from a ``mbreciept.cbe.com.et/<Receipt ID>``
    link or QR code, read from the JSON address CBE's receipt page calls (no
    account number needed; until 2026-12-24 this was
    mb.cbe.com.et/api/v1/transactions/public/transaction-detail, now 403)::

        https://mbreciept.cbe.com.et/api/receipt/<RECEIPT_ID>

    Older receipts (legacy): FT reference plus the last 8 digits of the
    receiving account, a PDF that is often unreachable::

        https://apps.cbe.com.et:100/?id=<FT_REFERENCE><LAST_8_DIGITS_OF_RECEIVER_ACCOUNT>
    """

    BANK_CODE = "cbe"
    BANK_NAME = "Commercial Bank of Ethiopia"

    def verify(self, reference: str, **kwargs: object) -> VerificationResult:
        if _FT_REFERENCE.fullmatch(reference):
            return self._verify_ft_pdf(reference, **kwargs)
        if _RECEIPT_ID.fullmatch(reference):
            return self._verify_receipt_id(reference)
        raise ValueError(
            "Use the Receipt ID from the CBE receipt link (mbreciept.cbe.com.et/<Receipt ID>), "
            "or for an older receipt the FT reference with account_number."
        )

    def _verify_receipt_id(self, receipt_id: str) -> VerificationResult:
        url = _RECEIPT_ID_URL.format(receipt_id)
        try:
            resp = self._get(url, headers=_RECEIPT_ID_HEADERS)
            if resp.status_code == 404:
                # CBE sometimes answers 404 for a receipt it has; ask once more.
                resp = self._get(url, headers=_RECEIPT_ID_HEADERS)
        except requests.RequestException as exc:
            raise UpstreamError(f"CBE receipt service unreachable: {exc}") from exc
        if resp.status_code == 404 or (resp.status_code == 502 and _could_not_retrieve(resp)):
            raise ReceiptNotFoundError(_NOT_RETURNED)
        if resp.status_code != 200:
            raise UpstreamError(f"CBE receipt service unavailable (status {resp.status_code}). Try again.")
        try:
            data: Any = resp.json()
        except ValueError as exc:
            # CBE's firewall answers a rejected request with HTTP 200 and an HTML page.
            raise UpstreamError("CBE's receipt service did not answer with a receipt. Try again.") from exc
        payment = data.get("payment") if isinstance(data, dict) else None
        if not isinstance(payment, dict) or not _text(payment.get("referenceNo")):
            raise UpstreamError("CBE answered, but not in a shape cheki can read.")

        def sub(key: str) -> dict:
            value = payment.get(key)
            return value if isinstance(value, dict) else {}

        other_bank, merchant, bill = sub("otherBank"), sub("merchant"), sub("billPayment")
        receiver_name = (
            _text(payment.get("receiver"))
            or _text(other_bank.get("accountHolderName"))
            or _text(merchant.get("merchantName"))
            or _text(bill.get("payeeName"))
        )
        receiver_account = _text(payment.get("receiverAccount")) or _text(other_bank.get("accountNumber"))
        amount_text = payment.get("amount")
        currency = _text(payment.get("currency"))
        if currency is None and isinstance(amount_text, str):
            found = _CURRENCY.search(amount_text[:60])
            currency = found.group(1) if found else None
        transaction_date = None
        date_text = _text(payment.get("dateTime"))
        if date_text:
            for fmt in (None, "%b %d, %Y, %I:%M %p", "%m/%d/%Y, %I:%M:%S %p", "%m/%d/%Y, %H:%M:%S"):
                try:
                    transaction_date = (
                        datetime.fromisoformat(date_text) if fmt is None else datetime.strptime(date_text, fmt)
                    )
                    break
                except ValueError:
                    continue
        return VerificationResult(
            bank=self.BANK_CODE,
            reference=receipt_id,
            status=VerificationStatus.VERIFIED if _settled(payment) else VerificationStatus.FAILED,
            exists=True,
            message=None if _settled(payment) else _NOT_SETTLED,
            amount=_money(amount_text),
            currency=(currency or "ETB").upper(),
            sender_name=_text(payment.get("payer")),
            sender_account=_text(payment.get("payerAccount")),
            receiver_name=receiver_name,
            receiver_account=receiver_account,
            transaction_date=transaction_date,
            source_url=f"https://mbreciept.cbe.com.et/{receipt_id}",
            # The Receipt ID is an opaque share token; the receipt carries the FT id instead.
            raw={
                "response": data,
                "gate_id": "cbe-new",
                "bank_reference": _text(payment.get("referenceNo")),
                "transaction_status": _status(payment),
            },
        )

    def _verify_ft_pdf(self, reference: str, **kwargs: object) -> VerificationResult:
        account_number = str(kwargs.get("account_number", "") or "").replace(" ", "")
        if not account_number or len(account_number) < 8:
            raise ValueError(
                "This is an older CBE FT reference: pass the receiving account_number (at least the last 8 digits), "
                "or use the Receipt ID from the CBE receipt link instead."
            )
        suffix = account_number[-8:]
        verification_id = f"{reference}{suffix}"
        url = f"https://apps.cbe.com.et:100/?id={verification_id}"

        try:
            resp = self._get(url)
        except requests.RequestException as exc:
            raise UpstreamError(
                f"CBE's older receipt service (FT reference + account) is unreachable: {exc}. "
                "Ask for the receipt link or Receipt ID from the CBE app."
            ) from exc

        if resp.status_code != 200 or not resp.content.startswith(b"%PDF"):
            raise ReceiptNotFoundError(
                f"CBE did not return a PDF (status {resp.status_code}). "
                "Reference may be invalid or account suffix incorrect."
            )

        text = self._extract_pdf_text(resp.content)
        if not text or "Commercial Bank of Ethiopia" not in text:
            raise ReceiptNotFoundError("CBE PDF did not contain a valid receipt.")

        parsed = self._parse_receipt(text)
        parsed["source_url"] = url
        parsed["reference"] = reference
        parsed["bank"] = self.BANK_CODE
        return VerificationResult(
            status=VerificationStatus.VERIFIED,
            exists=True,
            **parsed,
        )

    def _extract_pdf_text(self, content: bytes) -> str:
        with pdfplumber.open(BytesIO(content)) as pdf:
            return "\n".join(page.extract_text() or "" for page in pdf.pages)

    def _parse_receipt(self, text: str) -> dict:
        data: dict = {}
        data["raw"] = {"pdf_text": text}

        lines = [line.strip() for line in text.splitlines() if line.strip()]

        for line in lines:
            ref_match = re.search(r"(?:Reference|Receipt|Invoice)\b.*?\b(FT[A-Z0-9]{8,12})\b", line, re.IGNORECASE)
            if ref_match and "bank_reference" not in data["raw"]:
                data["raw"]["bank_reference"] = ref_match.group(1)
            if line.startswith("Payer"):
                data["sender_name"] = line.replace("Payer", "").strip()
            elif line.startswith("Receiver"):
                data["receiver_name"] = line.replace("Receiver", "").strip()
            elif line.startswith("Account"):
                accounts = data.get("accounts", [])
                match = re.search(r"Account\s+([0-9*]+)", line)
                if match:
                    accounts.append(match.group(1))
                    data["accounts"] = accounts
            elif "Transferred Amount" in line:
                match = re.search(r"Transferred Amount\s+([0-9,]+\.\d{2})\s*ETB", line)
                if match:
                    data["amount"] = float(match.group(1).replace(",", ""))
                    data["currency"] = "ETB"
            elif "Payment Date & Time" in line:
                match = re.search(
                    r"Payment Date & Time\s+(\d{1,2}/\d{1,2}/\d{4}),\s+(\d{1,2}:\d{2}:\d{2})\s*(AM|PM)?",
                    line,
                )
                if match:
                    date_str = f"{match.group(1)} {match.group(2)}"
                    if match.group(3):
                        date_str += f" {match.group(3)}"
                    fmt = "%m/%d/%Y %I:%M:%S %p" if match.group(3) else "%m/%d/%Y %H:%M:%S"
                    try:
                        data["transaction_date"] = datetime.strptime(date_str, fmt)
                    except ValueError:
                        pass

        if data.get("accounts"):
            data["sender_account"] = data["accounts"][0]
            if len(data["accounts"]) >= 2:
                data["receiver_account"] = data["accounts"][1]
            data.pop("accounts", None)

        return data
