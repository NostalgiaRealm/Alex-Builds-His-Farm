// Synthetic Direct3D triangle lists. Exercise the real WebGL2 backend with
// immediate submission and with the normal queue, without any retail assets.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const browser=await chromium.launch({
  executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--enable-unsafe-swiftshader'],
});
try {
  const page=await browser.newPage();
  const origin='http://alex-renderer.test';
  await page.route(origin+'/**',async route=>{
    const name=new URL(route.request().url()).pathname;
    if(name==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
    if(!/^\/[a-z0-9-]+\.js$/.test(name))return route.abort();
    const body=await readFile(new URL('../../source/render'+name,import.meta.url));
    await route.fulfill({contentType:'application/javascript',body});
  });
  await page.goto(origin+'/');
  const results=await page.evaluate(async()=>{
    const {D3DRenderer}=await import('/d3d.js');
    const width=64,height=48;
    function same(a,b,label){
      const offset=a.findIndex((value,i)=>value!==b[i]);
      if(offset!==-1)throw Error(label+' byte '+offset+': '+a[offset]+' vs '+b[offset]);
    }
    function run(immediate,generic){
      const g=new D3DRenderer(new OffscreenCanvas(width,height),{width,height});
      // Force the existing oversized-list fallback for every immediate draw.
      if(immediate)g.triangles=new Uint8Array(0);
      g.setMode(width,height);
      const gl=g.gl,draw=gl.drawArrays.bind(gl),images={};
      let calls=0;
      gl.drawArrays=(...args)=>{calls++;draw(...args);};
      const memory=new Uint8Array(128*1024),ptr=32;
      const floats=new Float32Array(memory.buffer,ptr),words=new Uint32Array(memory.buffer,ptr);
      const texture={width:2,height:2,pitch:8,ptr:0,version:0,
        format:[65,32,0xff0000,0xff00,0xff,0xff000000]};
      const texels=new Uint32Array(memory.buffer,0,4);
      texels.set([0xc080c0f0,0x60ffe070,0xff60a0d0,0x00112233]);
      function rectangle(x,y,w,h,tint,strip=false,repeats=1){
        const order=strip?[0,1,2,3]:[0,1,2,2,1,3];
        let count=0;
        for(let i=0;i<repeats;i++)for(const corner of order){
          const u=corner&1,v=corner>>1,k=count++*8;
          floats.set([x+u*w-.5,y+v*h-.5,.75,1+u*.125,0,0,u,v],k);
          words[k+4]=tint;
          words[k+5]=0x90120603;
        }
        g.draw(memory,strip?5:4,0x1c4,ptr,count);
        // The native caller is allowed to immediately overwrite the vertices.
        memory.fill(0,ptr,ptr+count*32);
      }
      function snapshot(label){
        images[label]=g.readPixels(width,height).slice();
        if(gl.getError()!==gl.NO_ERROR)throw Error('GL error at '+label);
        return images[label];
      }
      function front(){
        g.present();
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);
        const pixels=new Uint8Array(width*height*4);
        gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        return pixels;
      }
      g.setState(7,0);
      g.setState(14,0);
      // Swapping the two factors gives the exact same product through the
      // generic combiner while exercising both optimized alpha commands.
      g.setStage(0,2,generic?0:2);
      g.setStage(0,3,generic?2:0);
      g.setStage(0,5,0);
      g.clear(3,0xff000000);
      for(let i=0;i<4;i++)rectangle(16*i,0,16,48,[0xffff0000,0xff00ff00,0xff0000ff,0xffffffff][i]);
      const stripes=snapshot('readback');
      const stripeCalls=calls;
      for(let i=0;i<4;i++){
        const start=(8+16*i)*4;
        same(stripes.subarray(start,start+4),[[255,0,0,255],[0,255,0,255],[0,0,255,255],[255,255,255,255]][i],'stripe '+i);
      }
      // A scissored clear must affect the prior geometry, not the next draw.
      rectangle(8,4,48,40,0xff987654);
      g.clear(1,0xff332211,0,[12,6,52,42]);
      const partial=snapshot('clear');
      const center=(24*width+32)*4;
      same(partial.subarray(center,center+4),[51,34,17,255],'partial clear');
      rectangle(0,0,24,24,0xff995533);
      g.setTexture(texture);
      g.setState(27,1);g.setState(19,5);g.setState(20,6);
      rectangle(8,0,28,40,0xa0ff70cc);
      rectangle(12,4,40,22,0x7842adec);
      g.setStage(0,4,4);g.setStage(0,5,2);
      rectangle(4,2,42,38,0xc0ad5be1);
      g.setState(28,1);g.setState(34,0xff603030);g.setState(29,1);
      g.setState(15,1);g.setState(25,5);g.setState(24,60);
      rectangle(24,6,32,40,0xf0f060ab);
      texels.fill(0x9f408033);texture.version++;
      rectangle(34,12,24,30,0xedffeebc);
      g.discardSurface(texture);
      snapshot('combiner');
      g.setState(15,0);g.setState(27,0);g.setState(28,0);g.setState(29,0);
      g.setTexture(null);
      rectangle(5,5,48,36,0xff332244);
      rectangle(8,8,42,32,0xff88aacc,true);
      rectangle(9,9,38,18,0xff102030);
      g.paint(texture,memory,[20,10,35,20],[0,0,2,2]);
      snapshot('strip and page');
      // Cross the stream capacity several times, then submit a single list
      // larger than the normal queue while smaller work is pending.
      for(let i=0;i<720;i++)rectangle(i%width,i%height,2,2,0xff647382+i);
      rectangle(0,0,8,8,0xffa0b0c0,false,400);
      rectangle(0,0,4,4,0xffdeadbe);
      images.front=front();
      const top=(height-1)*width*4;
      same(images.front.subarray(top,top+4),[222,173,190,255],'last triangle list');
      same(images.front,front(),'retained presentation');
      snapshot('overflow');
      return {images,calls,stripeCalls,draws:g.draws,vertices:g.vertices};
    }
    const immediate=run(true,false),batch=run(false,false),generic=run(false,true);
    for(const key of Object.keys(immediate.images)){
      same(immediate.images[key],batch.images[key],'batch '+key);
      same(batch.images[key],generic.images[key],'modulation '+key);
    }
    const stats=({calls,stripeCalls,draws,vertices})=>({calls,stripeCalls,draws,vertices});
    return {imagesCompared:Object.keys(batch.images),immediate:stats(immediate),batch:stats(batch)};
  });
  assert.equal(results.immediate.stripeCalls,4);
  assert.equal(results.batch.stripeCalls,1);
  assert.equal(results.batch.draws,results.immediate.draws);
  assert.equal(results.batch.vertices,results.immediate.vertices);
  assert.ok(results.batch.calls<results.immediate.calls);
  console.log(JSON.stringify({browser:browser.version(),...results}));
} finally {
  await browser.close();
}
