const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, 'config.json');
const SESSION_PATH = path.join(__dirname, 'luma_session.json');

if (!fs.existsSync(CONFIG_PATH)) {
  console.error('config.json not found. Copy config.example.json to config.json and fill in your email.');
  process.exit(1);
}

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const EMAIL = config.email;
const CODE = process.argv[2];

if (!EMAIL || EMAIL.includes('example.com')) {
  console.error('Set "email" in config.json to your real Luma account email.');
  process.exit(1);
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto('https://luma.com/signin', { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(2000);

  const emailInput = await page.$('input');
  if (!emailInput) {
    console.error('Could not find email input on signin page.');
    await browser.close();
    process.exit(1);
  }
  await emailInput.fill(EMAIL);
  await emailInput.press('Enter');
  await page.waitForTimeout(3000);

  if (!CODE) {
    console.log(`\nMagic-link / verification code requested for ${EMAIL}.`);
    console.log('Check your email for the 6-digit code, then re-run:');
    console.log('   node login.js <6-digit-code>\n');
    await browser.close();
    return;
  }

  console.log('Submitting code:', CODE);
  const codeInputs = await page.$$('input');
  if (codeInputs.length === 1) {
    await codeInputs[0].fill(CODE);
  } else if (codeInputs.length >= 6) {
    for (let i = 0; i < 6; i++) {
      await codeInputs[i].fill(CODE[i]);
    }
  } else {
    await page.keyboard.type(CODE);
  }
  await page.waitForTimeout(2000);

  const submitBtn = await page.$('button[type="submit"]');
  if (submitBtn) await submitBtn.click();
  else await page.keyboard.press('Enter');
  await page.waitForTimeout(5000);

  const storage = await context.storageState();
  fs.writeFileSync(SESSION_PATH, JSON.stringify(storage, null, 2));

  const cookies = await context.cookies('https://luma.com');
  const hasAuth = cookies.some(c => c.name.includes('auth') || c.name.includes('session-key'));
  console.log(hasAuth
    ? `\nSUCCESS: session saved to luma_session.json (${cookies.length} cookies).`
    : `\nWARNING: session saved but no obvious auth cookie. Try running scrape-luma.js to verify.`);

  await browser.close();
})();
