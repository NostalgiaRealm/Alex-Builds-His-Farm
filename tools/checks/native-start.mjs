import fs from 'node:fs';
import {GameVFS} from '../../source/host/vfs.js';
import {makeGame} from '../../source/host/runtime.js';
const lang=process.argv[2]||'en', dir='build/assets/', root='public/game/';
const loadJSON=p=>JSON.parse(fs.readFileSync(p));
const vfs=new GameVFS(loadJSON(dir+'editions/'+lang+'.json'),{
  baseURL:'file://'+process.cwd()+'/'+dir,
  rangeReader:(url,off,n)=>{const fd=fs.openSync(new URL(url),'r');try{const b=Buffer.alloc(n);const got=fs.readSync(fd,b,0,n,off);return b.subarray(0,got);}finally{fs.closeSync(fd);}}
});
let game,frame=0,last='';
const output=s=>console.log(s);
const error=e=>{console.error(e.stack||e);console.error('Stack at',game?.m.esp.toString(16),game?.recent);process.exit(1);};
game=await makeGame({meta:loadJSON(root+'alex.meta.json'),wasm:fs.readFileSync(root+'alex.wasm'),
  map:fs.readFileSync(root+'alex.codemap.bin'),vfs,locale:lang,debug:true,traceCalls:true,
  events:{log:output,error,fileOpen:f=>{if(process.env.ALEX_FILES)output(f);},frame:f=>{
    if(++frame%60===0||last!==f.scene){last=f.scene;output({frame,...f});}
  }}});
process.on('unhandledRejection',error);process.on('uncaughtException',error);
game.start();
setTimeout(()=>{console.log('Final',frame,game.h.lastFrame,game.h.trace,game.recent.slice(-10));process.exit(frame>0?0:1);},Number(process.env.ALEX_SECONDS||25)*1000);
