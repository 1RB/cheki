# Changelog

Every cheki SDK ships the same version: npm `cheki-verify` (and `@1rb/cheki-verify` on GitHub Packages), PyPI `cheki`, Packagist `cheki/cheki`, pub.dev `cheki` and the Go module `github.com/1RB/cheki/sdks/go` (tag `sdks/go/vX.Y.Z`). The Dart package keeps its own copy in `sdks/dart/CHANGELOG.md` for pub.dev.

## Unreleased

**Photos: small QR codes are read, with less work** (31 December 2026)
- `/api/ocr` reads QR codes with ZXing (WebAssembly) at the screenshot's own size. It used to shrink the picture first, which made small codes unreadable. jsQR stays as the fallback.
- `/status`, `/endpoints` and `/status.json` are rebuilt when a health check has new results instead of every 5 minutes. A self-hosted copy has no such call and uses timers: with regular visits the pages are up to about two hours behind.

**Telebirr: `reason` is now the payer's note** (28 December 2026)
- `reason` now carries the receipt's Customer Note, the payer's own text, as it does on other banks. It used to carry Telebirr's "Payment Reason", which is the kind of payment ("Send Money to Registered Customer"); that is now `transactionType`. If you read the payment type from `reason` on Telebirr receipts, read `transactionType` instead. A receipt with no note has no `reason`.
- `/api/parse` returns `transactionType`.
- Security: text typed into the note can no longer fill other fields. On a receipt with no bank account row, a note reading "Bank account number 1000..." came back as `bankAccountNumber` and `bankAccountName`.
- Thanks to Ax ([@axialhash](https://github.com/axialhash)), who found that the note was never returned ([#100](https://github.com/1RB/cheki/pull/100)).

**Dashen: the right reference is read from a smaller screenshot** (1 January 2027)
- On a Dashen app screenshot that a chat app had shrunk, cheki could take "SERVICE-CHARGE", or the Transaction Ref that Dashen's receipt page does not accept, for the reference. It now skips the stray marks text recognition leaves after "FT Ref:", and never takes the row below for the value.
- A photo's reference with O read as 0, or I as 1, no longer ends at "not found". When Dashen, CBE, BOA or Amhara has no receipt for it, the checker page asks for up to three other spellings. One is accepted only when the bank's amount is also printed in the photo, because a near-identical reference can be someone else's receipt. The page says which spelling the bank confirmed. Typed references are checked as typed.

**Amhara and Siinqee: an outage no longer reads as a missing receipt** (25 December 2026)
- Amhara: since 22 December its service times out or answers HTTP 400 "Unable to verify transaction." cheki read every Amhara error as "no receipt for this reference", so a real payment could look made up. Only "Invalid input." is now not found; the others are `unconfirmed`, with a message that says a real receipt can get the same answer.
- Siinqee: since 18 December its receipt port often answers in plain HTTP, so the secure connection fails before cheki has asked anything. cheki now tries the connection up to three more times. A receipt is still asked for only once, because Siinqee limits how often a receipt link opens.

**CBE Birr: `reason` is now the payer's note** (28 December 2026)
- `reason` now carries the note the payer typed (the receipt's "Reference" row), as it does on other banks. It used to carry CBE Birr's "Payment Reason", which is the kind of payment ("Send Money"); that is now `transactionType`. If you read the payment type from `reason` on CBE Birr receipts, read `transactionType` instead. A receipt with no note has no `reason`. A phone number in the note is masked. The Python direct verifier does the same.
- Text typed into the note can no longer replace the receipt number or date. A note laid out like the receipt's own details row did, so cheki refused a real payment.
- A receipt whose number cheki can't read is no longer accepted.

**CBE: read receipts from CBE's new receipt address** (24 December 2026)
- On 24 December 2026 CBE's old JSON API, `mb.cbe.com.et/api/v1/transactions/public/transaction-detail/{id}`, began answering HTTP 403 "Application Suspended", so every CBE Receipt ID check failed. cheki now reads `mbreciept.cbe.com.et/api/receipt/{id}`, the address CBE's own receipt page calls. No app headers are needed.
- The answer is nested (`payment.payer`, `payment.receiver`, `payment.amount`, `payment.referenceNo`, `payment.dateTime`, `payment.reason`, with `customer` and `amountInWords` beside it). Confirmed on a real CBE-to-CBE receipt on 25 December 2026: amounts are text ("250.00 ETB"), the date reads "Oct 3, 2026, 9:05 AM", and accounts come back masked. A failed payment (`status` FAILED, `statusDesc` FAILURE, or a wallet or other-bank leg that is not SUCCESS) fails the gate on its status, as CBE's page shows it. A payment CBE returns without its own completed stamp (a CBE-to-CBE transfer with a third-party status, or a status other than COMPLETED) is `unconfirmed`, never verified.
- CBE answers an id it returns nothing for with HTTP 502 `{"error":true,"message":"Could not retrieve the transaction. Please try again later."}`. Another verifier reports the same answer for real receipts older than about a day, so cheki reports it as not confirmed (`code: "unconfirmed"`, HTTP 422 with `checkedUrl`), not as not found, and points to the FT reference + 8 digits fallback. A 404 is asked once more before it is reported the same way. Any other error, and CBE's firewall page (HTTP 200 HTML "Request Rejected"), is an outage.
- Links on the old host, and on `mbreciept.cbe.com.et/api/receipt/`, carry the same token and are read from the new address. The FT reference + account PDF format (apps.cbe.com.et:100) is unchanged.
- The hourly probe expects the 502 envelope. `/endpoints`, the CBE QR guide, the formats guide, README, llms.txt, the SDK contract fixture and the Python direct verifier are updated.

**CBE: a fake receipt link is "not found", not "try again"** (22 December 2026)
- CBE's receipt API answers HTTP 500 for a Receipt ID it never issued ("Invalid or tampered legacy token!", or "Invalid V2 token!" for a `v2-` id). cheki reported that as CBE being unavailable (HTTP 502). It is now "not found" (HTTP 422, `code: "notFound"`). Any other CBE error is still an outage. The Python package already read it this way.

**Endpoint status v2: hourly, with retries, hysteresis and history**
- The endpoint check runs hourly instead of daily. Each bank gets up to 3 attempts (0 s, 3 s, 10 s apart), and every failure is recorded with a machine code: `ECONNRESET`, `ECONNREFUSED`, `ETIMEDOUT`, a TLS code, `HTTP_<status>` or `SHAPE_CHANGED`, never a message body.
- Hysteresis: one failed run shows a bank as degraded, two in a row as down, one good run brings it back. A bank our checker gets no answer from shows as "unreachable from our checker", not "down", since it may be the network path rather than the bank.
- A rolling 7-day history (`/status-history.json`) gives each bank its uptime and last failure on `/status`. Results go to the `status-data` branch, not `main`, so the hourly run never redeploys; `/status`, `/endpoints`, `/status.json` and `/api/health` read it at runtime (refreshed after each run, with a timer as backup) with the bundled `public/status.json` as fallback.
- Optional real-traffic signal: with `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` (or Vercel KV's names) set, `/api/verify` and `/api/verify/batch` count per bank per hour whether the bank answered (ok, not found, endpoint error, timeout). Bank, outcome and hour only; fire-and-forget; a no-op without a store.
- `GET /api/health` uses the same probe and rule: per bank it adds `attempts`, `state` (the /status state with this probe applied), `errorCode` on a failure, and `unexpected-response` as a status; the envelope adds `statusGeneratedAt`. Additive: existing fields are unchanged. The TypeScript SDK types gain the new optional fields.
- An optional self-hosted runner labelled `addis` can probe Telebirr and M-Pesa from an Ethiopian network (`docs/status.md`). It runs as its own workflow; the hourly run uses its newest result only when it is at most 2 hours old and never waits for it, so an offline runner can't stop status updates.
- The hourly run only starts a fresh history when the `status-data` branch does not exist. If the branch exists but can't be read, or its files don't validate, the run publishes nothing instead of wiping 7 days of history and the failure streaks.
- `/status.json` and `/status-history.json` read from the branch are checked field by field (every required row field, v2 fields when present, the history envelope and every run) before they are served; anything else falls back to the bundled file.
- The probe (hourly and `/api/health`) uses the same TLS path as `/api/verify`: Hijra's and Rammis' receipt hosts go through the temporary key pin until it expires on 2027-03-01, so they no longer read as unreachable while verify works. `/api/health` gives Zemen 15 s an attempt (its real answer takes about 10 s) and caps every bank at 24 s, retries included, inside the route's 30 s limit.
- Traffic counters: a BOA QR shown decoded-only counts as an endpoint error (BOA did not answer), an error is counted against the bank that was actually asked (a Dashen link sent with bank `cbe` counts for Dashen), and a geo-blocked bank's timeout stays a timeout behind the fallback link. On `/status`, the bundled daily file's rows no longer claim an hourly probe or 3 attempts.

**Amhara Bank (beta)**
- Amhara Bank (`amhara`): receipts are read from Amhara's own transaction service, `GET transaction.amharabank.com.et/{FT reference}` (no credential), the same request Amhara's receipt page makes. Paste the receipt link (`receipt.amharabank.com.et/?trx={ref}`, also accepted on `transaction.amharabank.com.et/?trx=`), scan the receipt QR (a JSON object `{"transactionId","creditAccountNo"}`; only `transactionId` is read, as `qrData` or in the app), or choose Amhara Bank and type the 12-character FT reference (`FT` + 2-digit year + 3-digit day + 5 letters and digits). cheki never calls the page's `POST /createTransaction`.
- The FT reference has the shape of an older CBE FT reference, so Amhara has no bank-level reference pattern: a bare FT reference is still detected as CBE only, and Amhara is used when the bank is chosen or the input is an Amhara link or QR. A test pins CBE detection.
- A well-formed reference Amhara has no record for answers HTTP 500 `{"status":false,"message":"Internal server error."}`; cheki reports that envelope as not found and does not retry it (a 5xx without it stays an endpoint error). The record's `transactionReference` must equal the reference asked for, and only status `MAT` (the only one seen) is confirmed. For transfers to and from other banks the counterparty comes from `receiverName`/`reveiverAccount` (outgoing) or `sendorName`/`sendorAccount` (incoming), not from Amhara's "A2A Transfer" settlement side. Every account comes back in full and is masked (first digit and last 4); none goes to `raw`. Two real receipts checked; fixtures are synthetic.
- `/endpoints` docs, a daily health probe, the formats guide, README, llms.txt, SDK docs and package descriptions updated: 18 live banks (12 in beta, with Zemen from #85), 16 checked directly, 13 in research.

**Hijra, Rammis, Abay and KAAFI (beta); eBirr coopay tenant**
- Hijra Bank (`hijra`) and Rammis Bank (`rammis`): the QR printed on the receipt links to a public receipt PDF (`receipt.hijradigital.com/pdf?refNo={number}`, `invoice.rammisbank.et/pdf?refNo={number}`). Paste or scan the link, or enter the number. Both banks use the same "Transaction Receipt" template (iText pdfHTML), read by position: labels and values are two columns. An unknown refNo answers HTTP 404 with an empty body. Hijra's receipt does not print the refNo, so the match rests on Hijra answering it; Rammis' newer layout prints it as TNX-REF, which must equal the refNo, plus full account numbers, which cheki masks (first digit and last 4). refNos look sequential: cheki checks one at a time, never a range.
- On 2026-12-02 both receipt hosts served expired TLS certificates (Hijra's since 2026-11-10, Rammis' since 2026-11-22). They are verified via a temporary key pin while the bank's certificate is expired; pin expires 2027-03-01. The pin accepts a connection only for those two exact hosts, only when expiry is the sole failure (the chain still verifies to a trusted root, signatures and hostname are checked), and only when the leaf's public key equals the key seen on 2026-12-02, so only the holder of the bank's private key can pass; a renewed certificate goes through normal verification. Every other host and every other certificate failure is unchanged, and those failures now get a clearer message: an expired or unverifiable bank certificate gets its own fixed message (not "Could not connect to the bank") and is not retried.
- Abay Bank (`abay`): the share link `abaymobile.com.et/info/{token}` (or its `/download-pdf/`, `/download-png/`, `/vat/` siblings). The 27-character token is the 16-character Reference No followed by 11 digits (inferred: the payer account's last 11); the Reference No alone answers 404. The parser requires the page's Reference No to equal the token's first 16 characters and the page's own links to carry the same token; the gate treats the token as opaque.
- KAAFI Microfinance (`kaafi`): eBirr receipt links under the `kaafimf` tenant are read from eBirr's bilingual receipt page (labels in Amharic and English, values in the row under the label). The page never prints the token, so the gate treats it as opaque; KAAFI's issuer name is required, and both wallet numbers (also inside the payment reason) are masked. The shared eBirr parser hands this layout over too.
- eBirr: Cooperative Bank of Oromia (COOPay-Ebirr) is tenant `coopay`. The `coop` route answers HTTP 404 "Cannot GET", so `coop` is no longer accepted.
- `kaafi` and `abay` join `gate.opaqueLookupParsers` in `sdks/fixtures/api-contract.json` and the Python copy. `/endpoints` docs and daily health probes added for all four. Copy, llms.txt, README and the formats guide now count 16 live banks (ten in beta), 14 checked directly, 15 in research.
- Copy audit for the four new banks: `package.json`, both `composer.json` files, the npm and pub.dev descriptions, the SDK READMEs and the `beta` doc comments in every SDK now name KAAFI, Abay, Hijra and Rammis (and Siinqee where a beta list had dropped it). The README intro and endpoint table, the formats guide's at-a-glance table, link-host list and account-number FAQ, and llms.txt's case rules cover them too. The root and `/banks` meta descriptions give four names and a derived count instead of all 14 names (240 characters). A test now pins the package and SDK lists to the manifest, and the pre-commit check compares the direct count instead of a fixed 10.

**Zemen Bank (beta)**
- cheki checks Zemen Bank receipts. Paste the share link (`share.zemenbank.com/ft/{token}/pdf`), scan the receipt QR (it encodes the same link), or enter the 16-character Reference No (e.g. `108IBET250000001`) with the last 8 digits of the payer's account.
- Confirmed on a real receipt on 2026-12-01: the path is `/ft/`, not `/rt/`, and the 24-character token is the payer account's last 8 digits followed by the reference. The bare reference, `/rt/`, a wrong prefix and the full 10-digit account all answer HTTP 404 JSON "Transaction not found.". The receipt masks the payer account (103****1234), so a merchant should ask for the link or QR.
- Two formats: `zemen-share-pdf` (the token, from a link or QR, no account) and `zemen-reference-account` (reference + `accountNumber`). The parser is flagged `referenceIsOpaqueToken`, like CBE's legacy link, because the receipt prints only the reference.
- The parser was rebuilt for the bilingual VAT invoice layout: Payer and Recipient name and account, Reference No, Transaction status, Settled Amount (the transfer), Service Charge, VAT, Total Amount Paid, amount in words, payment reason, invoice number and date. Values stop at the next Amharic label, in one linear pass.
- Copy, llms.txt, README and the formats guide now count 13 live banks, 11 checked directly, 18 in research.

**Siinqee Bank receipts (beta)**
- cheki reads Siinqee Bank receipts from `receipts.siinqeebank.com:871/generate/{reference}`, the link in Siinqee's SMS. The page is keyed by the reference alone, so the 16-character reference after "Ref:" in the SMS works typed too (bank `siinqee`). It is case-sensitive (it can hold a lowercase letter, e.g. `SYN000a000000001`) and never uppercased.
- The receipt page is read as HTML or, when the body is a PDF, through PDF text extraction; fields are taken by label, so the markup does not matter. Verified only when the page says "Transaction is successful" and its Reference No equals the reference asked for exactly. Amount: Transferred Amount (Amount on an incoming instant payment), then Total Amount. Charge Amount, VAT Amount and Total Amount map to `serviceFee`, `serviceFeeVat` and `totalPaid` when numeric. Accounts keep Siinqee's mask (at most 4 digits either side) or are remasked. The customer block (name, phone, TIN, branch) is never returned or kept.
- Anything else (no success line, another reference, no amount) is not confirmed: 422 with `checkedUrl`, never "fake". What Siinqee answers for an unknown reference is unconfirmed: on 2026-11-17 an unknown reference and a real one both answered HTTP 502 "Receipt Unavailable", and cheki's server has not fetched a receipt live yet, hence beta.
- Another verifier reports about five views per receipt: a Siinqee check makes one request and never retries, not even on a timeout or 5xx. Confirmed receipts are cached as before.
- Host and port 871 are allowlisted from the manifest; the URL is rebuilt from the validated reference. Links are recognised in the checker, the QR path and OCR text (OCR keeps the reference's case). The older eBirr route (`receipt.ebirr.com/siinqee/…`, 404 since 2026-10-10) stays as a legacy format.
- Manifest format confidence gains `observed` (seen on real receipts, not yet fetched by cheki) next to `verified` and `inferred`; `/api/banks` and the SDK types document it. The health check probes an all-zero reference; while the unknown-reference shape is unconfirmed, a server error or no answer at all reports "degraded" on /status, rather than counting as an answer or as "not checked".
- Siinqee's description now says it grew out of the Oromia Credit and Saving Share Company microfinance institution. eBirr's `coop` tenant is Cooperative Bank of Oromia (COOPay-Ebirr), a different bank, so its links are checked as eBirr, not Siinqee.

**eBirr: transactioninfo.ebirr.com links (KAAFI)**
- `transactioninfo.ebirr.com/{tenant}-Ebirr/receipt/{number}` links (seen on a KAAFI receipt) are recognised. The host is not in public DNS, so they only open on Ethiopian networks and are never fetched: `/api/verify` answers 502 with the link, rebuilt on the fixed host, as `fallbackUrl`, and the checker says to open it on a phone on an Ethiopian network and compare the amount, receiver and date. `receipt.ebirr.com` links work as before.

**Wegagen Bank (beta)**
- cheki checks Wegagen Bank receipts. Paste the share link (`transinfo.wegagenbanksc.com.et:8183/?id={24 characters}`) or the 24-character share id after `?id=`, or scan the QR printed on the receipt: cheki reads the `?id=` out of it and asks Wegagen's transaction service, which answers the amount, the date, both sides of the payment (account numbers Wegagen does not always mask, every one of them masked again by cheki) and the printed Reference No.
- The printed 16-character Reference No is not a lookup key: only the share id finds the record, and a share id that does not start with the record's reference is rejected. A pasted bare share link is detected as a link, and the QR prose is read only for its `?id=`: the names, accounts and amount around it are ignored.
- Verified 2026-11-11 against three real share links (DigiCert for `*.wegagenbanksc.com.et`, verified without `-k`); an unknown id answers "Transaction not found", which cheki reports as not confirmed, never as fake. The service answers intermittently, so the parser retries once and a check that fails is worth retrying. The daily health check probes it with the share id `CHEKIPROBE00000000000000`.
- The answer's source is Wegagen's own share page. No SDK or CLI code change: `verify` takes the share link as `reference`, and `cheki verify wegagen <share-id>` (or `cheki verify-qr` on the receipt QR) works from the terminal.
- Copy, llms.txt, README, the formats guide and the SDK and Python descriptions now count 12 live banks, 10 checked directly.

**Ahadu Bank (documented, still in development)**
- Ahadu's own receipt service (`receipt.ahadubank.com/digitalReceiptIPS?es={TOKEN}`) is now documented in the manifest and on the bank page, beside the eBirr route cheki already reads for `ahadu`. No parser yet: no real Ahadu receipt has ever been seen, so `ahadu` stays in development and is not checked.

**Bunna Bank (beta)**
- cheki checks Bunna Bank receipts. Paste the receipt link (`online.bunnabanksc.com/receipt/#/{token}`) or scan the QR on the receipt (`online.bunnabanksc.com/#/receipt-v2/{token}`): cheki sends the token to the JSON service behind Bunna's own receipt page and shows the amount, date, payer, receiver (account numbers masked by Bunna) and Bunna's transaction reference. Beta: one real receipt confirmed so far.
- The token is opaque base64 and case-sensitive. Only its URL encoding is normalised (`%2B`, a `+` that became a space, base64url, missing padding), so a link, the QR and a pasted token share one cache entry. A typed transaction number (`BB…`) is rejected before any request: Bunna does not look receipts up by it.
- Bunna answers `{"status":"FAILURE","message":"Something went wrong!"}` for an unknown token, a cut-off link and its own errors alike, so cheki reports that as not confirmed (422 with `checkedUrl`, Bunna's receipt page), never as fake. The daily health check probes an all-zero token and expects that envelope.
- SWIFT code BUNAETAA was already on the bank page (from Bunna's correspondent-banking page). Copy, llms.txt, README, the formats guide and SDK descriptions now count 11 live banks, 9 checked directly. No SDK code change: `verify` takes the link as `reference`.
- Account numbers are kept only in Bunna's own mask (at most 4 characters either side of one run of stars). Anything else, unmasked or partly masked, is remasked to its first character and last 4 (a value of 5 characters or fewer becomes all stars) before it is returned or cached.

**Bank guides and pages say what cheki actually does**
- BOA QR guide and /banks/boa: the QR's AES key and decryption parameters are no longer printed (the guide links `src/lib/parsers/boa.ts`). A decoded QR is never verified: the API example is BOA's record with masked accounts, next to the `decodedOnly` and not-found shapes. Removed: "the QR is the ONLY proof", "no server call", "offline", the ~8ms/~500ms timings and "no account needed". Transfers to other banks: cheki asks BOA (receiving account, then the QR's source account) and shows not confirmed when BOA has no record; whether BOA's endpoint returns them is stated as unconfirmed.
- CBE QR guide: what is known about Receipt IDs is stated as observed (the `fHCx` header, nothing else decoded, HTTP 500 for an unknown ID), not as encryption fact. Adds what green means, dashed mbreciept links and FT case handling; drops unsourced timings. "The link doesn't work" now says the payment is not confirmed if retrying doesn't help.
- Awash: the brute-force and counter-rate material is gone from /banks/awash, the manifest notes and the receipt-formats guide; cheki does not derive the second part of the share link, so it needs the full link. Backend and WAF product names are gone from the guide and manifest. The sample link has the real 10+6 shape, and the /endpoints certificate note matches the parser (TLS verified normally).
- CBE Birr: the bank page's API example includes `phoneNumber` (any bank whose format needs a phone or account digits now shows it), and the page leads with the receipt QR code and link, which carry the receipt number and payer phone.
- Every bank page: a record the bank doesn't have is "not confirmed", never "the receipt is fake"; the how-to FAQs lead with the QR code and link, with the typed reference (plus account digits or phone) as the fallback. The unsourced "2 to 10 seconds" is gone.
- Receipt-formats guide: CBE Birr added to the at-a-glance table; Telebirr and M-Pesa rows say cheki.et opens the official page; unsourced Telebirr prefix meanings, the "definitive" and "same endpoints as check.et and verify.et" claims, and the BOA Selenium claim removed; Siinqee's endpoint corrected and its unconfirmed status stated; Zemen marked in development; the research table lists the in-development banks from the manifest; auto-detection rules match the code; contributions go to the Telegram bot or the private Help us add box, never a public issue with a real link.

**Less clutter on every screen**
- New design rule (CONTRIBUTING.md, "No clutter"): taglines, helper text and secondary labels are cut; where a screen needed them, the layout changes instead.
- Checker: no placeholder repeating the field's label, no bank list under an empty field, no hint under the account field (only an error shows there), no "Reads the bank from…" line in the bank chooser. On a bank page the empty status row folds away. The re-check notice is one shorter sentence. Accessible names, error and recovery messages (including the reference-case hint) are unchanged.
- Home: the hero subtitle and trust line are gone and "for free" moved into the H1; the endpoint list labels only the two link-out wallets; guide cards drop their category and read-time line; the agent-prompt button says what it does ("Copy a prompt for your coding agent") instead of carrying a hint. Footer: the tagline is gone (the legal line stays).
- /banks: grouped under "Checked with the bank" and "Opened on the official receipt page" instead of a chip on every card; cards show the name and, only when it applies, "Account required". The duplicate in-development pill list and the green "Open source" eyebrow are gone.
- Bank pages: no eyebrow over the H1, no caption under the checker, no status chips, no "(required)" on every input. /compare: no subtitle or per-service tagline; the feature column stays put while the table scrolls sideways, replacing the "Swipe the table" caption. /endpoints: the lede is gone and the H1 says "Ethiopian bank receipt endpoints".
- API, SDKs, CLI, llms.txt, class names and the checker's field labels are unchanged.

**Security updates**
- Next.js and eslint-config-next 16.4.1 (GHSA-673q-mjm6-r5xr, CVE-2026-96889 / GHSA-2464-fhr4-w9xw, GHSA-p3m5-59mp-jv5r), sharp resolves 0.35.5 or later, undici resolves 7.30.1 or later (GHSA-qrxm-fqhp-jwvm). Dev only: vitest 4.1.12 with vite 8.1.6 or later. Python SDK: requires `certifi>=2026.10.19` (GHSA-6q48-6c7w-9gw2).
- Next.js 16.4.6 (GHSA-mfr8-8qww-v76h, information disclosure across root params with `unstable_cache()`), which clears the build-time security notice. Dev only: typescript-eslint resolves 8.73.0 and zod 4.6.7 (GHSA-mrhx-c7xc-m3w5) with patched minimatch (GHSA-g3hv-75wg-m249); `npm audit` reports 0 vulnerabilities.

**References typed in lowercase**
- A reference typed in lowercase now works. For the banks whose receipts print references in capitals (CBE FT references, BOA, Telebirr, M-Pesa, Dashen, CBE Birr), cheki trims it, drops spaces and dashes typed inside when that gives the bank's format, and uppercases it: `det0sample` is checked as `DET0SAMPLE`. One shared rule (`src/lib/reference-case.ts`) is used by `POST /api/verify` (so the batch route, the CLI and every SDK get it), `GET /api/receipt`, the cache key and the form.
- Left exactly as given: CBE Receipt IDs (`fHCx…`, `v2-…`), Awash and eBirr/Siinqee share tokens, ZamZam ids (spaces between digits are dropped) and the Telebirr receipt QR payload, whose CRC covers its raw characters. A reference read out of a receipt link or QR is uppercased but never compacted.
- The form shows the reference in capitals when you leave the field or check it. If the bank still has no such receipt, or rejects the reference, and what was typed had lowercase letters, spaces or dashes or not the bank's usual shape, the card adds: "References are usually capital letters and digits (like FT25…). Scan the receipt's QR code or paste its link, or copy the reference exactly as printed."
- SDKs: `getReceiptUrl` / `get_receipt_url` / `GetReceiptURL` send a lowercase or spaced CBE FT reference, Dashen FT Ref or ZamZam id in the bank's form (shared `receiptUrlCases` fixture). Python's deprecated direct mode applies the same rule as the server.

**Guide: the Telebirr receipt QR code**
- New guide at /guides/telebirr-receipt-qr-code: how the Payment QR Code on a Telebirr receipt was decoded (base64, an EMVCo-style TLV over hex characters, a byte TLV holding the transaction number, a case-sensitive CRC-16/CCITT-FALSE), a Python decoder, and why a valid QR is not proof of payment. Synthetic examples only. It follows the link-out copy: cheki.et opens Telebirr's official ethiotelecom receipt page (QR first, link second, typed number as the fallback), and the amount, receiver name and date are checked there.
- Linked from the Telebirr bank page's QR section, the CBE, BOA and receipt-formats guides, the /guides index (For developers) and llms.txt.

**Search fixes from the October Search Console review**
- A path with a capital letter (`/Guides`, which Google had indexed as a 404) now answers one 301 to its lowercase form, query kept (`src/proxy.ts`). API, assets and files are untouched.
- eBirr page: a USSD code section per partner (Nib *617#/*635#, COOPay-Ebirr *841#, Kaafi and Wegagen *602#) and FAQs for the dial code and receipt.ebirr.com. "ebirr code" was the page's top query with no clicks.
- CBE page: an FAQ confirming mbreciept.cbe.com.et (spelled "reciept") is CBE's own receipt address.
- Fraud guide: section 6 is now "Fake Telebirr receipts and SMS spoofing" and covers edited screenshots as well as fake SMS, so the page answers "fake telebirr receipt" again. It says to scan the receipt QR first (link second, typed number as the fallback); cheki opens the official ethiotelecom receipt page, where the amount, receiver name and date are checked.
- README: the heading names the product ("Ethiopian bank receipt verifier") and the banks it checks (8 directly, Telebirr and M-Pesa through their official receipt pages), which become the GitHub page's heading and description text.

**Homepage on phones**
- The endpoint list no longer cuts receipt URLs off: on a phone each URL has its own line under the bank name and badge, and wraps at its slashes and dots. Rows keep a wider right margin so a browser's floating page button doesn't sit on the text. Desktop is unchanged.
- "Let your agent integrate it" now sits where it does on desktop: right after the checker, before the endpoint list, instead of after the FAQ at the very bottom.
- The "Official page" badge on the Telebirr and M-Pesa tiles drops below the name on narrow tiles instead of cutting the name to "T…".

**Telebirr and M-Pesa are link-out until a local relay exists**
- Telebirr and M-Pesa block cloud servers, so cheki.et cannot check them: `POST /api/verify` answers 502 with `fallbackUrl`, the official receipt page. The site now says so instead of counting them as checked live. Copy reads "8 banks and wallets checked directly, plus Telebirr and M-Pesa through their official receipt pages" on the homepage, `/banks`, the Telebirr and M-Pesa pages, `/compare`, `/about`, the guides, the FAQ and its structured data, the meta and web manifest descriptions, the Open Graph cards, `llms.txt`, the README and the SDK READMEs. Direct checks return once a local relay is live.
- The verify card for these banks is titled "Not checked: {bank} blocks cheki's server", stays neutral (never green), keeps "Open the official receipt" as its one primary action, and adds one line: check the amount, the receiver's name and the date before releasing goods. The browser-first panel says the same.
- The Telebirr and M-Pesa Open Graph cards no longer show a "Verified with" result.
- The 502 error text no longer reads "Open the receipt directly: Try the new receipt format: <link>"; it ends "Open the receipt directly: <link>". The response shape and `/api/banks` (both stay `status: "live"`; a self-hosted server on an Ethiopian network checks them) are unchanged.

**Re-check links for shared results**
- A verdict now has a "Copy re-check link" button, and Share and Copy result include the link. Opening it fills the form and asks the bank again in the recipient's browser, so the person receiving it gets the bank's answer, not the sender's.
- The link carries only what was entered (receipt link or reference, bank, and the account digits or phone the bank needs) and nothing about the result. It sits in the URL fragment, so it never reaches the server, logs or analytics, and search engines don't index it. Nothing is stored.

**SDK retries: the `retryable: false` veto is gone**
- No cheki route ever sent `retryable: false` (only two fixtures simulated it), so the field never reached an SDK and its veto never fired. All five SDKs, their READMEs and the fixtures drop it; the `fallbackUrl` veto and the 429/503/GET-5xx rules are unchanged. The dart changelog carries the same note for pub.dev.

## 1.6.0

SDKs: every SDK reads `checkedUrl` (the bank page cheki asked) on a 422 and on failed batch items; see "BOA receipts filed under the payer's account" below. The rest of this entry shipped to cheki.et as it merged.

**Batch check results built for end-of-day reconciliation**
- Several screenshots at once now read like a ledger: the confirmed total on top (bank-confirmed amounts only), then a numbered line per screenshot with its verdict, reference and amount in one right-aligned column.
- A receipt that appears twice is red ("Same receipt as #1") and counted once.
- Rows open in place: the reference (with copy), payer, receiver, paid date, bank, a downscaled preview made only when opened, and the bank's page. Unavailable or rate-limited rows can be retried.
- Images wait their turn ("Waiting") and are scanned one at a time. Reading the text of a screenshot without a QR (OCR) is slow, so it is offered per row or for all of them, not run by default.
- "Show N that need a look" filters to the rows to chase.
- Copy summary (in the screen's own words) and Download CSV. The CSV carries amounts and names only for bank-confirmed first copies, and defuses cells that would run as spreadsheet formulas.
- Screen readers hear the batch once, when it finishes.

**BOA receipts filed under the payer's account**
- BOA files some receipts under the source account's last 5 digits instead of the receiver's (seen on an Apollo app transfer). A BOA QR carries both accounts, so when BOA answers "Invalid reference number" under the receiver and the QR's source account is full (not masked), cheki asks once more under it. An unreadable BOA answer is unconfirmed, never a "no", and triggers no retry. BOA still decides, and its amount must still match the QR.
- A typed BOA lookup that finds nothing now says to try the source account's last 5 digits.
- A 422 from `/api/verify` and a failed batch item now carry `checkedUrl` (https only), the bank page cheki asked, so anyone can see the bank's own answer. The verify card links it as "Bank's answer". Every SDK reads it: `checkedUrl` (TypeScript `ChekiAPIError` and batch items, PHP and Dart), `checked_url` (Python), `CheckedURL` (Go `APIError` and batch items).

**CBE Birr is live (beta)**
- Verified on 2026-10-16 against two real receipts (a wallet transfer and a transfer to a bank account). A matching receipt number and payer phone return the receipt as a one-page PDF, also from outside Ethiopia, so CBE Birr is not geo-blocked. Live banks: 9 → 10; `beta` is true for M-Pesa, ZamZam and CBE Birr.
- Fields read: payer name and wallet number, receiver name and account, amount, service charge, VAT, total paid, date (Addis Ababa time, no offset), status, receipt number, order ID, amount in words, payment reason and payment channel. The PDF prints both phone numbers in full; cheki masks them (`09****1234`).
- The empty "Auto Receipt" page means the receipt number and phone don't match (the earlier contributed receipt was such a pair). It stays "could not confirm" (502 with `fallbackUrl`, the receipt link), never not found, and now says to check both.
- Fix: the real PDF draws its values in a different order from their labels, so flowed text read the payment reason and channel wrongly. The PDF is now read as positioned rows. Real rows also put spaces between the receipt number, date and amount, wrapped long names onto a second row, and print "VAT Registration No" above the VAT amount; all three are handled.
- Phone numbers are sent as `251XXXXXXXXX` (the form CBE Birr's own links use); `09…`, `07…` and `+251…` are accepted. Receipt numbers are 10 or 11 letters and digits.
- Fix: an 11-character receipt number lost its first character in the PDF layout, so the gate would have rejected a real receipt.
- Python direct mode: reads the CBE Birr receipt PDF (phones masked) and runs it through the gate; an empty page is never verified. It no longer crashes with a duplicate `timeout` argument and URL-encodes the receipt number and phone.
- CBE Birr receipt QR: the QR at the bottom right of the receipt is the receipt's own link (`cbepay1.cbe.com.et/aureceipt?TID=…&PH=…`), so a scan or upload fills both the receipt number and the payer phone. It works in the web scanner and photo upload, in `/api/ocr` (which now also returns `phoneNumber`), as `qrData` in `/api/verify` with bank `cbebirr` or no bank, and in `cheki verify-qr <qr-data>`. The pair in the QR wins over a typed phone, and a CBE Birr QR sent with another bank is reported, not re-routed. Like every QR it is only an input.
- Verify panel: a CBE Birr link without a phone opens the phone field, and `07…` (Safaricom) numbers are accepted there as on the server.
- CLI: `cheki verify cbebirr <receipt number> -p <payer phone>` is in the help, `cheki verify-qr` takes the bank as optional, and `cheki info` marks beta banks and the phone requirement.
- Tests use a synthetic PDF with the real layout (`tests/fixtures/cbebirr/synthetic-receipt.ts`); no real receipt data is committed.

## 1.5.0

The first registry release of the SDK rework: npm, PyPI and Packagist 1.4.1 were built from June 2026 code, so everything listed under 1.4.1 below reaches those registries now.

**Safer retries (all SDKs, one shared rule).** At most one retry, and only where it is safe:
- `GET` (banks, health): a network error or a 5xx.
- `POST /api/verify`: a network error, or a 429/503 with a `Retry-After` of at most 60 s.
- `POST /api/verify/batch`: only a 429/503 with a short `Retry-After`. A batch is never replayed after a 5xx (a 504 means it ran out of server time) or a network error, because the replay hit every bank again and charged every receipt against the rate limit.
- Never: timeouts, other 4xx, a geo-blocked bank (502 with `fallbackUrl`, which used to cost an extra ~9 s for the same answer), or an error marked `retryable: false`. A 429 without `Retry-After` is no longer retried.
- `sdks/fixtures/api-contract.json` gained `retryCases`, which every SDK's tests run.

**Fixes**
- Dart: responses are decoded as UTF-8 from the bytes, and `http` must be 1.4.0+ (older `http` decoded `application/json` without a charset as latin1, garbling Amharic names and messages). The Dart SDK constraint is now `>=3.4.0`, as `http` 1.4.0 requires.
- Python: direct mode no longer turns off TLS verification for Awash (Awash serves a complete, publicly trusted chain), so nobody on the network path can forge an Awash receipt.
- Python: a `requests.Session` you pass in is no longer modified. The `User-Agent` and API key go on each request, so the key never leaks to other hosts the session calls, and `close()` leaves your session open.
- Python: batch `index` is the position in the response even if a malformed item is skipped, and an item without `bank` raises `ValueError` (it raised `KeyError`).
- PHP: cURL is limited to HTTP(S); `curl_close()` calls removed (deprecated in PHP 8.5).

**Added**
- `beta` on banks in Python, Go, PHP and Dart (TypeScript always sets it now): true for M-Pesa and ZamZam.
- `orderId` / `order_id` / `OrderID` on results (CBE Birr receipts).
- Batch error items keep `fallbackUrl` when the server sends one.
- `getReceiptUrl` rejects a ZamZam receipt id that is not digits only, as the server does.
- `RECOMMENDED_BATCH_CHUNK` (15) in every SDK; the docs explain chunking long lists.

**Packaging**
- Python: the API client depends on `requests>=2.33.0` and `urllib3>=2.8.0` only. `beautifulsoup4` and `pdfplumber` moved to the `cheki[direct]` extra for the deprecated direct mode (`pdfplumber>=0.11.9`, `pdfminer.six>=20251230`); without it direct mode raises `DirectModeUnavailableError`. The wheel ships `LICENSE` (SPDX `license = "MIT"`). Python 3.14 is tested.
- PHP: requires PHP 8.1+; CI tests 8.1, 8.3 and 8.4. The Packagist package contains only the SDK (`.gitattributes` export-ignore), and the root `composer.json` matches `sdks/php/composer.json`.
- TypeScript: `engines.node` is `>=20`.
- Go: CI tests the `go 1.21` floor and the current release.
- Dart: pubspec description within pub.dev's 60 to 180 characters.

**Release pipeline**
- `scripts/bump-version.sh --files-only X.Y.Z` (release PR) and `--tag-only X.Y.Z` (tag the merged main); it also updates the Go install pin and checks this changelog.
- `publish.yml` fails when a registry already has the version (except on a re-run), checks the wheel and the Packagist dist, and ends with a job that polls every registry until it serves the release from the tagged commit (`scripts/check-registries.mjs`).

## 1.4.1

Repository code (Go and pub.dev shipped it; npm, PyPI and Packagist got it in 1.5.0): banks identified by `id` (`code` kept as an alias), health and batch models that match the API, typed 429 and 413 errors, a 65 s timeout and at most one retry, a client-side limit of 20 receipts per batch, `getReceiptUrl`, decoded-only BOA QR results that never count as verified, Python 3.10+, and the deprecated Python direct mode behind a fail-closed gate.
