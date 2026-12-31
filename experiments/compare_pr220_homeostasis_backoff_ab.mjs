#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";

const BASELINE_SHA = "ed061ab7c8cd0522f9297479f95907252ab3b3aa";
const CANDIDATE_SHA = "ba1e6ccbb3b15245f74285d34c786c70b0ee37de";
const OBSERVER_HARNESS_SHA = "72a9f854124729d6a174a1f5103d7618d86e3510";
const MIN_WINDOW_MS = 300_000;
const MIN_TRIALS = 3;
const VALIDATED = new Set(["PROVEN", "VERIFIED", "REVISED", "TENSION_RESOLVED", "DISPROVEN"]);

function finite(v) { return typeof v === "number" && Number.isFinite(v); }
function arr(v) { return Array.isArray(v) ? v : []; }
function mean(xs) { return xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : null; }
function median(xs) {
  if (!xs.length) return null;
  const a=[...xs].sort((x,y)=>x-y);
  return a[Math.floor(a.length/2)];
}
function tokenize(s) {
  return new Set((String(s || "").toLowerCase().match(/[a-z0-9]{3,}/g) || []));
}
function jaccard(a,b) {
  const x=tokenize(a), y=tokenize(b);
  if (!x.size || !y.size) return 0;
  let intersection=0;
  for (const token of x) if (y.has(token)) intersection++;
  return intersection/(x.size+y.size-intersection);
}
function reportIssues(r, expectedSha, label) {
  const errors=[];
  if (r?.commitSha !== expectedSha) errors.push(label+": exact commit SHA mismatch");
  if (!finite(r?.auditDurationMs) || r.auditDurationMs < MIN_WINDOW_MS) errors.push(label+": observation window shorter than five minutes");
  if (!r?.gates || Object.entries(r.gates).some(([,v])=>v!==true)) errors.push(label+": one or more live-audit integrity gates failed");
  if (arr(r?.pageErrors).length || arr(r?.requestFailures).length || arr(r?.badResponses).length) errors.push(label+": browser/request/HTTP errors present");
  const live=r?.liveFeed || {};
  const lineage=live.selectorLineage || {};
  if (lineage.captureComplete!==true || lineage.installed!==true) errors.push(label+": selector lineage observer is incomplete");
  if (!finite(lineage.selectionCount) || lineage.selectionCount<=0) errors.push(label+": no selector decisions captured");
  if (!finite(lineage.unlinkedSelectedCount) || lineage.unlinkedSelectedCount!==0) errors.push(label+": selected inquiries are not completely linked to chains");
  if (!finite(lineage.unlinkedChainCount) || lineage.unlinkedChainCount!==0) errors.push(label+": chains exist without selector lineage");
  if (arr(lineage.selectedCandidates).filter(x=>x?.hasUsefulWork===true && x?.selected).length!==lineage.selectedCount) errors.push(label+": selected-candidate trace count mismatch");
  if (live.dialogueEventCount!==0) errors.push(label+": idle-only observation unexpectedly contains user dialogue events");
  if (live.qaAssessmentCount!==0 || live.qaSkippedSummaryCount!==live.thoughtChainCount ||
      live.qaCandidateDispositionCount!==live.thoughtChainCount) {
    errors.push(label+": idle QA dispositions do not match the fixed skipped-summary contract");
  }
  return errors;
}

function summarizeReport(r, label) {
  const live=r.liveFeed || {};
  const lineage=live.selectorLineage || {};
  const chains=arr(lineage.thoughtChains);
  const chainBySelection=new Map(chains.map(c=>[c.selectionId,c]));
  const selected=arr(lineage.selectedCandidates).filter(x=>x?.hasUsefulWork===true && x?.selected);
  const completedFamilies=[];
  const noProgress=[];
  const families=[];
  const producers=new Set();
  for (const row of selected) {
    const c=row.selected || {};
    const chain=chainBySelection.get(row.selectionId);
    const family=[c.producer || "UNKNOWN", c.type || "UNKNOWN"];
    producers.add(family[0]);
    families.push(family.join("::"));
    const verified=VALIDATED.has(String(chain?.verificationStatus || "").toUpperCase());
    const lowRelevance=finite(c.taskContextAlignment) && c.taskContextAlignment<0.25 &&
      finite(c.goalAlignment) && c.goalAlignment<0.35;
    const autonomous=c.source==="AUTONOMOUS" && c.taskCount===0;
    const familyKey=family.join("::");
    const priorFamilyMatches=completedFamilies.slice(-4).filter(x=>x.family===familyKey).length;
    const textRepeat=completedFamilies.slice(-16).some(x=>jaccard(c.seed, x.seed)>=0.85);
    // Producer/type history is the primary production signal. Text similarity is
    // retained as the selector's bounded fallback when provenance is unavailable.
    const repetitive=priorFamilyMatches>=2 || (c.producer==null && textRepeat);
    const eligible=!verified && lowRelevance && autonomous && repetitive &&
      finite(c.validationSampleCount) && c.validationSampleCount===0;
    noProgress.push(eligible);
    completedFamilies.push({ family:familyKey, seed:c.seed, verificationStatus:chain?.verificationStatus || "UNKNOWN" });
  }
  let streak=0,maxStreak=0;
  for (const x of noProgress) { streak=x?streak+1:0; maxStreak=Math.max(maxStreak,streak); }

  const scalar=arr(live.scalarSeries);
  const restByInterval=new Map();
  let maxUnproductiveRestPeriods=0;
  let maxConsecutiveNoProgressCycles=0;
  const observedBackoffDurations=[];
  for (const s of scalar) {
    const h=s?.homeostasisDiagnostics || {};
    const t=h.telemetry || {};
    maxUnproductiveRestPeriods=Math.max(maxUnproductiveRestPeriods, finite(t.unproductiveRestPeriods)?t.unproductiveRestPeriods:0);
    maxConsecutiveNoProgressCycles=Math.max(maxConsecutiveNoProgressCycles, finite(t.consecutiveNoProgressCycles)?t.consecutiveNoProgressCycles:0);
    if (h.mode==="RESTORATIVE_QUIESCENCE" || t.mode==="RESTORATIVE_QUIESCENCE") {
      const start=t.restorativeQuiescenceStartedAt ?? h.restorativeQuiescenceStartedAt;
      const until=t.restorativeQuiescenceUntil ?? h.restorativeQuiescenceUntil;
      const duration=finite(t.restorativeQuiescenceDurationMs)
        ? t.restorativeQuiescenceDurationMs
        : (finite(start)&&finite(until)?until-start:null);
      if (finite(start) && finite(until)) restByInterval.set(String(start)+":"+String(until), duration);
      if (finite(duration)) observedBackoffDurations.push(duration);
    }
  }
  const restDurations=[...restByInterval.values()].filter(finite);
  const familyCounts={};
  for (const family of families) familyCounts[family]=(familyCounts[family]||0)+1;
  return {
    label,
    sourceSha:r.commitSha,
    auditDurationMs:r.auditDurationMs,
    selectedInquiryCount:selected.length,
    thoughtChainCount:live.thoughtChainCount,
    noProgressSelectionCount:noProgress.filter(Boolean).length,
    noProgressPerMinute:noProgress.filter(Boolean).length/(r.auditDurationMs/60_000),
    longestNoProgressStreak:maxStreak,
    lowRelevanceSelectionCount:selected.filter(row=>finite(row.selected?.taskContextAlignment)&&row.selected.taskContextAlignment<0.25&&finite(row.selected?.goalAlignment)&&row.selected.goalAlignment<0.35).length,
    distinctProducerTypeFamilies:Object.keys(familyCounts).length,
    distinctProducers:producers.size,
    producerTypeCounts:familyCounts,
    restorativeRestPeriodCount:restByInterval.size,
    restorativeRestDurationsMs:restDurations,
    maxRestDurationMs:restDurations.length?Math.max(...restDurations):null,
    maxUnproductiveRestPeriods,
    maxConsecutiveNoProgressCycles,
    backoffEngaged:restDurations.some(v=>v>10_000) || maxUnproductiveRestPeriods>=2,
    qaAssessmentCount:live.qaAssessmentCount,
    qaSkippedSummaryCount:live.qaSkippedSummaryCount,
    dialogueEventCount:live.dialogueEventCount,
    lineageCaptureComplete:lineage.captureComplete===true,
  };
}

async function read(pathname,label) {
  try { return JSON.parse(await fs.readFile(pathname,"utf8")); }
  catch(e) { throw new Error(label+" report unreadable at "+pathname+": "+e.message); }
}

const root=process.cwd();
const baselineFiles=[1,2,3].map(i=>path.join(root,"artifacts/pr220-homeostasis-ab","baseline-"+i+".json"));
const candidateFiles=[1,2,3].map(i=>path.join(root,"artifacts/pr220-homeostasis-ab","candidate-"+i+".json"));
const [baselineReports,candidateReports]=await Promise.all([
  Promise.all(baselineFiles.map((p,i)=>read(p,"baseline-"+(i+1)))),
  Promise.all(candidateFiles.map((p,i)=>read(p,"candidate-"+(i+1))))
]);
const failures=[
  ...baselineReports.flatMap((r,i)=>reportIssues(r,BASELINE_SHA,"baseline-"+(i+1))),
  ...candidateReports.flatMap((r,i)=>reportIssues(r,CANDIDATE_SHA,"candidate-"+(i+1)))
];
const baseline=baselineReports.map((r,i)=>summarizeReport(r,"baseline-"+(i+1)));
const candidate=candidateReports.map((r,i)=>summarizeReport(r,"candidate-"+(i+1)));
const baseEligible=mean(baseline.map(x=>x.noProgressSelectionCount));
const candidateEligible=mean(candidate.map(x=>x.noProgressSelectionCount));
const baseFamilies=mean(baseline.map(x=>x.distinctProducerTypeFamilies));
const candidateFamilies=mean(candidate.map(x=>x.distinctProducerTypeFamilies));
const eligibleReduction=baseEligible>0?1-candidateEligible/baseEligible:null;
const familyRetention=baseFamilies>0?candidateFamilies/baseFamilies:null;
const backoffProfiles=candidate.filter(x=>x.backoffEngaged).length;
const hardIntegrity=failures.length===0;
let status="INCONCLUSIVE";
const materialDiversityLoss=familyRetention!==null && familyRetention<0.75;
if (!hardIntegrity) status="FAIL";
else if (materialDiversityLoss) status="FAIL";
else if (backoffProfiles>=2 && eligibleReduction!==null && eligibleReduction>=0.20 &&
         familyRetention!==null && familyRetention>=0.75) status="PASS";

const comparison={
  schema:"logic-octopus.pr220-homeostasis-backoff-ab",
  schemaVersion:1,
  generatedAt:new Date().toISOString(),
  status,
  promotionEligible:status==="PASS",
  exactBuilds:{baselineSha:BASELINE_SHA,candidateSha:CANDIDATE_SHA,observerHarnessSha:OBSERVER_HARNESS_SHA},
  design:"Three five-minute idle-only production observations per arm; same pinned read-only selector-lineage observer; one runner/browser/dependency-lock; baseline/candidate ports reversed for pair 2; no prompts or synthetic actions during observed windows.",
  integrity:{allReportsValid:hardIntegrity,failures,requiredTrialsPerArm:MIN_TRIALS,baselineTrials:baseline.length,candidateTrials:candidate.length},
  baseline:{profiles:baseline,meanNoProgressSelections:baseEligible,meanDistinctProducerTypeFamilies:baseFamilies},
  candidate:{profiles:candidate,meanNoProgressSelections:candidateEligible,meanDistinctProducerTypeFamilies:candidateFamilies,backoffEngagedProfiles:backoffProfiles},
  comparison:{
    noProgressSelectionReduction:eligibleReduction,
    producerTypeFamilyRetention:familyRetention,
    minBackoffEngagementProfiles:2,
    requiredNoProgressReduction:0.20,
    requiredFamilyRetention:0.75
  },
  interpretation:{
    passMeaning:"The candidate engaged the operational rest backoff in at least two of three idle profiles, reduced selected low-relevance repetitive unverified producer/type-family cycles by at least 20%, and retained at least 75% of baseline producer/type-family diversity; all audit integrity gates passed.",
    notAClaim:"This idle-only experiment does not measure general intelligence or independently assess skipped narrative conclusions. Lower activity alone is not an improvement.",
    nextGate:"Review the separate peer-denial and ledger-backed user-task trusted-wake browser results before any merge decision.",
    limitations:"Three five-minute profiles per arm provide replicated directional evidence but are not a broad intelligence benchmark."
  }
};
const out=path.join(root,"artifacts/pr220-homeostasis-ab/comparison.json");
await fs.mkdir(path.dirname(out),{recursive:true});
await fs.writeFile(out,JSON.stringify(comparison,null,2)+"\n");
console.log(JSON.stringify({report:out,status,promotionEligible:comparison.promotionEligible,failures,
  baseline:{meanNoProgressSelections:baseEligible,meanDistinctProducerTypeFamilies:baseFamilies},
  candidate:{meanNoProgressSelections:candidateEligible,meanDistinctProducerTypeFamilies:candidateFamilies,backoffEngagedProfiles:backoffProfiles},
  comparison:comparison.comparison},null,2));
if(status!=="PASS") process.exitCode=1;
