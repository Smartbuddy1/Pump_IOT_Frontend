import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

// stack.py supplies disposable loopback services and an assigned test device.
const api = new URL(process.env.OMC_TEST_API);
assert.equal(api.hostname, '127.0.0.1');
const proxy = {
  '/p2t-backend': { target: api.origin, ws: true, rewrite: path => path.replace(/^\/p2t-backend/, '') },
  '/api': { target: api.origin },
  '/socket.io': { target: api.origin, ws: true }
};
const server = await preview({ configFile: false, base: '/p2t/', preview: { host: '127.0.0.1', port: 0, proxy } });
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let received;
  const footfall = new Promise(resolve => { received = resolve; });
  page.on('websocket', ws => ws.on('framereceived', frame => {
    if (String(frame.payload).includes('footfall_update')) received();
  }));
  const base = 'http://127.0.0.1:' + server.httpServer.address().port + '/p2t/';
  await page.goto(base + 'login');
  await page.getByPlaceholder('Registered mobile').fill('9000000003');
  await page.getByPlaceholder('Password').fill(process.env.OMC_TEST_PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await page.waitForFunction(() => Boolean(sessionStorage.getItem('token')));
  await page.goto(base + 'machines');
  await page.getByText('TESTOMC001', { exact: true }).first().waitFor();
  execFileSync(process.env.OMC_TEST_PUBLISHER, ['-h','127.0.0.1','-p',process.env.OMC_TEST_MQTT_PORT,
    '-u','TESTOMC001','-P',process.env.OMC_TEST_PASSWORD,'-t','petroleum/iot/telemetry/TESTOMC001',
    '-m','TESTOMC001,PERSON_IN'], { stdio: 'ignore', timeout: 5000 });
  let timer;
  try {
    await Promise.race([footfall, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('No live footfall received')), 8000);
    })]);
  } finally {
    clearTimeout(timer);
  }
  await page.getByRole('heading',{name:'Machines',exact:true}).waitFor();
  for (const route of ['reports','analysis','feedback/TESTOMC001']) {
    await page.goto(base + route);
    await page.getByRole('heading').first().waitFor();
  }
  assert.deepEqual(errors, []);
  console.log('Browser login, live machine footfall, reports, analysis and public feedback passed.');
} finally {
  await browser?.close();
  await server.close();
}
