import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import assert from 'node:assert/strict';

const storage = await mkdtemp(tmpdir()+'/lab-perf-');
const port = process.env.TEST_PORT || '4391';
const base = 'http://127.0.0.1:'+port;
const env = {...process.env, PORT:port, HOST:'127.0.0.1', BASE_URL:base, STORAGE_DIR:storage,
  DB_PATH:storage+'/test.sqlite', SEED_DEMO:'0', INIT_ADMIN_USER:'teacher', INIT_ADMIN_PASSWORD:'Lab@123456'};
const child = spawn(process.execPath,['server.mjs'], {env, stdio:['ignore','pipe','inherit']});
let browser;
try {
  await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('Server exited')})]);
  browser = await chromium.launch({executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  const runs = [];
  for(let i=0;i<3;i++){
    const page = await browser.newPage({viewport:{width:1440,height:960}});
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:60,downloadThroughput:2500000,uploadThroughput:2500000});
    const requests=[], errors=[];
    page.on('request',r=>requests.push(new URL(r.url()).pathname));
    page.on('pageerror',err=>{errors.push(err.message);console.error(err.message)});
    const ready = async () => {
      await page.waitForSelector('#app[data-shell="1"] #content',{timeout:10000});
      return page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(Math.round(performance.now()-(window.start || 0))))));
    };
    await page.goto(base+'/');
    const home = await page.evaluate(()=>Math.round(performance.getEntriesByType('navigation')[0].loadEventEnd));
    const homeApi = requests.filter(p=>p==='/api/homepage/public').length;
    await page.goto(base+'/login/');
    await page.fill('#username','teacher');
    await page.fill('#password','Lab@123456');
    await page.waitForTimeout(800);
    await page.evaluate(()=>{window.start=performance.now();document.querySelector('#login-form').requestSubmit()});
    const login = await ready();
    await page.waitForTimeout(600);
    const stats = () => page.evaluate(()=>{
      const files=performance.getEntriesByType('resource').filter(x=>/\.(css|js)$/.test(new URL(x.name).pathname));
      return {files:files.length, network:files.filter(x=>x.transferSize>0).length, bytes:files.reduce((n,x)=>n+x.transferSize,0)};
    });
    const cold = await stats();
    await page.reload({waitUntil:'domcontentloaded'});
    const reload = await ready();
    await page.waitForTimeout(700);
    const warm = await stats();
    requests.length=0;
    const status = await page.evaluate(async()=>{
      const t=performance.now();
      await API.mutate('/members/me/status',{status:'忙碌',note:'test'});
      return Math.round(performance.now()-t);
    });
    await page.waitForTimeout(450);
    assert.equal(await page.evaluate(()=>me().baseStatus),'忙碌');
    assert.deepEqual(errors,[]);
    runs.push({home,homeApi,login,cold,reload,warm,status,requests:[...requests]});
    await page.close();
  }
  console.log(JSON.stringify(runs,null,2));
} finally {
  await browser?.close();
  if(child.exitCode===null) {child.kill();await once(child,'exit');}
  await rm(storage,{recursive:true,force:true});
}
