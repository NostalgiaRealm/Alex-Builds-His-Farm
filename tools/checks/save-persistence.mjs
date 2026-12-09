import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';

const url = process.env.ALEX_URL || 'http://127.0.0.1:4197/playmobil_alex/';
const browser = await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome'});
try {
  const page = await browser.newPage();
  await page.goto(url);
  const result = await page.evaluate(async () => {
    const {createVFS} = await import('./src/host/vfs.js');
    const storage = await createVFS('en');
    const directory = 'GameData/SaveGame/test#1';
    const slot = directory+'/general000.sav';
    const preview = directory+'/general000.bmp';
    if (!storage.stat('GameData/SaveGame') && !storage.mkdir('GameData/SaveGame')) throw Error('Save folder creation failed');
    if (!storage.mkdir(directory)) throw Error('Save slot creation failed');
    storage.write(slot,Uint8Array.of(1,2,3));
    storage.write(preview,Uint8Array.of(4,5));
    await storage.flush();
    const snapshot = async locale => {
      const current = await createVFS(locale);
      const bytes = name => Array.from(current.read(name) || []);
      const data = {slot:bytes(slot),preview:bytes(preview)};
      await current.close();
      return data;
    };
    // Exercise a failed save transaction using an isolated browser database.
    // The guest opens the slot for truncation, then supplies its final bytes.
    const put = IDBObjectStore.prototype.put;
    let flushError, closeError;
    try {
      IDBObjectStore.prototype.put = function(value,key) {
        const request = put.call(this,value,key);
        if (key.endsWith('general000.sav') && value.data?.[0]===6) {
          const tx=this.transaction;
          request.onsuccess=()=>tx.abort();
        }
        return request;
      };
      storage.write(slot,new Uint8Array());
      storage.write(slot,Uint8Array.of(6,7,8));
      storage.write(preview,Uint8Array.of(9,10));
      try { await storage.flush(); } catch(error) { flushError=error.name; }
      try { await storage.close(); } catch(error) { closeError=error.name; }
    } finally { IDBObjectStore.prototype.put = put; }
    const previous = await snapshot('en');
    let retryError;
    try { await storage.close(); } catch(error) { retryError=error.name; }
    return {flushError,closeError,retryError:retryError??null,previous,
      retried:await snapshot('en'),otherLanguage:await snapshot('fr')};
  });
  const expectedPrevious={slot:[1,2,3],preview:[4,5]};
  const expectedSaved={slot:[6,7,8],preview:[9,10]};
  console.log(JSON.stringify(result));
  if (process.env.ALEX_CHECK_OUT) {
    await fs.mkdir(process.env.ALEX_CHECK_OUT,{recursive:true});
    await fs.writeFile(process.env.ALEX_CHECK_OUT+'/save-persistence.json',JSON.stringify(result,null,2)+'\n');
  }
  assert.ok(result.flushError && result.closeError,'Storage failures must reach the caller');
  assert.deepEqual(result.previous,expectedPrevious,'An interrupted save changed a previous slot or preview');
  assert.equal(result.retryError,null,'A failed close must allow retry after storage recovers');
  assert.deepEqual(result.retried,expectedSaved);
  assert.deepEqual(result.otherLanguage,{slot:[],preview:[]});
} finally { await browser.close(); }
