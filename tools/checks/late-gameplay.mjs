import assert from 'node:assert/strict';

export const url = new URL(process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/');
url.searchParams.set('debug', '');

export async function startAtMap(page,map,locale='en') {
  // Same disposable first-map fixture as mobile-activity.mjs. Only change
  // the map name in the profile's VFS overlay. Leave the actors, countdown,
  // opponent, collision checks and scoring entirely in the game.
  await page.evaluate(async ([map,locale]) => {
    const {createVFS} = await import('./src/host/vfs.js');
    const vfs = await createVFS(locale), path = 'gamedata/gamedsc.bin';
    try {
      const bytes = vfs.read(path), encode = s => new TextEncoder().encode(s);
      const old = encode(['fr','de','en'].includes(locale)?'\x0aEnv_intro\0':'\x0aEnv_Intro\0'), next = encode(String.fromCharCode(map.length+1)+map+'\0');
      const i = bytes.findIndex((v,i) => v === old[0] && old.every((b,k) => bytes[i+k] === b));
      if (i < 0) throw Error('Missing first map');
      const data = new Uint8Array(bytes.length + next.length - old.length);
      data.set(bytes.subarray(0,i));
      data.set(next,i);
      data.set(bytes.subarray(i+old.length),i+next.length);
      if (!vfs.write(path,data)) throw Error('Failed to install first-map checkpoint');
    } finally { await vfs.close(); }
  },[map,locale]);
}

// Use a fresh browser context for each run. After choosing English, stay on
// the selected input path through profile creation, play and return.
export async function enterActivity(page, map, touch, checkpoint) {
  if (!touch) await page.addInitScript(() => {
    const pad = {index:0,connected:true,mapping:'standard',axes:[0,0,0,0],
      buttons:Array.from({length:17},()=>({pressed:false,value:0}))};
    window.pad = pad;
    Object.defineProperty(navigator,'getGamepads',{value:()=>[pad]});
  });
  const button = async (index,duration=150) => {
    await page.evaluate(i => { pad.buttons[i]={pressed:true,value:1}; },index);
    await page.waitForTimeout(duration);
    await page.evaluate(i => { pad.buttons[i]={pressed:false,value:0}; },index);
    await page.waitForTimeout(170);
  };
  const action = (id,index) => touch ? page.locator('#'+id).tap() : button(index);
  const cdp = touch && await page.context().newCDPSession(page);
  let holding = false;
  async function move(x,y,run=false) {
    if (!touch) return page.evaluate(([x,y,run]) => {
      pad.axes=[x,y,0,0];
      pad.buttons[4]={pressed:run,value:+run};
    }, [x,y,run]);
    if (!x && !y) {
      if (holding) await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      holding = false;
      return;
    }
    // A worker update can precede the matching on-screen button by a frame.
    await page.locator('#stick').waitFor({state:'visible', timeout:2500});
    const stick = await page.locator('#stick').boundingBox();
    assert.ok(stick,'Touch stick unavailable');
    const points = [{x:stick.x+stick.width*(.5+.43*x),y:stick.y+stick.height*(.5+.43*y),id:1}];
    if (run) {
      const shift = await page.locator('#shift').boundingBox();
      if (shift) points.push({x:shift.x+shift.width/2,y:shift.y+shift.height/2,id:2});
    }
    await cdp.send('Input.dispatchTouchEvent',{type:holding?'touchMove':'touchStart',touchPoints:points});
    holding = true;
  }
  await page.goto(url.href);
  await startAtMap(page,map);
  await page.locator('input[value="en"]').check({force:true});
  await action('play',0);
  await page.locator('#skip').waitFor();
  await action('skip',2);
  await page.waitForFunction(()=>alexDiagnostics.traces.some(f=>
    f.scene==='bkgd' && f.state===9 && f.native?.[4846080]>30),null,{timeout:90000});
  await action('use',3);
  await page.waitForFunction(()=>alexDiagnostics.traces.at(-1)?.editing);
  const worker = page.workers()[0];
  if(checkpoint)await worker.evaluate(checkpoint);
  if (touch) {
    await page.locator('#keyboard').tap();
    await page.locator('#typing').fill('alex');
    await page.waitForTimeout(400);
    await page.locator('#use').tap();
  } else {
    await button(0);
    await page.locator('#pad-keyboard .pad-keys').waitFor();
    await button(0);
    await button(5);
  }
  const inScene = name => page.waitForFunction(name => {
    const f = alexDiagnostics.traces.at(-1);
    return f?.scene===name && f.state===9;
  },name,{timeout:60000});

  await inScene(map.toLowerCase());
  return {worker,button,action,move,inScene};
}
