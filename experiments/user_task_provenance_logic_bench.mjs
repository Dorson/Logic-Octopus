#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { UserTaskLedger } from "../src/cognition/UserTaskLedger.js";

const checks=[], failures=[];
async function test(name, fn) {
  try { await fn(); checks.push(name); }
  catch (error) { failures.push({name,message:error?.stack||error?.message||String(error)}); }
}
function fixture(options={}) {
  const authority=Object.freeze(Object.create(null));
  const manager={goals:[]};
  const ledger=new UserTaskLedger(authority,options);
  if(!ledger.registerGoalManager(authority,manager)) throw new Error("GoalManager registration failed");
  return {
    authority,manager,ledger,
    issue(goals){manager.goals=goals;return ledger.issueTicket(authority,manager.goals);},
    attach(ticket,goal,goals=manager.goals){manager.goals=goals;return ledger.attachGoal(ticket,goal,manager);},
    finish(ticket,goals=manager.goals){manager.goals=goals;return ledger.finishTurn(ticket,manager.goals);},
    inherit(parent,child,goals){manager.goals=goals;return ledger.inheritGoalBindings(parent,child,manager.goals,manager);},
    sweep(goals){manager.goals=goals;return ledger.sweep(manager.goals);},
    provenance(goal,goals=manager.goals){manager.goals=goals;return ledger.getTaskProvenanceForGoal(goal,manager.goals);}
  };
}
const goal=id=>({id});

await test("ticket issuance requires ingress capability and registered GoalManager snapshot",()=>{
 const f=fixture(),g=goal("a"),goals=[g];
 assert.equal(f.ledger.registerGoalManager({}, {goals:[]}),false);
 assert.equal(f.ledger.issueTicket({},goals),null);
 assert.equal(f.ledger.issueTicket(f.authority,goals),null);
 const ticket=f.issue(goals);assert.ok(ticket);
 assert.equal(Object.isFrozen(ticket),true);
 assert.equal(Object.getPrototypeOf(ticket),null);
 assert.deepEqual(Object.keys(ticket),[]);
 assert.equal(f.ledger.attachGoal({},g,f.manager),false);
 assert.equal(f.ledger.attachGoal(Object.freeze({taskId:"forged"}),g,f.manager),false);
});
await test("binding requires an exact goal object in the authoritative manager",()=>{
 const f=fixture(),g=goal("a"),goals=[g],ticket=f.issue(goals);
 assert.equal(f.ledger.getTaskProvenanceForGoal(g,[...goals]).taskId,null);
 assert.equal(f.ledger.attachGoal(ticket,"a",f.manager),false);
 assert.equal(f.attach(ticket,g,goals),true);
 f.finish(ticket,goals);
 const p=f.provenance(g,goals);
 assert.match(p.taskId,/^user-task:/);assert.deepEqual(p.taskIds,[p.taskId]);
 assert.ok(Object.isFrozen(p)&&Object.isFrozen(p.taskIds));
});
await test("unadopted turn closes and cannot attach later",()=>{
 const f=fixture(),ticket=f.issue([]);
 assert.equal(f.finish(ticket,[]),true);
 assert.equal(f.ledger.activeTaskCount,0);
 const late=goal("late");assert.equal(f.attach(ticket,late,[late]),false);
});
await test("finished ticket cannot bind a second goal",()=>{
 const f=fixture(),a=goal("a"),b=goal("b"),goals=[a,b],ticket=f.issue(goals);
 assert.equal(f.attach(ticket,a,goals),true);f.finish(ticket,goals);
 assert.equal(f.attach(ticket,b,goals),false);
 assert.equal(f.provenance(a,goals).taskIds.length,1);
 assert.equal(f.provenance(b,goals).taskId,null);
});
await test("shared duplicate goal retains multiple owners as ambiguous",()=>{
 const f=fixture(),g=goal("shared"),goals=[g],a=f.issue(goals),b=f.issue(goals);
 assert.equal(f.attach(a,g,goals),true);assert.equal(f.attach(b,g,goals),true);
 f.finish(a,goals);f.finish(b,goals);
 const p=f.provenance(g,goals);assert.equal(p.taskId,null);assert.equal(p.taskIds.length,2);
});
await test("child inherits through exact live parent-child relation",()=>{
 const f=fixture(),p=goal("parent"),c=Object.assign(goal("child"),{parentId:"parent"}),goals=[p,c],ticket=f.issue(goals);
 f.attach(ticket,p,goals);f.finish(ticket,goals);
 assert.equal(f.inherit(p,c,goals),true);assert.ok(f.provenance(c,goals).taskId);
});
await test("an unrelated live goal cannot inherit a task owner's identity",()=>{
 const f=fixture(),p=goal("parent"),stranger=Object.assign(goal("stranger"),{parentId:"different-parent"}),goals=[p,stranger],ticket=f.issue(goals);
 f.attach(ticket,p,goals);f.finish(ticket,goals);
 assert.equal(f.inherit(p,stranger,goals),false);
 assert.equal(f.provenance(stranger,goals).taskId,null);
 assert.notEqual(f.provenance(p,goals).taskId,null);
});
await test("task survives parent removal while inherited child remains",()=>{
 const f=fixture(),p=goal("parent"),c=Object.assign(goal("child"),{parentId:"parent"}),goals=[p,c],ticket=f.issue(goals);
 f.attach(ticket,p,goals);f.finish(ticket,goals);f.inherit(p,c,goals);
 const taskId=f.provenance(c,goals).taskId;f.sweep([c]);
 assert.equal(f.provenance(c,[c]).taskId,taskId);assert.equal(f.ledger.activeTaskCount,1);
});
await test("task closes after last child is removed",()=>{
 const f=fixture(),p=goal("parent"),c=goal("child"),goals=[p,c],ticket=f.issue(goals);
 f.attach(ticket,p,goals);f.finish(ticket,goals);f.inherit(p,c,goals);f.sweep([]);
 assert.equal(f.ledger.activeTaskCount,0);assert.deepEqual(f.provenance(c,[]).taskIds,[]);
});
await test("reloaded goal with reused string ID cannot inherit stale identity",()=>{
 const f=fixture(),old=goal("same"),ticket=f.issue([old]);f.attach(ticket,old,[old]);f.finish(ticket,[old]);
 const replacement=goal("same");assert.equal(f.provenance(replacement,[replacement]).taskId,null);
 assert.equal(f.ledger.activeTaskCount,0);
});
await test("queued user tickets cannot cross-associate",()=>{
 const f=fixture(),a=goal("a"),b=goal("b"),goals=[a,b],ta=f.issue(goals),tb=f.issue(goals);
 f.attach(ta,a,goals);f.attach(tb,b,goals);f.finish(ta,goals);f.finish(tb,goals);
 assert.notEqual(f.provenance(a,goals).taskId,f.provenance(b,goals).taskId);
});
await test("tickets from one ledger are not trusted by another",()=>{
 const a=fixture(),b=fixture(),g=goal("a"),goals=[g],ticket=a.issue(goals);
 assert.equal(b.ledger.attachGoal(ticket,g,b.manager),false);
 assert.equal(a.ledger.activeTaskCount,1);assert.equal(b.ledger.activeTaskCount,0);
});
await test("per-goal owner cap fails closed",()=>{
 const f=fixture({maxTasksPerGoal:1}),g=goal("g"),goals=[g],a=f.issue(goals),b=f.issue(goals);
 assert.equal(f.attach(a,g,goals),true);assert.equal(f.attach(b,g,goals),false);
 f.finish(a,goals);f.finish(b,goals);assert.equal(f.provenance(g,goals).taskIds.length,1);
});
await test("active-ticket cap is bounded and freed after reconciliation",()=>{
 const f=fixture({maxActiveTasks:2}),a=goal("a"),b=goal("b"),goals=[a,b];
 const ta=f.issue(goals);f.attach(ta,a,goals);f.finish(ta,goals);
 const tb=f.issue(goals);f.attach(tb,b,goals);f.finish(tb,goals);
 assert.equal(f.issue(goals),null);
 f.sweep([]);
 assert.equal(f.ledger.activeTaskCount,0);assert.ok(f.issue([]));
});
await test("selector reads task ownership separately from producer source",async()=>{
 const s=await readFile(path.join(process.cwd(),"src/cognition/AutonomousThoughtSelector.js"),"utf8");
 const l=await readFile(path.join(process.cwd(),"src/cognition/UserTaskLedger.js"),"utf8");
 assert.match(l,/#ticketRecords\s*=\s*new WeakMap\(\)/);
 assert.match(l,/#ingressAuthority/);assert.match(l,/#goalManager/);assert.match(l,/#isManagerSnapshot\(activeGoals\)/);
 assert.match(s,/taskLedger\.getTaskProvenanceForGoal\(taskGoal, activeGoals\)/);
 assert.match(s,/taskIds:\s*Object\.freeze\(taskIds\)/);assert.match(s,/taskId:\s*taskProvenance\.taskId/);
 assert.doesNotMatch(s,/taskId:\s*cand\./);assert.match(s,/"AUTONOMOUS",\s*"ACTIVE_GOAL",\s*currentGoal\)/);
 assert.doesNotMatch(s,/"USER_TASK"/);
});
await test("AgentCore owns ingress capability and registers the exact manager",async()=>{
 const s=await readFile(path.join(process.cwd(),"src/agent/AgentCore.js"),"utf8");
 assert.match(s,/const userTaskStateByAgent = new WeakMap\(\)/);
 assert.match(s,/const userTaskIngressAuthority = Object\.freeze\(Object\.create\(null\)\)/);
 assert.match(s,/new UserTaskLedger\(userTaskIngressAuthority\)/);
 assert.match(s,/userTaskStateByAgent\.set\(this,[\s\S]{0,150}authority:\s*userTaskIngressAuthority/);
 assert.match(s,/registerGoalManager\(userTaskState\.authority,\s*this\.goalManager\)/);
 assert.match(s,/issueTicket\(userTaskState\.authority,\s*this\.goalManager\?\.goals\)/);
 assert.match(s,/userTaskState\?\.tickets\.set\(queuedTurn, taskTicket\)/);
 assert.match(s,/userTaskState\?\.tickets\.get\(queuedTurn\)/);
 assert.doesNotMatch(s,/#userTaskIngressAuthority|#userTaskTickets/);
 assert.doesNotMatch(s,/taskTicket,\s*resolve:\s*resolveTurn/);
 assert.match(s,/_processUserTurn\(queuedTurn\.text, taskTicket\)/);
 assert.match(s,/finishTurn\(taskTicket,\s*this\.goalManager\?\.goals\)/);
});
await test("only the user-origin HTN adoption path receives the ticket",async()=>{
 const s=await readFile(path.join(process.cwd(),"src/engine/ReasoningEngine.js"),"utf8");
 assert.match(s,/async process\(txt, options = \{\}, context = null, userTaskTicket = null\)/);
 assert.match(s,/_processInternal\(txt, options, context, userTaskTicket\)/);
 assert.match(s,/gm\.addGoal\(txt,\s*1\.0,\s*null,\s*null,\s*null,\s*null,\s*"OPEN_MINDED",\s*null,\s*userTaskTicket\)/);
 assert.match(s,/if \(existingGoal\)[\s\S]{0,300}attachGoal\(userTaskTicket, existingGoal, gm\)/);
 assert.doesNotMatch(s,/addGoal\(debugGoalDesc,[\s\S]{0,80}userTaskTicket/);
});
await test("GoalManager binds with its own instance and inherits exact live parent",async()=>{
 const s=await readFile(path.join(process.cwd(),"src/cognition/GoalManager.js"),"utf8");
 assert.match(s,/userTaskTicket\s*=\s*null/);
 assert.match(s,/taskLedger\?\.attachGoal\(userTaskTicket,\s*g,\s*this\)/);
 assert.match(s,/taskLedger\?\.attachGoal\(userTaskTicket,\s*createdGoal,\s*this\)/);
 assert.match(s,/taskLedger\?\.inheritGoalBindings\(parentGoal,\s*g,\s*this\.goals,\s*this\)/);
 assert.match(s,/taskLedger\?\.inheritGoalBindings\(parentGoal,\s*createdGoal,\s*this\.goals,\s*this\)/);
});
const bytes=await readFile(path.join(process.cwd(),"src/cognition/UserTaskLedger.js"));
const report={status:failures.length?"FAIL":"PASS",checksPassed:checks.length,checks,failures,sourceSha256:createHash("sha256").update(bytes).digest("hex"),limitations:["No full AgentCore end-to-end benchmark.","Task provenance does not grant consent, admissibility, safety approval, or interrupt authority.","Task ledger is session-scoped and is not restored from persisted goals."]};
console.log(JSON.stringify(report,null,2));if(failures.length)process.exitCode=1;
