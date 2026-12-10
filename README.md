# WWMD

What would Matt do in that meeting? Drop in a meeting transcript, watch
[Sparkle](https://www.sparkle.ai) find the moments that matter, and get a score from 0 to 100 with a
Start / Stop / Continue list. It's a small site built on Sparkle, here as an example of what an app
on Sparkle looks like.

It scores a one-on-one or a team meeting against the habits in Matt Mochary's
[The Great CEO Within](https://docs.google.com/document/d/1ZJZbv4J6FZ8Dnb0JuMhJxTnwl-dwqx5xl0s65DE3wO8)
that you can hear in a meeting. It's an unofficial scorer, built on the book with his permission.

## How it works

```
transcript ─► parse into turns ─► Sparkle import ─► moments stream back ─► score
              (browser + Worker)   (custom moments)     (SSE, relayed)     (arithmetic)
```

1. `src/shared/transcript.ts` turns a pasted or dropped transcript (WebVTT, SRT, `Name: text`,
   `0:42 - Name` headers, JSON) into turns. The visitor says which speaker is them.
2. The Worker imports the turns into Sparkle (`POST /conversations/import`). Each speaker's name is
   sent with their role, such as `Maya (leader)` and `Jon (team)`, which is how a moment's definition can say
   who has to be speaking.
3. Sparkle listens for the site's 11 custom moments, each a few plain sentences: a leader saying back what they heard, an action left without an owner, a “yes, but”.
4. The page follows the conversation's event stream through the Worker and shows each moment as it
   arrives.
5. `score()` adds the moments up. No model is involved: the same moments always give the same
   score, and every point links to the line that earned it.

### Where the data lives

The site has no database. A transcript, its turns and its moments live in Sparkle, in the
organization the API key belongs to, and a result page (`/c/cnv_…`) is rebuilt from them every time
it's opened. Nothing is cached. Sparkle keeps a conversation for 30 days. Anyone with a result's
link can open it, and result pages tell search engines not to list them.

Whoever uploads a transcript can delete it sooner. The upload returns a random token, which the page
keeps in that browser's local storage; Sparkle keeps only its hash, in the conversation's metadata.
"Delete this result" shows in that browser alone, and erases the conversation from Sparkle. To give
people another way to ask, set `contact` to an email address in `src/shared/wwmd.ts` and it appears in the
footer.

The one thing the Worker stores is today's count of uploads, in a Durable Object.

### Guards against abuse

Nobody signs in, and every upload costs Sparkle minutes, so:

| Guard | What it does | Where it's set |
|-------|--------------|----------------|
| Bot check | An upload needs a [Turnstile](https://developers.cloudflare.com/turnstile/) token, which the Worker checks with Cloudflare. Off until both Turnstile secrets are set. | Secrets `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` |
| Daily ceiling | The site takes 200 uploads a day (UTC) from everyone together, then asks people to come back tomorrow. | `DAILY_LIMIT` in `wrangler.jsonc` |
| Upload rate | One visitor can score 6 meetings a minute. | `SCORE_LIMITER` in `wrangler.jsonc` |
| Read rate | One visitor can open, follow or delete results 120 times a minute. | `READ_LIMITER` in `wrangler.jsonc` |
| Size | A transcript is at most 600,000 characters and 1,000 turns. | `src/shared/transcript.ts` |

| File | Holds |
|------|-------|
| `src/shared/wwmd.ts` | The 11 moments as Sparkle is told to find them, the score, and every word on the pages |
| `src/shared/site.ts` | Names the framework the site scores with |
| `src/shared/framework.ts` | The types and helpers a framework is written with |
| `src/worker/` | The Worker: import, stream and result |
| `src/web/` | The pages |

### The WWMD score

- Five parts worth 20 each. **Accountability**, **Coaching** and **Transparency** are the three
  things the book says must happen at every level of a company (chapter 24). **Feeling heard** is
  from chapter 15 and **Appreciation** from chapter 8. Scoring those two beside the first three is
  our choice, not the book's.
- A part earns points from the lines where the habit happened: an action with one owner and a due
  date, "what's your proposed solution?", "what feedback do you have for me?", "I think I heard you
  say… is that right?", "I appreciate you for…".
- The opposite habits take 2 each, up to 6 per habit and 15 in all: blaming, brushing aside what
  someone raised, handing down the answer, and actions left without an owner or a date.
- Start is the parts that scored low, Stop is the deductions, and Continue is the habits heard.

The definitions were tuned on two made-up one-on-ones (`samples/`), not on real meetings yet.

## Run it

You need Node 23.6 or later and pnpm.

```bash
pnpm install
cp .env.example .env      # add a Sparkle API key
pnpm moments:sync         # create the 11 moments in that Sparkle account
pnpm dev                  # http://localhost:5173
```

The Sparkle account needs the **Pro plan or above**: the site uses more custom moments than Free's
3. On a smaller plan `moments:sync` creates as many as fit, and the site scores with those.

Sparkle runs at most 25 custom moments live in one organization. This site needs 11 of them. It
can share an organization with other apps: every meeting is imported with only this site's
`moment_types`, so Sparkle considers nothing else for it, and the site only opens conversations it
scored itself.

| Command | Does |
|---------|------|
| `pnpm dev` | The site, against the Sparkle key in `.env` |
| `pnpm moments:sync` | Create or update the custom moments (`--dry-run` to preview) |
| `pnpm score <file> <speaker>` | Score one transcript and print every moment Sparkle found |
| `pnpm test` | Parser and scoring tests |
| `pnpm typecheck` | Type check |
| `pnpm run deploy` | Build and deploy to Cloudflare Workers |

## Change what it listens for

Edit a definition in `src/shared/wwmd.ts` and run `pnpm moments:sync`. Editing a live moment makes a new version
in Sparkle, which the script promotes. Meetings already scored keep the moments they got. To see what
a change does, run `pnpm score samples/strong.txt maya`.

Examples in a definition are made up. Don't paste real people's words into one, and don't commit
real transcripts: put them in `fixtures/`, which is ignored.

## Deploy

It runs as one Cloudflare Worker, which holds the Sparkle key and serves the pages.

```bash
pnpm run deploy
pnpm exec wrangler secret put SPARKLE_API_KEY   # a live key
```

To turn on the bot check, create a Turnstile widget in the Cloudflare dashboard for the site's
hostname, then give the Worker its two keys:

```bash
pnpm exec wrangler secret put TURNSTILE_SITE_KEY
pnpm exec wrangler secret put TURNSTILE_SECRET_KEY
```

It's served at wwmd.ceo, and www.wwmd.ceo redirects there. Both are `routes` in `wrangler.jsonc`. The domain's zone has to
be in the same Cloudflare account, and its hostname has to be on the Turnstile widget. To run your
own copy, put your domain there or remove them to use the `workers.dev` address.

The Worker limits one visitor to 6 scored meetings a minute. Every one is an import on the Sparkle
account and uses its minutes.
