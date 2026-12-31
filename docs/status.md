# Endpoint status

How [cheki.et/status](https://cheki.et/status), `/status.json`, `/status-history.json` and `GET /api/health` work, and what to set up.

## The pieces

| Piece | Where | What it does |
|-------|-------|--------------|
| Active probe | `.github/workflows/endpoint-health.yml`, `scripts/health-check.ts` | At :17 and :47 (GitHub skips many scheduled runs, so in practice less often), sends each bank its known-fake reference (`src/lib/manifest/endpoints.ts`) and checks the answer's shape |
| Probe + retry | `src/lib/status/probe.ts` | Up to 3 attempts per bank, 0 s, 3 s and 10 s apart (20 s timeout each). Records every attempt, the final outcome, an error code and the latency |
| Status model | `src/lib/status/model.ts` | Hysteresis and the 7-day history (below) |
| Storage | `status-data` branch | `status.json` and `status-history.json`, force-pushed as one orphan commit every run |
| Reading | `src/lib/status/source.ts` | `/status`, `/endpoints`, `/status.json`, `/status-history.json` and `/api/health` read the branch, again after each run (`refresh` job, `POST /api/status/refresh`) with a timer as backup; bundled `public/status.json` is the fallback |
| Passive signal | `src/lib/status/traffic.ts` | Per-bank outcome counters from real `/api/verify` and `/api/verify/batch` checks, per clock hour (optional) |

## States

| Status | When | On /status |
|--------|------|-----------|
| `live` | the last run answered as expected | Working |
| `degraded` | the last run failed (all 3 attempts), the one before did not | Degraded: "often a blip" |
| `down` | 2 or more failed runs in a row | **Down** if the bank answered in the wrong shape (`unexpected-response`), **Unreachable** if nothing answered (`unreachable`: reset, refused, timeout, TLS) |
| `not-checked` | geo-restricted, not probed from this runner | Geo-restricted |
| `in-development` | cheki does not check this bank yet | Not supported yet |

One good run brings a bank straight back to `live`.

Error codes are machine words only, never message bodies: `ECONNRESET`, `ECONNREFUSED`, `ETIMEDOUT`, `ENOTFOUND`, TLS codes such as `CERT_HAS_EXPIRED`, `HTTP_<status>` for an answer with the wrong status, `SHAPE_CHANGED` for the right status with the wrong body, `ENETWORK` when nothing more specific is known.

## Alerts

After each run, `.github/scripts/outage-alert.sh` looks at the banks most people use: CBE, Telebirr, M-Pesa, CBE Birr, Bank of Abyssinia, Awash and Dashen.

- **First failed run (`degraded`):** a second check starts about 10 minutes later, instead of at GitHub's next scheduled run.
- **Second failed run (`down`):** one Telegram message, saying whether the bank changed its answer or cannot be reached.
- **Working again (`live`):** one more message.

The workflow holds no Telegram secret. It calls `POST /api/status/alert` on cheki.et with a token GitHub signs for that run (OIDC), and cheki.et sends the message with the settings `/api/contribute` already uses (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CONTRIB_CHAT_ID`). Only this workflow on `main` is accepted.

To try it: Actions → Endpoint health → Run workflow → tick "Send a test alert to Telegram".

Telebirr and M-Pesa only alert when the Addis runner (below) is on. To watch another bank, add its id to `WATCHED` in the script and to `WATCHED_BANKS` in `src/lib/status/alert.ts`.

## Why a separate branch

The history changes every hour. Committing it to `main` would redeploy production every hour (and reset `/api/health`'s cache), and add 168 commits a week to `main`. Instead:

- the commit job (which runs no repo code) builds one orphan commit with the two files and force-pushes it to `status-data`, so the branch never grows and nothing notifies;
- `vercel.json` only deploys `main`, so the push never builds;
- the next run reads the branch back (`git ls-remote --exit-code`, then `git fetch`). Only a branch that does not exist starts fresh from the bundled file and an empty history; if the branch exists but can't be fetched, or its files don't validate (`--require-previous`), the run fails and publishes nothing, so a GitHub hiccup never wipes the 7-day history or a failure streak;
- the site reads `https://raw.githubusercontent.com/1RB/cheki/status-data/status.json` (and `status-history.json`) through Next's data cache. After each run the workflow's `refresh` job waits 5.5 minutes (GitHub serves the old file for up to 5) and calls `POST /api/status/refresh` with a token GitHub signs for that run; the pages are rebuilt on their next visit. Without that call (it failed, or this is a self-hosted copy, which never gets it) timers take over: with regular visits the pages are up to about two hours behind, and after a quiet spell the first visitor gets the older page and the next one the new data. `/status.json` and `/status-history.json` are `beforeFiles` rewrites to `/api/status` and `/api/status/history`, so the live file wins over the bundled one.

Alternatives considered: the Actions cache is not readable from Vercel; artifacts need an authenticated API call and expire; committing to `main` only on state changes still redeploys on every flap and leaves the uptime stale. A file on a branch is public, needs no token, and is one `git show` away for the next run.

`public/status.json` on `main` is no longer written by CI. It is the fallback when the branch can't be read; the page marks a file older than 3 hours (36 hours for the old daily format) as "may be stale".

## Environment variables

All optional.

| Variable | Where | What it does |
|----------|-------|--------------|
| `CHEKI_STATUS_DATA_URL` | Vercel / self-host | Base URL holding `status.json` and `status-history.json`. Default: the `status-data` branch of 1RB/cheki on raw.githubusercontent.com. `off` uses the bundled file only |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Vercel | Turns on the real-traffic counters (Upstash Redis REST). Without them, counting is a silent no-op |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Vercel | Same, under the names Vercel KV / the Upstash integration sets |
| `CHEKI_CHECK_GEO=1` | runner | Probe geo-restricted banks too (only on an Ethiopian network) |

### Real-traffic counters

Each `/api/verify` and `/api/verify/batch` check that reached a bank adds 1 to a Redis hash `cheki:traffic:v1:<YYYYMMDDHH>` (UTC), field `<bank>:<outcome>`, with an 8-day expiry. Outcomes: `ok` (the bank answered), `notFound` (the bank says no such receipt), `endpointError` (refused, 5xx, no connection), `timeout`. Cache hits and bad input are not counted. Nothing else is stored: no reference, amount, name, account, phone, IP or error text. The write is fire-and-forget (1.5 s timeout, run after the response with `after()` on Vercel); a slow or failing store never delays or fails a check.

`/status` shows, per bank, "last 24 hours: N% of M checks reached the bank · last full hour: …" when a store is set and has data.

Setup: create an Upstash Redis database (the free tier is plenty: about 2 commands per check), or add Upstash from the Vercel Marketplace, and set the two variables on the Vercel project (Production). No redeploy of the cron is needed.

## Optional: an Addis Ababa vantage for Telebirr and M-Pesa

GitHub's runners are outside Ethiopia, so Telebirr and M-Pesa (which only answer Ethiopian IPs) show as geo-restricted. A self-hosted runner on an Ethiopian network can probe them. It is optional; without it nothing changes.

1. On a small always-on machine in Ethiopia (a VPS at an Ethiopian host, or a Raspberry Pi on an office line), with Node 26 and git installed, add a runner (GitHub's runner software 2.327.1 or newer, which the workflow's actions need): GitHub → 1RB/cheki → Settings → Actions → Runners → New self-hosted runner. When `config.sh` asks for labels, add `addis` (it gets `self-hosted` automatically). Install it as a service (`sudo ./svc.sh install && sudo ./svc.sh start`).
2. Settings → Secrets and variables → Actions → Variables: set `CHEKI_ADDIS_RUNNER` to `true`. Optionally set `CHEKI_ADDIS_RUNNER_NAME` (default `self-hosted runner (Addis Ababa, ET)`).
3. `.github/workflows/endpoint-health-addis.yml` then runs every hour at :05 on that runner: `health-check --only-geo` (geo-restricted banks only, same retries), uploaded as a `geo-probes` artifact. The main hourly run (:17) reads the newest such artifact from `main` and uses it instead of "not checked" only when it is at most 2 hours old; `/status` then names both vantages.

Things to know:

- **Security.** This repository is public. A self-hosted runner executes whatever a workflow sends it, and GitHub's advice is not to use them with public repositories. Keep it acceptable by: Settings → Actions → General → "Require approval for all outside collaborators" for fork pull requests; running the runner as an unprivileged user on a machine with nothing else on it; never giving it secrets. Only this workflow (schedule and manual dispatch) targets the `addis` label.
- **If the runner is offline**, only the Addis workflow waits in the queue (GitHub keeps a queued job up to 24 hours; its own concurrency group keeps at most one pending run). The main hourly run never waits for it: with no artifact from the last 2 hours, Telebirr and M-Pesa show "not checked" and every other bank keeps updating. Set `CHEKI_ADDIS_RUNNER` back to `false` (or delete it) while the machine is down.
- A failed or malformed Addis probe does not fail the run: the main run ignores a missing, stale or malformed `geo-probes.json`, drops any result that is not a valid probe result, and only accepts results for the geo-restricted banks.

## Running it locally

```bash
npm run health-check -- --dry-run                         # print, write nothing
npm run health-check -- --out-dir /tmp/status             # write status.json + status-history.json there
CHEKI_CHECK_GEO=1 npm run health-check -- --dry-run       # from an Ethiopian network
```

Without `--previous`/`--history` it reads `public/status.json` as the previous run and starts a fresh history.
