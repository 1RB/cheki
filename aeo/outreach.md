# Outreach drafts

> **DRAFTS ONLY. Nothing here has been posted or sent.** Each needs Ray's review and edit before it goes anywhere. Check each venue's rules on self-promotion first.

---

## ShegerPay (DRAFT)
Subject: Open-source receipt checking for Ethiopian banks

Hi ShegerPay team,

I maintain cheki.et, a free, MIT-licensed checker for Ethiopian bank and mobile-money receipts. It asks the issuing bank's own public receipt page and returns the same JSON for every bank, with no API key. If it is useful as a fallback or a cross-check in your verification flow, the REST API and SDKs (TypeScript, Python, Go, PHP, Dart) are at https://cheki.et/developers, and the code is at https://github.com/1RB/cheki. Happy to compare notes on bank endpoints.

Ray (@1RB)

---

## launch.et (DRAFT listing)
**Name:** cheki.et
**One-liner:** Verify an Ethiopian bank receipt for free.
**Description:** cheki.et is a free, open-source checker for Ethiopian bank and mobile-money receipts: it asks the bank that issued a receipt for its own record and shows the amount, sender, receiver and date. No signup, no API key; REST API and SDKs; self-host with Docker.
**Links:** https://cheki.et · https://github.com/1RB/cheki

---

## startuplist.africa (DRAFT listing)
**Name:** cheki.et · **Country:** Ethiopia · **Category:** Fintech / developer tools
**Description:** Same as the launch.et text above.
**Business model:** Free, MIT licensed open source.

---

## dev.to (DRAFT post outline)
**Title:** Verifying Ethiopian bank receipts with one POST request
1. The problem: fake "Transfer successful" screenshots at shop counters.
2. Banks already publish receipts at public URLs; cheki reads them and normalizes the JSON.
3. `curl -X POST https://cheki.et/api/verify` example with the synthetic sample receipt.
4. Honest results: green only when the bank confirms; Telebirr and M-Pesa open the official receipt page until a local relay is live.
5. Self-host with Docker; contribute a bank.
Tags: #opensource #fintech #api #ethiopia

---

## GitHub topics (DRAFT, for the 1RB/cheki repo settings)
`ethiopia`, `receipt-verification`, `payment-verification`, `telebirr`, `cbe`, `mobile-money`, `fintech`, `open-source`, `rest-api`, `nextjs`

---

## Telegram groups (DRAFT message)
Selling online or at a shop? Before you hand over the goods, check the customer's receipt with the bank for free at https://cheki.et. Paste the receipt link, scan the QR or type the reference. No signup. Open source: https://github.com/1RB/cheki

---

## r/Ethiopia (DRAFT post)
**Title:** I built a free tool to check whether a bank receipt is real (CBE, Telebirr, Dashen, BOA and more)
Fake transfer screenshots cost small shops real money. cheki.et asks the bank's own receipt page and shows you the amount, sender, receiver and date. It's free, has no signup and is open source. Feedback and bank requests welcome.
