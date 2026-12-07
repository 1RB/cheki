# AEO audit: cheki.et (December 2026)

Audit of how cheki.et shows up in Google search and AI answers for the questions Ethiopian merchants and developers actually ask. Data: Google Search Console, last 28 days, plus manual searches. Shipped in draft PR #89 (stacked on #88).

## Findings

### Brand query
- "cheki": 1,412 impressions, average position 3.42, CTR 5.2%. The bare word is shared with other products and meanings in search (a car marketplace, Japanese instax "cheki" photos, the unrelated npm package `cheki`), so cheki.et competes for its own name.
- "cheki money": 282 impressions, 0 clicks.

### Homepage
- `/`: 392 clicks, 8,651 impressions, average position 5.23.

### USSD code queries (~3,500 impressions, few clicks)
| Query | Impressions | Avg. position |
|---|---|---|
| ebirr code | 581 | 6.9 |
| cbe birr code | 528 | 10.3 |
| telebirr code | 341 | 9.1 |
| ebirr ussd | 243 | — |
| kaafi e birr code free | 180 | — |

cheki.et had no page answering these, so it was shown without being the answer.

### Competitors not tracked before
links.et, wabi.et, alad.et, veriq, justverify, veripay, shegerpay.

### Absent queries
cheki.et does not appear for "ethiopia payment verification api" or "check bank transfer ethiopia".

## What PR #89 changes
- **Schema:** Organization, WebSite and WebApplication carry `alternateName` ["cheki", "cheki.et", "checki", "Cheki Ethiopia"] (name stays "cheki.et"). WebApplication JSON-LD with a free 0 ETB Offer, featureList from bank counts, sameAs.
- **Fact fix:** check.et is free as of 6 Dec 2026; /compare, the home FAQ and the free-receipt guide corrected.
- **Homepage:** H1 "Verify an Ethiopian bank receipt for free" (Amharic "የኢትዮጵያ የባንክ ደረሰኞችን በነፃ ያረጋግጡ"); the shared definition sentence is the first paragraph under the H1, server-rendered, the same words as the JSON-LD. The guides area links the four new guides.
- **Home FAQ (also FAQPage JSON-LD):** "Is cheki free?", "Which banks and wallets can cheki check?" (counts and names from the manifest), "Does cheki store my receipts?" (wording from the privacy page).
- **New guides:** confirm a bank transfer before releasing goods; which bank is this receipt from; ZamZam, Hijra and Rammis receipts; Ethiopian mobile money USSD codes (Telebirr *127#, CBE Birr *847#, M-Pesa *733#, Kaafi Ebirr *602#, COOPay-Ebirr *841#, Nib E-Birr *617#, each with its official source). The USSD guide says a code opens your own wallet and is not proof of payment, and links each wallet's /banks page for checking a receipt; it does not compete with /banks/{code}.
- **llms.txt:** the four new guides listed.

## Next
- Watch GSC for the USSD queries and "check bank transfer ethiopia" over the next 28 days.
- Outreach drafts are in `aeo/outreach.md`; nothing has been posted.
