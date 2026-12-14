# Splitter

Split money with people you are actually with. One person creates a group, shares one code (20 characters for new groups, 16 for groups already in the wild),
everyone's expenses land on every screen live, and the server holds nothing it can read.

The code **is** the key. The browser stretches it into an AES-256-GCM key, seals every name, amount and split
before anything leaves the page, and the Worker only ever sees ciphertext plus the ids, revisions and timestamps
it needs to route and order it. No accounts, no email, no analytics, no third-party script.

**Live:** <https://expense-splitter.332321.xyz/> · **Status:** in development — groups, the ledger, balances,
settlements, edits, delete, charts, export and import are live. The introduction to the product lives at
<https://www.332321.xyz/w/expense-splitter/>.

## What the server knows, and what it cannot do

| The server holds | The server never sees |
| --- | --- |
| a group id (a hash of the code), member ids, one revision number per record, which member wrote which record, sealed blob lengths, timestamps | the code, the key, group names, member names, descriptions, amounts, payers, splits |

Three consequences worth stating before you trust it:

- **A leaked code cannot be revoked.** Anyone holding it can decrypt everything and cannot be locked out. Rotating
  the code (re-sealing every record under a new key) is planned work, not shipped behaviour.
- **The server enforces structure, not meaning.** It can refuse an oversized blob, an unknown record kind, a stale
  revision or an unapproved writer. It cannot check that a split sums to its amount, because it cannot read either
  number. That check is the client's.
- **A malicious server can withhold or replay an old version** to a device that never saw the newer one. It still
  cannot read anything.

## Instrumentation

The only script besides the app is the site's own `/e.js` — no third-party analytics. Auto channels
cover page views, clicks, form changes, errors and dwell. Application code adds only outcomes a click
cannot describe, through one guarded helper (`track`) that calls `window.insights(name, value)`.
Values are always bounded categories: never a name, code, description, amount, currency value or date.

| Event | Value grammar | Question it answers |
| --- | --- | --- |
| `group_created` | — | Did the organizer create a group? |
| `expense_added` | — | Did an expense land in the ledger? |
| `settled` | — | Was a payment recorded? |
| `sync_failed` | `network` · `auth` · `quota` · `conflict` | Why did a write or connection fail? |
| `import` | `ok` · `schema` | Did an import succeed or fail validation? |
| `splitter:entry` | — | How many page loads reached a group? |
| `splitter:member_joined` | — | How many joins were admitted? |
| `splitter:split_mode` | `equal` · `chosen` · `percent` · `shares` · `custom` | Which split mode was chosen? |
| `splitter:input_invalid` | `amount` · `date` · `time` · `note` · `description` · `people` · `split` | Which field refuses input most? |
| `splitter:room_failed` | `full` · `invalid` · `server` · `network` · `conflict` | Why did creating a group fail? |
| `splitter:join_failed` | `full` · `quota` · `auth` · `conflict` · `missing` · `network` | Why did joining fail? |
| `splitter:seal_failed` | — | Did local encryption fail? |
| `splitter:session_abandon` | — | Did a group session end without a recorded payment? |

Currency is picked once at create (a `change` the auto channel already names); rounding is fixed by
the currency pair in the split maths, not a control. Neither is a switch in this build.

## Shape

- **Worker** serves the page and the API on the site's own origin, with the site's CSP.
- **One Durable Object per group**, one storage key per record, plus a singleton registry that caps how many groups
  may be live.
- **No build step** in the browser bundle: plain ES modules, no bundler, no dependency.
- **Money is integer paise** end to end; the remainder of a division goes to the largest share.
- **Conflicts are per record**: a write names the revision it was based on, and a refused write is merged
  field-by-field rather than overwriting a peer.
- **Offline-first:** a service worker caches the shell; the last sealed state and the sealed outbox live in
  this browser, so a reload paints the ledger and queued changes flush once the socket returns.

## Export and import

**Export JSON** downloads one readable file. It is built in the browser from decrypted values, so anyone who
opens it can read every name and amount; the page says so before the button. The filename is
`splitter-YYYY-MM-DD-HHMM.json` in local time, never the group name.

**Import JSON** is offered to the organizer. The whole file is validated before anything is written: a bad
schema, a missing field, a non-integer amount or a split that does not total its expense changes nothing and
names the first failing field. Importing into a group that already has records asks first and states the count.
Imported people become approved roster participants with no login secret, so every device resolves their names
but nobody can sign in as them. A name already in the group gets a suffix (`Name (2)`), never a silent merge.
Every imported record is re-sealed under the current group key, so a file from another group cannot be read
with its key. Importing does not rename the target group or change its currency; a file whose currency differs
from the group's is refused.

`splitter.group/1`:

| Path | Meaning |
| --- | --- |
| `schema` | the literal `splitter.group/1` |
| `group.name` | the group's display name |
| `group.currency` | `INR`, `EUR`, `USD` or `GBP` |
| `members[].name` | a participant's display name, unique in the file |
| `members[].status` | `approved`, `pending` or `removed` |
| `expenses[].description` | what was bought, at most 120 characters |
| `expenses[].amountPaise` | the amount as an integer number of paise |
| `expenses[].paidBy[].name` | a member name |
| `expenses[].paidBy[].amountPaise` | that payer's integer paise; the list totals `amountPaise` |
| `expenses[].split[].name` | a member name |
| `expenses[].split[].amountPaise` | that member's integer paise; the list totals `amountPaise` |
| `expenses[].date` | `YYYY-MM-DD` |
| `expenses[].time` | `HH:MM` |
| `expenses[].note` | free text, at most 500 characters |
| `settlements[].from` | the payer's member name |
| `settlements[].to` | the receiver's member name |
| `settlements[].amountPaise` | the payment as integer paise |
| `settlements[].date` | `YYYY-MM-DD` |
| `settlements[].time` | `HH:MM` |
| `settlements[].note` | free text, at most 500 characters |
| `exportedAt` | ISO-8601 timestamp with the writer's offset |

The file carries no group code, group id, member id, key, ciphertext, IV or room URL.

## Requirements and roadmap

The work-item tree (epic → feature → user story → task) is maintained in a private tracker, not in this repo.
Issues are disabled here. Bug reports and questions are welcome by email, not as issues.

## Development

```bash
npm run dev     # wrangler dev
npm run check   # guards: no third-party refs, no inline handlers, no personal details, no banned copy
npm test        # node:test — crypto, and the Worker's routes against a throwaway wrangler dev
```

`npm run e2e` — two real Chromium profiles against a live Worker — is planned, not written yet.

### Deploy

**Workers Builds is the only deploy path.** The Cloudflare GitHub app is installed on this repository, and the
Workers Builds connection builds `main` on every merge. A branch push only uploads a preview version; it never
takes production traffic, and no Cloudflare credential is stored in the repository or used from a laptop.

If a merged build does not appear live, open the failed **Workers Builds: splitter** check on the commit (or the
build in the Cloudflare dashboard) and retry it there. Do not run `wrangler deploy` locally: it deploys under a
personal OAuth login, bypasses the version the merge produced, and leaves production with no commit to point at.

Prove what is live with

```bash
curl -s https://expense-splitter.332321.xyz/api/health   # {"ok":true,"version":"…"}
```

#### Asset versioning

The Worker sends HTML and `/sw.js` as `no-cache`, any static asset whose URL carries `?v=` as
`public, max-age=31536000, immutable`, and every other static asset as
`public, max-age=0, must-revalidate`. A versioned file is therefore never fetched again by a repeat
visitor: **bump its `?v=` in `public/index.html` in the same commit that changes the file**. Changing
a file without bumping the version leaves the old copy in place for a year. Unversioned module
imports keep their plain URL and revalidate on each load.

The service worker precaches the shell as `splitter-shell-v3`. When the precache list changes, bump
that `VERSION` together with the `?v=` of every versioned entry; `activate` deletes every cache whose
name is not the current one, so a stale shell cannot survive a deploy.

## Licence

AGPL-3.0-or-later. If you run a modified version as a network service, Section 13 requires you to offer its
source to the people using it.
