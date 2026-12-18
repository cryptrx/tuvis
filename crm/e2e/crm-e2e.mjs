import { chromium } from '/home/x/.local/lib/node_modules/playwright-core/index.mjs';
const exe='/home/x/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const b = await chromium.launch({executablePath: exe, headless:true, args:['--no-sandbox']});
const p = await b.newPage({viewport:{width:1400,height:1000}});
const errs=[];
p.on('pageerror', e=>{ errs.push('PAGEERR '+e.message); });
p.on('console', m=>{ if(m.type()==='error') errs.push('CONSOLE '+m.text()); });
await p.goto('http://127.0.0.1:8811/', {waitUntil:'networkidle'});
await p.fill('#login-token','e2e-token');
await p.click('#login-form button[type=submit]');
await p.waitForSelector('#app-view:not([hidden])',{timeout:8000});
await p.waitForTimeout(1500);
console.log('dashboard charts:', await p.locator('.apexcharts-svg').count());
console.log('kpi cards:', await p.locator('.kpi-icon').count());
console.log('title:', await p.locator('#page-title').textContent());
await p.screenshot({path:'/tmp/opencode/crm-dash.png', fullPage:false});
const routes=['inbox','contacts','companies','deals','tasks','cases','templates','automation','dlp','settings'];
for(const r of routes){
  await p.goto('http://127.0.0.1:8811/#/'+r);
  await p.waitForTimeout(900);
  const text=(await p.locator('#main-content').innerText()).slice(0,60).replace(/\n/g,' | ');
  console.log(r.padEnd(11),'->',text);
}
// contact detail
await p.goto('http://127.0.0.1:8811/#/contacts'); await p.waitForTimeout(700);
await p.locator('tbody tr').first().click(); await p.waitForTimeout(900);
console.log('contact detail title:', await p.locator('#page-title').textContent(), '| timeline items:', await p.locator('.timeline-item').count());
// inbox detail
await p.goto('http://127.0.0.1:8811/#/inbox'); await p.waitForTimeout(1200);
console.log('inbox bubbles:', await p.locator('.bubble').count());
await p.screenshot({path:'/tmp/opencode/crm-inbox.png', fullPage:false});
// theme switch
await p.click('#theme-menu button:has-text("emerald")').catch(()=>{});
await p.waitForTimeout(300);
console.log('theme:', await p.evaluate(()=>document.documentElement.getAttribute('data-theme')));
console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
await b.close();
