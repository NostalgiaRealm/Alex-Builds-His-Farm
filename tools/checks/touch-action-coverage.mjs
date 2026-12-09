import assert from 'node:assert/strict';
import {TouchAction as A} from '../../source/host/touch-actions.js';
import {touchActionsForFrame} from '../../source/host/menu-touch-actions.js';

// Exercise the overlay's input observer independently of a save file. These
// are the four condition handlers used by the activity and movement scripts.
const held = 0x5cec2c, pressed = 0x5cec64, released = 0x5cec9c, justReleased = 0x5cecd4;
const memory = new ArrayBuffer(0x850000), u8 = new Uint8Array(memory), u32 = new Uint32Array(memory);
const hooks = new Map(), names = new Map();
const word = p => u32[p >>> 2];
const write = (p,v) => { u32[p >>> 2] = v; };
const machine = {
  u8, u32, view:new DataView(memory),
  cstr:p=>names.get(p),
  makeThunk(_label, _argc, fn) { const id=hooks.size+1; hooks.set(id,fn); return id; },
  withNativeContext:fn=>fn(),
  call:(original,args)=>[original,...args],
};
const ai=0x1000, fixed=0x10000, level=0x30000, node=level+0x100, actor=0x2000, stack=0x3000;
write(0x7f8560+17*4,ai);
write(ai,fixed);
write(ai+16,level);
write(ai+24,level+0x50000);
write(0x71c328,actor);
for (const slot of [held,pressed,released,justReleased]) write(slot,slot+0x100);
const frame={state:9,scene:'env_etable'};
const read=()=>touchActionsForFrame(machine,frame);
const tick=n=>write(0x846a54,word(0x846a54)+n);
const records=new Map();
function query(name,slot=pressed,{enabled=true, address=node, owner=actor+4}={}){
  if (!records.has(name)) records.set(name,0x4000+records.size*28);
  const action=records.get(name);
  write(action+8,action+12);
  names.set(action+12,name);
  u8[action+24]=Number(enabled);
  write(address,action);
  u8[address+7]=14;
  write(stack+4,owner);
  write(stack+8,address);
  write(stack+12,0x9000);
  const hook=hooks.get(word(slot));
  assert.ok(hook, 'Missing observer for condition at '+slot.toString(16));
  assert.deepEqual(hook(stack),[slot+0x100,owner,address,0x9000], 'Forward original condition');
}
u8[0x71c340]=9;
assert.equal(read(),0);
const ordinary={
  Button_Escape:A.escape, Button_Prendre:A.use, Button_Take:A.take, Button_Paf:A.select,
  Button_Left:A.stick, Button_Right:A.stick, Button_Up:A.stick, Button_Down:A.stick,
  Button_Walk:A.stick, Button_Run:A.stick|A.shift, Button_SpeedUp:A.shift,
  KeyboardMoveOrder:A.stick, TestInventoryMode:A.book,
  CST_SelectionButton:A.select, CST_ValidationButton:A.use,
};
for (const [name,mask] of Object.entries(ordinary)) {
  assert.ok(mask, 'No touch action for '+name);
  query(name);
  assert.equal(read(),mask,name);
  tick(2);
  assert.equal(read(),0,name+' should expire');
  query(name,pressed,{enabled:false});
  assert.equal(read(),0,name+' is disabled');
}
assert.notEqual(A.take,A.use);
query('CST_SelectionButton');
query('CST_ValidationButton',pressed,{enabled:false});
query('Button_Left');
assert.equal(read(),A.select|A.stick,'Only active construction controls');
frame.scene='course';
assert.equal(read(),0,'Discard controls when changing activities');
query('Button_Right',justReleased);
tick(1);
assert.equal(read(),A.stick,'Keep steering during the race release check');
tick(2);
query('Button_Down',released);
assert.equal(read(),A.stick,'Keep steering during the brake check');
tick(2);
query('Button_Right',released,{address:fixed+0x100});
assert.equal(read(),0,'Camera release tests must not show controls');
query('Button_Left',held,{address:fixed+0x100,owner:actor});
assert.equal(read(),A.stick,'Player movement');
tick(2);
frame.scene='env_etable';
write(fixed+0x99d4+8,fixed+0x1780);
read();
query('Button_Left',held,{address:fixed+0x100,owner:actor});
tick(6);
query('Button_Walk');
assert.equal(read(),A.stick|A.shift,'Run survives a turn while the level still accepts movement');
tick(6);
query('Button_Walk');
assert.equal(read(),A.stick,'No lingering Run after player movement stops');
tick(2);
query('Lab_WinLevel1');
assert.equal(read(),0,'Do not show debug commands');
frame.scene='envir_maison_lac';
const tutorial=level+0x17da0;
u8[tutorial+0x21]=1;
for(const [resume,expected] of [[0x13f28,A.select],[0x143b8,A.use],[0x1561c,A.select],
  [0x15a74,A.select],[0x15f1c,A.use],[0x17b38,A.stick]]){
  write(tutorial+4,level+resume);
  assert.equal(read(),expected,'Guided input at '+resume.toString(16));
}
frame.state=0x29;
u8[0x5e17f0]=1;
assert.equal(read(),A.stick|A.use,'Book confirmation');
frame.state=0x14;
frame.editing=true;
assert.equal(read(),A.use|A.escape|A.keyboard,'Notebook name');
write(0x5e1cd8,1);
assert.equal(read(),A.stick|A.use|A.escape|A.keyboard,'Existing notebook slots');
frame.state=0x11;
assert.equal(read(),A.stick|A.use|A.escape,'Level menu');
frame.state=0x10;
assert.equal(read(),A.stick|A.use|A.escape,'Pause menu');
console.log('Touch observer fixtures passed for',Object.keys(ordinary).length,
  'input names, four button conditions, six tutorial prompts and menu contexts.');
