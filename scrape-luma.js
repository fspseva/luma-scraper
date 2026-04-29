const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, 'config.json');
const SESSION_PATH = path.join(__dirname, 'luma_session.json');
const OUT_JSON = path.join(__dirname, 'contacts.json');
const OUT_CSV = path.join(__dirname, 'contacts.csv');

if (!fs.existsSync(CONFIG_PATH)) {
  console.error('config.json not found. Copy config.example.json to config.json first.');
  process.exit(1);
}
if (!fs.existsSync(SESSION_PATH)) {
  console.error('luma_session.json not found. Run `node login.js` first.');
  process.exit(1);
}

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const events = config.events || [];
const GUEST_CAP = Number.isFinite(config.guestCap) ? config.guestCap : 100;

if (!events.length) {
  console.error('No events defined in config.json.');
  process.exit(1);
}

const profileCache = {};

async function scrapeProfile(page, profileUrl) {
  if (profileCache[profileUrl]) return profileCache[profileUrl];
  const result = { twitter: '', linkedin: '', instagram: '', farcaster: '' };
  try {
    await page.goto(profileUrl, { waitUntil: 'networkidle', timeout: 12000 });
    await page.waitForTimeout(500);
    const links = await page.evaluate(() => {
      const s = { twitter: '', linkedin: '', instagram: '', farcaster: '' };
      document.querySelectorAll('a').forEach(a => {
        const h = a.href || '';
        if ((h.includes('x.com/') || h.includes('twitter.com/')) && !h.includes('LumaHQ')) s.twitter = h;
        else if (h.includes('linkedin.com/')) s.linkedin = h;
        else if (h.includes('instagram.com/') && !h.includes('luma_hq')) s.instagram = h;
        else if (h.includes('warpcast.com/')) s.farcaster = h;
      });
      return s;
    });
    Object.assign(result, links);
  } catch (e) {}
  profileCache[profileUrl] = result;
  return result;
}

async function scrapeEvent(page, event, idx, total) {
  const contacts = [];
  process.stderr.write(`\n[${idx + 1}/${total}] ${event.name}\n`);

  try {
    await page.goto(event.url, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(2500);

    const hostData = await page.evaluate(() => {
      const h = []; const s = new Set();
      document.querySelectorAll('a[href*="/user/"]').forEach(l => {
        const n = l.textContent?.trim();
        if (!n || n.length === 0 || n.length > 100 || s.has(n)) return;
        s.add(n); h.push({ name: n, profileUrl: l.href });
      });
      return h;
    });
    const seenH = new Set();
    const hosts = hostData.filter(h => { if (seenH.has(h.name)) return false; seenH.add(h.name); return true; });

    for (const h of hosts) {
      const p = await scrapeProfile(page, h.profileUrl);
      contacts.push({ event: event.name, eventUrl: event.url, role: 'Host', name: h.name, lumaProfile: h.profileUrl, ...p });
    }
    process.stderr.write(`  Hosts: ${hosts.length}\n`);

    await page.goto(event.url, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(2000);

    try {
      const othersLink = await page.$('text=/and \\d+ others/');
      if (othersLink) {
        await othersLink.click();
        await page.waitForTimeout(3000);

        for (let s = 0; s < 20; s++) {
          await page.evaluate(() => {
            document.querySelectorAll('.lux-overlay, [class*="modal"], [class*="Modal"], [role="dialog"]').forEach(m => {
              const scrollable = m.querySelector('[style*="overflow"], [class*="scroll"]') || m;
              scrollable.scrollTop = scrollable.scrollHeight;
            });
          });
          await page.waitForTimeout(400);
        }

        const allPeople = await page.evaluate(() => {
          const r = []; const s = new Set();
          document.querySelectorAll('a[href*="/user/"]').forEach(l => {
            const n = l.textContent?.trim();
            if (!n || n.length === 0 || n.length > 100 || s.has(n)) return;
            s.add(n); r.push({ name: n, profileUrl: l.href });
          });
          return r;
        });

        const hostNames = new Set(hosts.map(h => h.name));
        const guests = [];
        const seenG = new Set();
        allPeople.forEach(g => {
          if (!hostNames.has(g.name) && !seenG.has(g.name)) { seenG.add(g.name); guests.push(g); }
        });

        process.stderr.write(`  Guests: ${guests.length}\n`);

        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);

        const toScrape = GUEST_CAP > 0 ? guests.slice(0, GUEST_CAP) : guests;
        for (let i = 0; i < toScrape.length; i++) {
          const p = await scrapeProfile(page, toScrape[i].profileUrl);
          contacts.push({ event: event.name, eventUrl: event.url, role: 'Guest', name: toScrape[i].name, lumaProfile: toScrape[i].profileUrl, ...p });
          if ((i + 1) % 25 === 0) process.stderr.write(`    ${i + 1}/${toScrape.length} profiles\n`);
        }
        if (GUEST_CAP > 0 && guests.length > GUEST_CAP) {
          process.stderr.write(`  (capped at ${GUEST_CAP}/${guests.length})\n`);
        }
      } else {
        process.stderr.write(`  No expandable guest list available\n`);
      }
    } catch (e) {
      process.stderr.write(`  Guest err: ${e.message?.substring(0, 80)}\n`);
    }
  } catch (e) {
    process.stderr.write(`  ERR: ${e.message?.substring(0, 80)}\n`);
  }
  return contacts;
}

(async () => {
  const storage = JSON.parse(fs.readFileSync(SESSION_PATH, 'utf8'));
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ storageState: storage });
  const page = await context.newPage();

  await page.goto('https://luma.com/home', { waitUntil: 'networkidle', timeout: 30000 });
  if (page.url().includes('signin')) {
    process.stderr.write('NOT LOGGED IN. Re-run `node login.js`.\n');
    process.exit(1);
  }
  process.stderr.write('LOGGED IN\n');

  const allContacts = [];
  for (let i = 0; i < events.length; i++) {
    const contacts = await scrapeEvent(page, events[i], i, events.length);
    allContacts.push(...contacts);
    if ((i + 1) % 5 === 0 || i === events.length - 1) {
      fs.writeFileSync(OUT_JSON, JSON.stringify(allContacts, null, 2));
      process.stderr.write(`--- ${allContacts.length} contacts saved ---\n`);
    }
  }

  const csvLines = ['Event,Event URL,Role,Name,Luma Profile,Twitter/X,LinkedIn,Instagram,Farcaster'];
  for (const c of allContacts) {
    const esc = (s) => `"${(s || '').replace(/"/g, '""')}"`;
    csvLines.push([esc(c.event), esc(c.eventUrl), esc(c.role), esc(c.name), esc(c.lumaProfile), esc(c.twitter), esc(c.linkedin), esc(c.instagram), esc(c.farcaster)].join(','));
  }
  fs.writeFileSync(OUT_CSV, csvLines.join('\n'));
  process.stderr.write(`\nDONE: ${allContacts.length} contacts -> contacts.csv\n`);
  await browser.close();
})();
