import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

// Exercise the real WebGL presentation path using only solid colors and
// synthetic transformed triangles. No game installation or server is needed.
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage();
  const origin = 'http://alex-renderer.test';
  await page.route(origin + '/**', async route => {
    const name = new URL(route.request().url()).pathname;
    if (name === '/') return route.fulfill({contentType:'text/html', body:'<!doctype html>'});
    if (!/^\/[a-z0-9-]+\.js$/.test(name)) return route.abort();
    const body = await readFile(new URL('../../source/render' + name, import.meta.url));
    await route.fulfill({contentType:'application/javascript', body});
  });
  await page.goto(origin + '/');
  const results = await page.evaluate(async () => {
    const {D3DRenderer} = await import('/d3d.js');
    const renderer = new D3DRenderer(new OffscreenCanvas(400,300), {width:400,height:300});
    const gl = renderer.gl;
    const full = [0,0,640,480];
    const blue = 0xff0044cc, brown = 0xff996633, orange = 0xffdd7722;
    const surface = (width,height) => ({
      ptr:0, width, height, pitch:width*2, version:0, format:[64,16,0xf800,0x7e0,0x1f,0],
    });
    // An off-center red square must stay on the original page grid even
    // when the area outside that page receives a full-screen background.
    const artwork = new Uint16Array(640*480).fill(0xff00);
    for (let y=340; y<380; y++) artwork.fill(0xf800,640*y+460,640*y+500);
    const yellowPage = new Uint8Array(artwork.buffer);
    const results = [];
    // Sample the physical front buffer. The game's readback intentionally
    // returns only the centered, guest-sized area used for save thumbnails.
    function sample(checkPage = false) {
      renderer.present();
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      const pixel = new Uint8Array(4);
      const at = (x,y) => {
        gl.readPixels(x,renderer.height-1-y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        return (pixel[0]<<16) | (pixel[1]<<8) | pixel[2];
      };
      const {width:w, height:h} = renderer;
      const colors = [at(5,5), at(w-6,5), at(5,h-6), at(w-6,h-6), at(w>>1,h>>1),
        at(w>>1,Math.floor(h*0.30)), at(w>>1,Math.floor(h*0.37))];
      if (checkPage) {
        const fit = Math.min(w/640,h/480);
        colors.push(at(Math.floor(w/2+160*fit), Math.floor(h/2+120*fit)));
      }
      return colors;
    }
    function reset(world) {
      // Fill the old frame before switching to a flat page or transition.
      // An untouched margin then reads blue even when the new draw is black.
      const {width:w,height:h} = renderer;
      renderer.world = true;
      renderer.worldScale = Math.max(4*h/(3*w),3*w/(4*h));
      renderer.motor = 9;
      renderer.layoutDirty = renderer.stateDirty = true;
      renderer.clear(3,blue,0,full);
      if (!world) {
        renderer.world = false;
        renderer.worldScale = 1;
        renderer.motor = 41;
        renderer.layoutDirty = renderer.stateDirty = true;
      }
    }
    function effect(size, topology, bottom, world = true, blend = true) {
      reset(world);
      renderer.setTexture(surface(size,size));
      renderer.setState(7,0); // Depth testing and writes off, source alpha blending on.
      renderer.setState(14,0);
      renderer.setState(27,Number(blend));
      renderer.setState(19,5);
      renderer.setState(20,6);
      renderer.setState(22,1);
      const offset = size*size*2;
      const bytes = new Uint8Array(offset+6*32);
      bytes.fill(255,0,offset);
      const floats = new Float32Array(bytes.buffer,offset);
      const words = new Uint32Array(bytes.buffer,offset);
      const corners = [[0,0],[640,0],[0,bottom],[640,bottom]];
      const indices = topology==='strip' ? [0,1,2,3] : [0,3,1,0,2,3];
      indices.forEach((corner,i) => {
        const [x,y] = corners[corner];
        // The native HUD transform scales the authored endpoints about the center.
        const scale = renderer.worldScale;
        floats.set([320+(x-320)/scale,240+(y-240)/scale,0.25,1],i*8);
        words[i*8+4] = orange;
        floats.set([x/640,y/480],i*8+6);
      });
      const count = topology==='split' ? 3 : indices.length;
      for (let i=0; i<indices.length; i+=count)
        renderer.draw(bytes,topology==='strip' ? 5 : 4,0x1c4,offset+i*32,count);
      return sample();
    }
    for (const [width,height] of [[400,300],[560,280],[280,560],[679,243]]) {
      renderer.host.width = width;
      renderer.host.height = height;
      renderer.resize(width,height,0);
      const checks = {};
      reset(false);
      renderer.clear(3,brown,0,full);
      checks.clear = sample();
      reset(false);
      renderer.paint(surface(640,480),yellowPage,full,full);
      checks.page = sample(true);
      reset(false);
      renderer.clear(1,brown,0,[80,60,560,420]);
      checks.partial = sample();
      for (const size of [4,8]) {
        for (const topology of ['split','batch','strip']) {
          checks['fade-'+size+'-'+topology] = effect(size,topology,480);
          checks['wipe-'+size+'-'+topology] = effect(size,topology,160);
        }
      }
      checks['wipe-opaque'] = effect(4,'batch',160,true,false);
      checks['fade-flat'] = effect(8,'split',480,false);
      checks['wipe-flat'] = effect(8,'strip',160,false);
      const samples = renderer.supportedSamples.at(-1);
      if (samples) {
        renderer.resize(width,height,samples);
        checks['fade-msaa'] = effect(8,'split',480);
        checks['wipe-msaa'] = effect(4,'batch',160);
      }
      results.push({width,height,checks,error:gl.getError()});
    }
    return results;
  });
  const errors = [];
  for (const {width,height,checks,error} of results) {
    const label = width+'×'+height;
    assert.equal(error,0,label+' WebGL error');
    for (const [name,colors] of Object.entries(checks)) {
      // Samples are top corners, bottom corners, center, then either side of
      // the one-third boundary. A partial UI clear must stay within its box.
      const valid = colors.every((color,i) => {
        if (name==='partial' && i>4) return true;
        if (name==='partial') return color===(i<4 ? 0x0044cc : 0x996633);
        if (name==='clear') return color===0x996633;
        if (name==='page') {
          if (i===7) return color===0xff0000;
          const red=color>>16, green=color>>8&255, blue=color&255;
          return i===4 ? red===255 && green>=224 && blue===0 : red>blue+15 && green>blue+15;
        }
        const covered = name.startsWith('fade') || i<2 || i===5;
        return color===(covered ? 0xdd7722 : 0x0044cc);
      });
      if (!valid) errors.push(label+' '+name+' '+colors.map(c=>c.toString(16).padStart(6,'0')).join(' '));
    }
  }
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({browser:browser.version(),sizes:results.map(({width,height})=>[width,height]),
    cases:results.reduce((n,r)=>n+Object.keys(r.checks).length,0),errors}));
} finally {
  await browser.close();
}
