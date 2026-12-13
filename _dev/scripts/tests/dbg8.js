const { chromium } = require('playwright');
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const T=[0,1.3,2.6,3.9,5.2,6.5,7.9,9.3,11.0,12.7,14.0,15.13];
const timeAt=(p,T)=>{p=Math.max(0,Math.min(1,p));const x=p*(T.length-1);const i=Math.min(T.length-2,Math.floor(x));return T[i]+(T[i+1]-T[i])*(x-i);};
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport:{width:1440,height:900} });
  const page = await ctx.newPage();
  const errs=[]; page.on('pageerror',e=>errs.push('PAGEERROR '+e.message));
  page.on('console',m=>{ if(m.type()==='error') errs.push('CONSOLE '+m.text()); });
  await page.goto('file:///F:/aim-warehousing-hero/index.html', { waitUntil:'commit' });
  await sleep(300);
  const early = await page.evaluate(()=>({loaders:document.querySelectorAll('.loader').length,
    poster:(()=>{const i=document.querySelector('.hero__poster img');return i?{s:i.currentSrc.split('/').pop(),ok:i.complete&&i.naturalWidth>0}:null;})(),
    videoSrc:document.querySelector('[data-video]').getAttribute('src')}));
  await page.waitForFunction(()=>document.documentElement.classList.contains('is-ready'),null,{timeout:5000});
  await page.evaluate(()=>{const h=document.querySelector('[data-hero]'),s=document.querySelector('[data-sticky]');window.scrollTo(0,(h.offsetHeight-s.offsetHeight)*0.4);});
  await sleep(600);
  const during = await page.evaluate(()=>{const h=document.querySelector('[data-hero]'),s=document.querySelector('[data-sticky]');
    return {p:-h.getBoundingClientRect().top/Math.max(1,h.offsetHeight-s.offsetHeight), t:document.querySelector('[data-video]').currentTime, rs:document.querySelector('[data-video]').readyState};});
  let ok=false,t=0;
  for(let i=0;i<120;i++){ const s=await page.evaluate(()=>{const v=document.querySelector('[data-video]');return {rs:v.readyState,t:v.currentTime};});
    if(s.rs>=2&&s.t>0){ok=true;t=s.t;break;} await sleep(250); }
  const exp=timeAt(during.p,T);
  console.log('early',JSON.stringify(early));
  console.log('during',JSON.stringify(during));
  console.log('video', ok?('rs+clock '+t.toFixed(2)+' want '+exp.toFixed(2)+' d='+Math.abs(t-exp).toFixed(3)):'NEVER LOADED');
  console.log('errors',errs.length?errs:'none');
  await browser.close();
})();
