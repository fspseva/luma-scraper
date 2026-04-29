# Luma Scraper

Scrape host + guest contacts from a list of [Luma](https://luma.com) events, then optionally enrich with X/Twitter bios and flag profiles that look like VCs / funds.

Outputs CSV + JSON you can drop into a spreadsheet or CRM.

## What you get

- `contacts.csv` — every host & guest with their Luma profile + linked socials (Twitter/X, LinkedIn, Instagram, Farcaster).
- `enriched_contacts.csv` — same rows, plus X bio, location, website, follower count, and a VC/fund flag.

## Requirements

- Node.js 18+
- A real Luma account (the guest list is only fully visible to logged-in users)

## Setup

```bash
npm install
cp config.example.json config.json
```

Then open `config.json` and:

1. Set `email` to the email on your Luma account.
2. Replace the `events` array with the events you want to scrape. Each entry needs a `name` (free text) and `url` (the public Luma event URL, e.g. `https://luma.com/abc12345`).
3. Optional: change `guestCap` (default `100`). Set to `0` to scrape every guest of every event — slow, and Luma may rate-limit you.

## Step 1 — Log in

Luma uses email magic-link / 6-digit codes. The login is two-step:

```bash
node login.js
```

This opens Luma's signin page in a headless browser, types your email, and submits. Check your inbox — you'll get a 6-digit code from Luma.

```bash
node login.js 123456
```

Replace `123456` with the code. On success a `luma_session.json` file is written. **Do not commit this file** — it's your auth session.

The session is good for weeks. If scraping later fails with `NOT LOGGED IN`, re-run the two login steps.

## Step 2 — Scrape Luma events

```bash
node scrape-luma.js
```

For each event in `config.json` it:

- Pulls the host(s) and their linked socials.
- Clicks the "and X others" link to expand the guest list, scrolls to load all guests, and records each one (up to `guestCap`).
- Visits each user's Luma profile to grab Twitter/X, LinkedIn, Instagram, Farcaster links.

Progress prints to the terminal. Results are saved every 5 events to `contacts.json`, and a final `contacts.csv` is written at the end.

Tips:
- Headless Chromium is used. Each event takes a couple of minutes; budget ~2–5 min per event with the default cap.
- If an event has no expandable "and X others" link (small events or hosts only), you'll see `No expandable guest list available` and only the hosts will be captured.

## Step 3 — Enrich with X bios (optional)

```bash
node scrape-x-bios.js
```

Reads `contacts.json`, deduplicates X handles, then visits each X profile (logged-out) to pull bio, name, location, website, and follower count. Bios are scanned against a VC keyword list (`venture`, `capital`, `a16z`, `paradigm`, etc.) and flagged.

Outputs:
- `x_bios.json` — raw scrape per handle
- `enriched_contacts.json` — every contact merged with its X bio
- `enriched_contacts.csv` — the spreadsheet-ready version

X aggressively rate-limits scrapers. The script stops automatically after 5 consecutive login walls. If that happens, wait a few hours and re-run — it'll pick up from where it left off if you haven't deleted `x_bios.json` (note: the current script does a fresh run each time; if you need resume support, read existing `x_bios.json` into `profileResults` at startup).

## Files

| File | Purpose |
|---|---|
| `config.example.json` | Template for your config |
| `config.json` | Your config (gitignored) |
| `login.js` | Two-step magic-link login |
| `scrape-luma.js` | Main Luma scraper |
| `scrape-x-bios.js` | X bio enrichment + VC flagger |
| `luma_session.json` | Saved auth session (gitignored) |
| `contacts.{json,csv}` | Output of `scrape-luma.js` |
| `x_bios.json` | Output of `scrape-x-bios.js` |
| `enriched_contacts.{json,csv}` | Final merged output |

## Notes / caveats

- Be respectful of Luma's TOS and the privacy of attendees. Don't redistribute contact lists or use them to spam.
- Luma's DOM changes occasionally. If `Hosts: 0` and `No expandable guest list available` start appearing for events that clearly have guests, the selectors in `scrape-luma.js` may need updating (look for the `text=/and \d+ others/` selector and the `a[href*="/user/"]` queries).
- The VC keyword list in `scrape-x-bios.js` is a starting point — edit `VC_KEYWORDS` to match your filtering needs.
