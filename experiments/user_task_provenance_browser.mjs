#!/usr/bin/env node
import { chromium } from "playwright";
import { createServer } from "vite";
import fs from "node:fs/promises";
import path from "node:path";
const root=process.cwd(),timeout=Number(process.env.USER_TASK_PROVENANCE_BROWSER_TIMEOUT_MS||60000);
const reportPath=path.join(root,"artifacts/user-task-provenance/user-task-provenance-browser.json");
const vite=await createServer({configFile:path.join(root,"vite.config.ts"),logLevel:"error",server:{host:"127.0.0.1",port:0,strictPort:false}});
let browser,report;const pageErrors=[],consoleErrors=[];
try{
 await vite.listen();const address=vite.httpServer.address();if(!address||typeof address==="string")throw Error("Vite did not expose a TCP address");
 browser=await chromium.launch({headless:true,args:["--no-sandbox","--disable-dev-shm-usage"]});
 const page=await browser.newPage();page.on("pageerror",e=>pageErrors.push(e?.stack||e?.message||String(e)));page.on("console",m=>{if(m.type()==="error")consoleErrors.push(m.text())});
 const response=await page.goto("http://127.0.0.1:"+address.port+"/experiments/user_task_provenance_browser.html",{waitUntil:"load",timeout});
 if(!response?.ok())throw Error("HTTP "+(response?.status()??"no response"));
 await page.waitForFunction(()=>Boolean(document.body?.dataset?.report),{timeout});
 report=await page.evaluate(()=>JSON.parse(atob(document.body.dataset.report)));
}catch(e){report={status:"FAIL",failures:[{name:"browser runner",message:e?.stack||e?.message||String(e)}]}}
finally{if(browser)await browser.close().catch(()=>{});await vite.close().catch(()=>{})}
report={...report,pageErrors,consoleErrors,status:report?.status==="PASS"&&!pageErrors.length&&!consoleErrors.length?"PASS":"FAIL",generatedAt:report?.generatedAt||new Date().toISOString(),reportPath};
await fs.mkdir(path.dirname(reportPath),{recursive:true});await fs.writeFile(reportPath,JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report,null,2));if(report.status!=="PASS")process.exitCode=1;
