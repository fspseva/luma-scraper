const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const IN_JSON = path.join(__dirname, 'contacts.json');
const OUT_BIOS = path.join(__dirname, 'x_bios.json');
const OUT_ENRICHED_JSON = path.join(__dirname, 'enriched_contacts.json');
const OUT_ENRICHED_CSV = path.join(__dirname, 'enriched_contacts.csv');

if (!fs.existsSync(IN_JSON)) {
  console.error('contacts.json not found. Run `node scrape-luma.js` first.');
  process.exit(1);
}

const contacts = JSON.parse(fs.readFileSync(IN_JSON, 'utf8'));

const uniqueProfiles = new Map();
for (const c of contacts) {
  const tw = c.twitter || '';
  if (tw && tw.includes('x.com/')) {
    const handle = tw.split('x.com/')[1]?.split('?')[0]?.split('/')[0]?.toLowerCase();
    if (handle && !uniqueProfiles.has(handle)) {
      uniqueProfiles.set(handle, tw);
    }
  }
}

process.stderr.write(`Unique X profiles to scrape: ${uniqueProfiles.size}\n`);

const VC_KEYWORDS = [
  'venture', 'capital', 'vc ', ' vc', 'fund', 'invest', 'portfolio',
  'partner at', 'gp ', 'general partner', 'limited partner', ' lp',
  'angel', 'seed', 'pre-seed', 'series a', 'series b',
  'backing', 'backed', 'allocator', 'asset management',
  'family office', 'hedge fund', 'crypto fund', 'web3 fund',
  'defi fund', 'token fund', 'digital asset', 'ventures',
  'capital partner', 'managing partner', 'principal',
  'a16z', 'pantera', 'paradigm', 'polychain', 'dragonfly',
  'multicoin', 'framework', 'placeholder', 'variant',
  'hack vc', 'galaxy', 'coinbase ventures', 'binance labs',
  'animoca', 'delphi', '1kx', 'electric capital',
  'blockchain capital', 'dao5', 'fabric ventures',
  'hashkey', 'spartan', 'mechanism', 'iosg',
  'sequoia', 'andreessen', 'accel', 'lightspeed',
  'greylock', 'benchmark', 'founders fund', 'tiger global'
];

function flagVC(bio) {
  if (!bio) return { isVC: false, matches: [] };
  const lower = bio.toLowerCase();
  const matches = VC_KEYWORDS.filter(kw => lower.includes(kw));
  return { isVC: matches.length > 0, matches };
}

async function scrapeBio(page, url, handle) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await page.waitForTimeout(2000);

    const data = await page.evaluate(() => {
      const bioEl = document.querySelector('[data-testid="UserDescription"]');
      const bio = bioEl ? bioEl.innerText.trim() : '';

      const nameEl = document.querySelector('[data-testid="UserName"]');
      const name = nameEl ? nameEl.innerText.trim() : '';

      const locEl = document.querySelector('[data-testid="UserLocation"]');
      const location = locEl ? locEl.innerText.trim() : '';

      const linkEl = document.querySelector('[data-testid="UserUrl"] a');
      const website = linkEl ? linkEl.href : '';

      const followersEl = document.querySelector('a[href*="/verified_followers"] span, a[href*="/followers"] span');
      const followers = followersEl ? followersEl.innerText : '';

      return { bio, name, location, website, followers };
    });

    return { handle, ...data, error: '' };
  } catch (e) {
    const pageText = await page.evaluate(() => document.body?.innerText?.substring(0, 300) || '').catch(() => '');
    if (pageText.includes('Sign in') || pageText.includes('Log in')) {
      return { handle, bio: '', name: '', location: '', website: '', followers: '', error: 'login_wall' };
    }
    return { handle, bio: '', name: '', location: '', website: '', followers: '', error: e.message?.substring(0, 60) };
  }
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  });
  const page = await context.newPage();

  const profileResults = {};
  const handles = Array.from(uniqueProfiles.entries());
  let loginWallCount = 0;

  for (let i = 0; i < handles.length; i++) {
    const [handle, url] = handles[i];

    if (loginWallCount > 5) {
      process.stderr.write('\nX is blocking - too many login walls. Stopping.\n');
      break;
    }

    const result = await scrapeBio(page, url, handle);
    profileResults[handle] = result;

    if (result.error === 'login_wall') {
      loginWallCount++;
      process.stderr.write(`  [${i + 1}/${handles.length}] @${handle} - LOGIN WALL (${loginWallCount})\n`);
    } else {
      loginWallCount = 0;
      const vc = flagVC(result.bio);
      const flag = vc.isVC ? ' [VC/FUND]' : '';
      process.stderr.write(`  [${i + 1}/${handles.length}] @${handle}${flag}\n`);
    }

    if ((i + 1) % 50 === 0 || i === handles.length - 1) {
      fs.writeFileSync(OUT_BIOS, JSON.stringify(profileResults, null, 2));
      process.stderr.write(`--- ${Object.keys(profileResults).length} bios saved ---\n`);
    }

    await page.waitForTimeout(1500);
  }

  const enriched = contacts.map(c => {
    const tw = c.twitter || '';
    const handle = tw.includes('x.com/') ? tw.split('x.com/')[1]?.split('?')[0]?.split('/')[0]?.toLowerCase() : '';
    const bio = profileResults[handle] || {};
    const vc = flagVC(bio.bio);
    return {
      ...c,
      xBio: bio.bio || '',
      xName: bio.name || '',
      xLocation: bio.location || '',
      xWebsite: bio.website || '',
      xFollowers: bio.followers || '',
      isVC: vc.isVC ? 'YES' : '',
      vcMatches: vc.matches.join(', ')
    };
  });

  fs.writeFileSync(OUT_ENRICHED_JSON, JSON.stringify(enriched, null, 2));

  const csvLines = ['Event,Event URL,Role,Name,Luma Profile,Twitter/X,LinkedIn,Instagram,X Bio,X Location,X Website,X Followers,Is VC/Fund,VC Keywords'];
  for (const c of enriched) {
    const esc = (s) => `"${(s || '').replace(/"/g, '""').replace(/\n/g, ' ')}"`;
    csvLines.push([
      esc(c.event), esc(c.eventUrl), esc(c.role), esc(c.name),
      esc(c.lumaProfile), esc(c.twitter), esc(c.linkedin), esc(c.instagram),
      esc(c.xBio), esc(c.xLocation), esc(c.xWebsite), esc(c.xFollowers),
      esc(c.isVC), esc(c.vcMatches)
    ].join(','));
  }
  fs.writeFileSync(OUT_ENRICHED_CSV, csvLines.join('\n'));

  const vcCount = enriched.filter(c => c.isVC === 'YES').length;
  process.stderr.write(`\nDONE: ${enriched.length} contacts enriched\n`);
  process.stderr.write(`VC/Fund flagged: ${vcCount}\n`);
  process.stderr.write(`Saved to: enriched_contacts.csv\n`);

  await browser.close();
})();
