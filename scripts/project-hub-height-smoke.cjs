// Isolated fallback QA: the Browser plugin's debugger was unavailable.
// Fresh headless context; localhost synthetic fixture only, never an existing profile/CDP.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const origin = 'http://127.0.0.1:5479';
const output = path.resolve('tmp/project-hub-unslop');
const evidence = {browser:'isolated headless msedge', syntheticOnly:true, origin, cases:[], errors:[], blocked:[]};
const stable = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function open(page, {width,height=844,theme,density='default',phase='after',selected=false}) {
  await page.setViewportSize({width,height});
  await page.goto(`${origin}/qa/project-overview/?fixture=unslop&theme=${theme}&density=${density}&heightPhase=${phase}`);
  await page.getByRole('button',{name:/^Исследование и развитие местных инициатив/}).click();
  await page.getByRole('region',{name:'Работы направления Исследование и развитие местных инициатив',exact:true}).waitFor();
  if(selected) await page.getByRole('button',{name:/^Задача · 11 дек/}).click();
  await stable(page);
}
async function bottom(page) {
  await page.locator('.project-hub-canvas').press('Control+End');
  await page.waitForFunction(() => {
    const canvas=document.querySelector('.project-hub-canvas');
    return canvas.scrollTop + canvas.clientHeight >= canvas.scrollHeight - 1;
  });
  await stable(page);
}
async function geometry(page) {
  return page.evaluate(() => {
    const canvas=document.querySelector('.project-hub-canvas'), board=document.querySelector('.project-hub-task-board');
    const c=canvas.getBoundingClientRect(), b=board.getBoundingClientRect();
    const detail=document.querySelector('.project-hub-workspace.has-selection .project-hub-item-detail');
    return {
      gap:c.bottom-parseFloat(getComputedStyle(canvas).paddingBottom)-b.bottom,
      boardHeight:b.height, boardWidth:b.width, boardScrollWidth:board.scrollWidth,
      laneHeights:[...document.querySelectorAll('.project-hub-task-lane')].map(x=>x.getBoundingClientRect().height),
      laneWidths:[...document.querySelectorAll('.project-hub-task-lane')].map(x=>x.getBoundingClientRect().width),
      maxCard:Math.max(...[...document.querySelectorAll('.project-hub-task-open')].map(x=>x.getBoundingClientRect().height)),
      counts:[...document.querySelectorAll('.project-hub-lane-head > span')].map(x=>Number(x.textContent)),
      detailHeight:detail?.getBoundingClientRect().height,
      overflow:document.documentElement.scrollWidth > innerWidth,
    };
  });
}
async function capture(page, file) { await stable(page); await page.screenshot({path:path.join(output,file),type:'jpeg',quality:85,animations:'disabled'}); }
async function main() {
  for(const phase of ['before','after']) await fs.mkdir(path.join(output,'board-height',phase),{recursive:true});
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    const context = await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce'});
    await context.route('**/*',route=>{
      const url=route.request().url();
      if(new URL(url).origin===origin) return route.continue();
      evidence.blocked.push(url); return route.abort();
    });
    const page=await context.newPage();
    page.on('pageerror',error=>evidence.errors.push(error.message));
    for(const theme of ['light','dark']) for(const width of [1440,390,320]) {
      const height=width===1440?1000:844;
      for(const scene of ['sparse','dense','selected']) for(const phase of ['before','after']) {
        await open(page,{width,height,theme,phase,density:scene==='dense'?'dense':'sparse',selected:scene==='selected'});
        if(width===1440) await bottom(page);
        else await page.locator(scene==='selected'?'.project-hub-item-detail':'.project-hub-task-board').scrollIntoViewIfNeeded();
        const result=await geometry(page);
        assert.equal(result.overflow,false);
        assert(result.laneWidths.every(value=>value>=239.5));
        assert(result.maxCard<=160);
        if(scene!=='dense') assert.deepEqual(result.counts,[1,1,1,0,0]);
        if(phase==='after' && width===1440) assert(Math.abs(result.gap)<=1,`Unused desktop canvas: ${JSON.stringify(result)}`);
        if(width<700) assert(Math.max(...result.laneHeights)<=560.5,'Mobile lanes grew into empty panels');
        await capture(page,`board-height/${phase}/${scene}-${theme}-${width}.jpg`);
        if(phase==='after') {
          const board=page.locator('.project-hub-task-board');
          await board.press('ArrowRight');
          await page.waitForFunction(()=>document.querySelector('.project-hub-task-board').scrollLeft>0);
          result.keyboardScroll=true;
          if(scene==='dense') {
            const stack=page.locator('.project-hub-task-stack').first();
            await stack.hover(); await page.mouse.wheel(0,400);
            await page.waitForFunction(()=>document.querySelector('.project-hub-task-stack').scrollTop>0);
            result.laneScrolled=await stack.evaluate(x=>x.scrollTop);
          }
          if(scene==='selected') {
            const comment=page.getByRole('textbox',{name:'Новый комментарий'});
            await comment.scrollIntoViewIfNeeded();
            result.commentReachable=await comment.isVisible();
            assert(result.commentReachable);
          }
        }
        evidence.cases.push({width,height,theme,phase,scene,...result});
      }
      // Refresh only the affected states in the original four-state gallery.
      await open(page,{width,height,theme});
      await capture(page,`after/workstream-${theme}-${width}.jpg`);
      await page.getByRole('button',{name:/^Задача · 11 дек/}).click();
      await capture(page,`after/board-detail-${theme}-${width}.jpg`);
    }
    for(const phase of ['before','after']) {
      await open(page,{width:1440,height:1440,theme:'light',phase,density:'sparse'});
      await bottom(page);
      const result=await geometry(page);
      await capture(page,`board-height/${phase}/sparse-light-1440x1440.jpg`);
      evidence.cases.push({width:1440,height:1440,theme:'light',phase,scene:'sparse-tall',...result});
    }
    const tall=evidence.cases.filter(x=>x.scene==='sparse-tall');
    assert(tall[1].boardHeight>tall[0].boardHeight+200,'Board did not grow with available height');
    assert(Math.abs(tall[1].gap)<=1);
    assert.deepEqual(evidence.errors,[]);
    assert.deepEqual(evidence.blocked,[]);
    await context.close();
  } finally { await browser.close(); }
  await fs.writeFile(path.join(output,'board-height/evidence.json'),JSON.stringify(evidence,null,2));
  console.log(JSON.stringify({cases:evidence.cases.length,errors:evidence.errors.length,externalRequests:evidence.blocked.length}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
