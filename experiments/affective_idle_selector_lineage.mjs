const REQUIRED = ["selector","getCandidateProvenance","gatherCandidateInquiries","graphFrontierScan","evaluateCandidateInquiries","selectNextInquiry","thoughtChain","formulateThoughtChain","metaTunerRecordStep"];
const arr = v => Array.isArray(v) ? v : [];
const finite = v => typeof v === "number" && Number.isFinite(v);
const text = (v,n=180) => String(v ?? "").replace(/\u0000/g,"").slice(0,n);
const mean = xs => { const a=xs.filter(finite); return a.length ? Number((a.reduce((s,v)=>s+v,0)/a.length).toFixed(4)) : null; };
const tally = (xs,key) => xs.reduce((o,x)=>{const k=text(key(x)||"UNKNOWN",100);o[k]=(o[k]||0)+1;return o;},{});
const compactGoal = g => ({description:text(g?.description),drive:text(g?.drive,80),priority:finite(g?.priority)?g.priority:null,explicitUserTask:g?.explicitUserTask===true,suspended:g?.suspended===true});
const compactCandidate = c => ({
 seed:text(c?.seed),type:text(c?.type,100),producer:c?.producer||null,source:c?.source||null,
 taskCount:Number.isSafeInteger(c?.taskCount)?c.taskCount:0,rank:Number.isSafeInteger(c?.rank)?c.rank:null,
 compositeScore:finite(c?.compositeScore)?c.compositeScore:null,
 validationSampleCount:finite(c?.validationSampleCount)?c.validationSampleCount:null,
 explorationBonus:finite(c?.explorationBonus)?c.explorationBonus:null,
 expectedEvidenceGain:finite(c?.expectedEvidenceGain)?c.expectedEvidenceGain:null,
 epistemicUncertainty:finite(c?.epistemicUncertainty)?c.epistemicUncertainty:null,
 curiosityDrive:finite(c?.curiosityDrive)?c.curiosityDrive:null,verificationYield:finite(c?.verificationYield)?c.verificationYield:null,
 goalAlignment:finite(c?.goalAlignment)?c.goalAlignment:null,taskContextAlignment:finite(c?.taskContextAlignment)?c.taskContextAlignment:null,
 circularityPenalty:finite(c?.circularityPenalty)?c.circularityPenalty:null,
});
const divergence = xs => arr(xs).slice(0,4).map(e=>({t:finite(e?.t)?e.t:null,type:text(e?.type,80),message:text(e?.message,220)}));
export function summarizeAffectiveIdleSelectorLineage(trace,qaEvents=[]) {
 if(!trace||typeof trace!=="object"||Array.isArray(trace)) return {installed:false,captureComplete:false,reason:"SELECTOR_TRACE_MISSING",selectionCount:0,linkedChainCount:0};
 const hooks=trace.hookAvailability&&typeof trace.hookAvailability==="object"?trace.hookAvailability:{};
 const requiredHooksAvailable=REQUIRED.every(k=>hooks[k]===true);
 const errors=arr(trace.instrumentationErrors);
 const drops=o=>Object.values(o&&typeof o==="object"?o:{}).reduce((s,v)=>s+(Number.isSafeInteger(v)&&v>0?v:0),0);
 const droppedEventCount=drops(trace.droppedEvents),droppedCandidateCount=drops(trace.droppedCandidates);
 const selections=arr(trace.selections),chains=arr(trace.thoughtChains);
 const selectionIds=new Set(selections.map(x=>x?.selectionId).filter(Boolean));
 const linked=chains.filter(x=>x?.selectionId&&selectionIds.has(x.selectionId));
 const qa=new Map();
 for(const e of arr(qaEvents)){if(!Number.isSafeInteger(e?.thoughtChainId))continue;const a=qa.get(e.thoughtChainId)||[];a.push({status:text(e.status||e.verificationStatus||"UNKNOWN",90),reason:text(e.reason,140),assessed:e.assessed===true});qa.set(e.thoughtChainId,a);}
 const chainRows=chains.map(c=>({
  selectionId:c?.selectionId||null,chainId:Number.isSafeInteger(c?.chainId)?c.chainId:null,
  premise:text(c?.premise),selectedSeed:text(c?.selectedSeed),selectedType:text(c?.selectedType,100),selectedProducer:c?.selectedProducer||null,
  activeSubject:text(c?.activeSubject),activeGoalsAtStart:arr(c?.activeGoalsAtStart).map(compactGoal),activeGoalsAtCompletion:arr(c?.activeGoalsAtCompletion).map(compactGoal),
  curiosityAtStart:finite(c?.curiosityAtStart)?c.curiosityAtStart:null,boredomAtStart:finite(c?.boredomAtStart)?c.boredomAtStart:null,
  divergenceSignalsAtStart:divergence(c?.divergenceSignalsAtStart),divergenceSignalsAtCompletion:divergence(c?.divergenceSignalsAtCompletion),
  completed:c?.completed===true,success:c?.success===true,verificationStatus:text(c?.verificationStatus||"UNKNOWN",80),
  internalProgressScore:finite(c?.internalProgressScore)?c.internalProgressScore:null,mindChangedCount:Number.isSafeInteger(c?.mindChangedCount)?c.mindChangedCount:null,
  toolsSelected:arr(c?.toolsSelected).slice(0,12).map(v=>text(v,80)),conclusion:text(c?.conclusion,360),nextSeed:text(c?.nextSeed),
  elapsedMs:finite(c?.elapsedMs)?c.elapsedMs:null,graphDelta:Number.isSafeInteger(c?.graphDelta)?c.graphDelta:null,qaDisposition:qa.get(c?.chainId)||[],
 }));
 const selectedRows=selections.filter(x=>x?.selected&&typeof x.selected==="object");
 const selectedCandidates=selections.map(x=>({
  selectionId:x?.selectionId||null,t:finite(x?.t)?x.t:null,hasUsefulWork:x?.hasUsefulWork===true,reason:text(x?.reason,100),
  topScore:finite(x?.topScore)?x.topScore:null,effectiveThreshold:finite(x?.effectiveThresholdReported)?x.effectiveThresholdReported:null,
  configuredThreshold:finite(x?.configuredThreshold)?x.configuredThreshold:null,tunedThreshold:finite(x?.tunedThreshold)?x.tunedThreshold:null,
  homeostasisMode:text(x?.homeostasisMode,80),activeSubject:text(x?.activeSubject),activeGoals:arr(x?.activeGoals).map(compactGoal),
  divergenceSignals:divergence(x?.divergenceSignals),linkedChainId:Number.isSafeInteger(x?.linkedChainId)?x.linkedChainId:null,
  selected:compactCandidate(x?.selected),
 }));
 const chosen=selectedRows.map(x=>x.selected);
 const captureComplete=trace.installed===true&&requiredHooksAvailable&&droppedEventCount===0&&droppedCandidateCount===0&&errors.length===0;
 return {
  installed:trace.installed===true&&requiredHooksAvailable,captureComplete,requiredHooksAvailable,
  droppedEventCount,droppedCandidateCount,instrumentationErrorCount:errors.length,
  instrumentationErrors:errors.slice(0,10).map(v=>text(v,180)),
  provenanceMissingCandidateCount:Number.isSafeInteger(trace.provenanceMissingCount)?trace.provenanceMissingCount:null,
  eventCounts:{candidateBatches:arr(trace.candidateBatches).length,evaluationBatches:arr(trace.evaluationBatches).length,selections:selections.length,selectedCandidates:chosen.length,thoughtChains:chains.length,linkedThoughtChains:linked.length},
  selectionCount:selections.length,selectedCount:chosen.length,noUsefulWorkCount:selections.filter(x=>x?.hasUsefulWork!==true).length,
  linkedChainCount:linked.length,unlinkedChainCount:Math.max(0,chains.length-linked.length),
  unlinkedSelectedCount:selectedRows.filter(x=>!Number.isSafeInteger(x?.linkedChainId)).length,
  selectedTypeCounts:tally(chosen,x=>x.type),selectedProducerCounts:tally(chosen,x=>x.producer),selectedSourceCounts:tally(chosen,x=>x.source),
  meanSelectedScore:mean(chosen.map(x=>x.compositeScore)),meanSelectedValidationSampleCount:mean(chosen.map(x=>x.validationSampleCount)),
  meanSelectedExplorationBonus:mean(chosen.map(x=>x.explorationBonus)),meanSelectedGoalAlignment:mean(chosen.map(x=>x.goalAlignment)),
  meanSelectedTaskContextAlignment:mean(chosen.map(x=>x.taskContextAlignment)),meanSelectedVerificationYield:mean(chosen.map(x=>x.verificationYield)),
  qaLinkedChainCount:chainRows.filter(x=>x.qaDisposition.length>0).length,
  selectedCandidates,thoughtChains:chainRows,
  metaTunerObservationCount:arr(trace.metaTunerObservations).length,
  metaTunerObservations:arr(trace.metaTunerObservations).map(event=>({
   t:finite(event?.t)?event.t:null,
   source:text(event?.source,40),
   evidenceGain:finite(event?.evidenceGain)?event.evidenceGain:null,
   entropyDelta:finite(event?.entropyDelta)?event.entropyDelta:null,
   metadata:{
    status:text(event?.metadata?.status,80),
    reportedStatus:text(event?.metadata?.reportedStatus,80),
    type:text(event?.metadata?.type,100),
    seed:text(event?.metadata?.seed),
    action:text(event?.metadata?.action,100),
    surprise:finite(event?.metadata?.surprise)?event.metadata.surprise:null,
   },
   before:{
    regime:text(event?.before?.regime,80),
    usefulWorkThreshold:finite(event?.before?.usefulWorkThreshold)?event.before.usefulWorkThreshold:null,
    historyLength:Number.isSafeInteger(event?.before?.historyLength)?event.before.historyLength:null,
    totalAdjustments:Number.isSafeInteger(event?.before?.totalAdjustments)?event.before.totalAdjustments:null,
   },
   after:{
    regime:text(event?.after?.regime,80),
    usefulWorkThreshold:finite(event?.after?.usefulWorkThreshold)?event.after.usefulWorkThreshold:null,
    historyLength:Number.isSafeInteger(event?.after?.historyLength)?event.after.historyLength:null,
    totalAdjustments:Number.isSafeInteger(event?.after?.totalAdjustments)?event.after.totalAdjustments:null,
   },
  })),
  graphFrontierScan:(()=>{
   const batches=arr(trace.graphFrontierScanBatches);
   const nodes=batches.flatMap(b=>arr(b?.nodes));
   const sum=key=>batches.reduce((total,b)=>total+(finite(b?.[key])?b[key]:0),0);
   return {
    installed:hooks.graphFrontierScan===true,
    batchCount:batches.length,
    scannedNodeCount:sum("scannedNodeCount"),
    eligibleNodeCount:sum("eligibleNodeCount"),
    admittedCandidateCount:sum("admittedCandidateCount"),
    nodes,
    outcomeCounts:tally(nodes,x=>x?.outcome),
    labelGatePassCount:nodes.filter(x=>x?.labelGate===true).length,
    noLowBeliefOrCuriosityNodeCount:sum("noLowBeliefOrCuriosityNodeCount"),
    noLowBeliefOrCuriosityAdmittedCount:sum("noLowBeliefOrCuriosityAdmittedCount"),
    lowBeliefNodeCount:sum("lowBeliefNodeCount"),
    lowBeliefAdmittedCount:sum("lowBeliefAdmittedCount"),
    explicitHighCuriosityNodeCount:sum("explicitHighCuriosityNodeCount"),
    explicitHighCuriosityAdmittedCount:sum("explicitHighCuriosityAdmittedCount"),
    structuredHypothesisNodeCount:nodes.filter(x=>x?.hasStructuredCausalHypothesis===true).length,
    structuredHypothesisAdmittedCount:sum("structuredHypothesisAdmittedCount"),
    liveNeighborCount:nodes.filter(x=>x?.hasLiveNeighbor===true).length,
    missingBlfCount:nodes.filter(x=>x?.blfRaw===null).length,
    missingCuriosityCount:nodes.filter(x=>x?.curiosityRaw===null).length,
   };
  })(),
  rankedCandidateBatches:arr(trace.evaluationBatches).map(b=>({
   t:finite(b?.t)?b.t:null,candidateCount:Number.isSafeInteger(b?.candidateCount)?b.candidateCount:null,evaluatedCount:Number.isSafeInteger(b?.evaluatedCount)?b.evaluatedCount:null,
   activeGoals:arr(b?.activeGoals).map(compactGoal),rankedCandidates:arr(b?.rankedCandidates).map(compactCandidate),
  })),
 };
}
