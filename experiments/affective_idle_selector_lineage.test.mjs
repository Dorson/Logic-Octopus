import test from "node:test";
import assert from "node:assert/strict";
import { summarizeAffectiveIdleSelectorLineage } from "./affective_idle_selector_lineage.mjs";
function fixture(){return {
 installed:true,hookAvailability:{selector:true,getCandidateProvenance:true,gatherCandidateInquiries:true,evaluateCandidateInquiries:true,selectNextInquiry:true,thoughtChain:true,formulateThoughtChain:true},
 droppedEvents:{a:0,b:0},droppedCandidates:{a:0,b:0},instrumentationErrors:[],
 evaluationBatches:[{rankedCandidates:[{rank:1,seed:"Explore airflow",type:"FRONTIER_EXPLORATION",producer:"GRAPH_FRONTIER",compositeScore:1.9,validationSampleCount:0,explorationBonus:1.21,goalAlignment:0.2,taskContextAlignment:0}]}],
 selections:[{selectionId:"s1",hasUsefulWork:true,selected:{seed:"Explore airflow",type:"FRONTIER_EXPLORATION",producer:"GRAPH_FRONTIER",compositeScore:1.9,validationSampleCount:0,explorationBonus:1.21,goalAlignment:0.2,taskContextAlignment:0},linkedChainId:7}],
 thoughtChains:[{selectionId:"s1",chainId:7,premise:"Explore airflow",selectedProducer:"GRAPH_FRONTIER",completed:true,verificationStatus:"INTERNAL_SUPPORT",toolsSelected:["EPISTEMIC_GAP"],conclusion:"internal only",graphDelta:6}],
};}
test("summarizes selected scores and correlates chain/QA without mutation",()=>{
 const t=fixture(),before=JSON.stringify(t),s=summarizeAffectiveIdleSelectorLineage(t,[{thoughtChainId:7,status:"SKIPPED_NON_PROPOSITIONAL_SUMMARY"}]);
 assert.equal(s.captureComplete,true);assert.equal(s.linkedChainCount,1);assert.equal(s.selectedProducerCounts.GRAPH_FRONTIER,1);
 assert.equal(s.meanSelectedValidationSampleCount,0);assert.equal(s.meanSelectedExplorationBonus,1.21);
 assert.equal(s.thoughtChains[0].verificationStatus,"INTERNAL_SUPPORT");assert.equal(s.thoughtChains[0].qaDisposition[0].status,"SKIPPED_NON_PROPOSITIONAL_SUMMARY");
 assert.equal(before,JSON.stringify(t));assert.equal(JSON.stringify(s).includes("private-goal"),false);
});
test("fails capture on missing hooks, drops or observer errors",()=>{
 const t=fixture();t.droppedEvents.a=1;t.droppedCandidates.b=2;t.instrumentationErrors.push("broken");
 const s=summarizeAffectiveIdleSelectorLineage(t);assert.equal(s.captureComplete,false);assert.equal(s.droppedEventCount,1);assert.equal(s.droppedCandidateCount,2);assert.equal(s.instrumentationErrorCount,1);
 const missing=fixture();missing.hookAvailability.selectNextInquiry=false;assert.equal(summarizeAffectiveIdleSelectorLineage(missing).captureComplete,false);
 assert.equal(summarizeAffectiveIdleSelectorLineage(null).captureComplete,false);
});
test("reports no-useful-work selections and unlinked chains",()=>{
 const t=fixture();t.selections.push({selectionId:"s2",hasUsefulWork:false,selected:null});t.thoughtChains.push({selectionId:null,chainId:8});
 const s=summarizeAffectiveIdleSelectorLineage(t);assert.equal(s.noUsefulWorkCount,1);assert.equal(s.unlinkedChainCount,1);
});
