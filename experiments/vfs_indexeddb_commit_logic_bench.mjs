#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

const [vfs,idb]=await Promise.all([
 readFile(path.join(process.cwd(),"src/vfs.js"),"utf8"),
 readFile(path.join(process.cwd(),"src/vfs_idb.js"),"utf8")
]);
const checks=[],failures=[];
function check(name,fn){try{fn();checks.push(name);}catch(error){failures.push({name,message:error?.stack||error?.message||String(error)});}}
check("strict IDB batch commit refuses the memory-only fallback",()=>{
 assert.match(idb,/async commitManyToIndexedDB\(entries\)/);
 const start=idb.indexOf("async commitManyToIndexedDB(entries)");
 const end=idb.indexOf("async readCommittedFromIndexedDB",start);
 const body=idb.slice(start,end);
 assert.match(body,/if \(!this\.db\)/);
 assert.match(body,/VFS_INDEXEDDB_UNAVAILABLE/);
 assert.doesNotMatch(body,/memStore\.set/);
});
check("strict read-back never consults memStore",()=>{
 const start=idb.indexOf("async readCommittedFromIndexedDB(path)");
 const end=idb.indexOf("async read(path)",start);
 const body=idb.slice(start,end);
 assert.match(body,/if \(!this\.db\)/);
 assert.match(body,/transaction\.oncomplete/);
 assert.doesNotMatch(body,/memStore/);
});
check("VFS commit is serialized through the shared save queue",()=>{
 const start=vfs.indexOf("async commitPathsToIndexedDB(paths)");
 const end=vfs.indexOf("scheduleSave()",start);
 const body=vfs.slice(start,end);
 assert.match(body,/this\._savePromise\.catch/);
 assert.match(body,/this\._savePromise = queued\.catch/);
});
check("per-path locks are acquired in deterministic order",()=>{
 const start=vfs.indexOf("async commitPathsToIndexedDB(paths)");
 const end=vfs.indexOf("scheduleSave()",start);
 const body=vfs.slice(start,end);
 assert.match(body,/\[\.\.\.uniquePaths\]\.sort\(\)/);
 assert.match(body,/this\._acquireLock\(path\)/);
 assert.match(body,/releases\.reverse\(\)/);
});
check("IndexedDB read-back checks payload before clearing dirty state",()=>{
 const start=vfs.indexOf("async commitPathsToIndexedDB(paths)");
 const end=vfs.indexOf("scheduleSave()",start);
 const body=vfs.slice(start,end);
 const read=body.indexOf("readCommittedFromIndexedDB");
 const dirty=body.indexOf("this._dirtySet.delete(path)");
 assert.ok(read>=0&&dirty>read);
 assert.match(body,/persisted\.content/);
 assert.match(body,/sameVfsContent/);
});
check("failed strict commits restore dirty state",()=>{
 const start=vfs.indexOf("async commitPathsToIndexedDB(paths)");
 const end=vfs.indexOf("scheduleSave()",start);
 const body=vfs.slice(start,end);
 assert.match(body,/catch \(error\)/);
 assert.match(body,/if \(this\.files\.has\(path\)\) this\._dirtySet\.add\(path\)/);
});
check("binary VFS content is compared by bytes",()=>{
 assert.match(vfs,/function sameVfsContent\(left, right\)/);
 assert.match(vfs,/value instanceof ArrayBuffer/);
 assert.match(vfs,/ArrayBuffer\.isView\(value\)/);
});
check("legacy VFS.save and VFS_IDB.writeMany remain available unchanged",()=>{
 assert.match(vfs,/async save\(\)/);
 assert.match(vfs,/this\.scheduleSave\(\)/);
 assert.match(idb,/async writeMany\(entries\)/);
});
const report={status:failures.length===0?"PASS":"FAIL",testType:"static VFS IndexedDB commit contract checks",checksPassed:checks.length,checks,failures};
console.log(JSON.stringify(report,null,2));
if(report.status!=="PASS")process.exitCode=1;
