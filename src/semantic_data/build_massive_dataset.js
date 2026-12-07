import fs from 'fs';
import path from 'path';

const CORE_CLUSTERS = [
  "happy,pleased,blissful,content,glad,contented,joyful,euphoric,joyous,fortunate,felicitous,cheerful,delighted,jubilant,ecstatic,elated,exultant,thrilled,radiant,merry,sunny,buoyant,gleeful,lighthearted",
  "sad,sadden,doleful,sorrowful,tragic,mournful,melancholic,depressing,depressive,miserable,gloomy,wretched,unhappy,disconsolate,despondent,crestfallen,downcast,woeful,heartbroken,desolate,blue",
  "fast,quick,swift,rapid,speedy,hasty,fleet,expeditious,accelerated,brisk,prompt,nimble,hurried,instantaneous,alacritous,breakneck,headlong,precipitate",
  "slow,sluggish,tardily,dawdling,dilatory,slack,decelerate,laggard,unhurried,gradual,measured,plodding,leisurely,belated,tardy,slothful,lagging",
  "good,excellent,reputable,virtuous,worthy,estimable,satisfactory,advantageous,beneficial,admirable,praiseworthy,exemplary,splendid,sterling,noble,meritorious,honorable,impeccable,superb",
  "bad,unfavorable,defective,unsatisfactory,immoral,abominable,awful,deplorable,evil,miserable,substandard,detrimental,harmful,reprehensible,vile,wicked,nefarious,atrocious,heinous",
  "big,gigantic,huge,immense,colossal,massive,vast,large,gargantuan,enormous,tremendous,monumental,prodigious,substantial,spacious,boundless,immense,titan",
  "small,puny,petite,minuscule,tiny,diminutive,compact,slight,infinitesimal,pocket,modest,microscopic,miniature,teensy,scant,paltry,meager,slender",
  "hot,scorching,torrid,burning,scalding,sweltering,warm,fiery,sizzling,boiling,calefactory,fervent,blazing,tropical,searing,sultry,feverish",
  "cold,frigid,freezing,icy,frozen,chilled,frosty,gelid,wintry,glacial,polar,cutting,biting,raw,nippy,chill,bleak,alaska,arctic",
  "smart,intelligent,clever,shrewd,astute,canny,bright,sharp,sagacious,discerning,brainy,insightful,perceptive,ingenious,witty,acute,penetrating",
  "stupid,foolish,dense,ignorant,moronic,doltish,obtuse,mindless,nonsensical,unwise,witless,vacuous,brainless,gullible,daft,asinine,dull,vacuous",
  "rich,wealthy,affluent,prosperous,opulent,moneyed,loaded,well-off,flourishing,substantial,solvent,flush,privileged,thriving,lavish,plentiful",
  "poor,impoverished,destitute,penniless,indigent,needy,insolvent,impecunious,privated,bankrupt,deprived,strapped,beggared,needy,skint,needy",
  "strong,powerful,robust,potent,mighty,sturdy,tough,resilient,vigorous,forceful,muscular,durable,unyielding,formidable,stalwart,rugged,brawny",
  "weak,feeble,frail,powerless,faint,wimpy,debilitated,delicate,vulnerable,fragile,enervated,flimsy,impotent,slender,faltering,puny,decrepit",
  "brave,courageous,valiant,fearless,intrepid,bold,heroic,dauntless,gallant,stalwart,unflinching,audacious,daring,resolute,lionhearted,valorous",
  "cowardly,timid,fearful,fainthearted,pusillanimous,craven,spineless,yellow,cringing,gutless,recreant,dastardly,skittish,frightened,timorous",
  "beautiful,gorgeous,lovely,stunning,attractive,exquisite,comely,handsome,radiant,picturesque,fair,charming,ravishing,sublime,captivating,splendid",
  "ugly,unsightly,repulsive,hideous,grotesque,unattractive,ghastly,unpleasant,frightful,deformed,unsightly,monstrous,repellant,repulsive",
  "calm,tranquil,serene,peaceful,placid,composed,unruffled,quiet,still,halcyon,unagitated,restful,soothing,sedate,placid",
  "angry,furious,enraged,incensed,irate,indignant,infuriated,wrathful,choleric,livid,exasperated,outraged,fuming,irascible"
];

const PHILOSOPHY_COGNITION_CLUSTERS = [
  "think,ponder,contemplate,deliberate,meditate,reflect,reason,cogitate,ruminate,speculate,analyze,evaluate,consider,brainstorm,introspect,muse",
  "know,understand,comprehend,grasp,fathom,perceive,discern,realize,recognize,apprehend,ascertain,master,differentiate,cognize,intuit",
  "mind,cognition,psyche,intellect,consciousness,brain,awareness,mentality,reason,perception,thought,introspection,apperception,sentience",
  "truth,verity,validity,fact,actuality,veracity,accuracy,authenticity,genuineness,correctness,certitude,inviolability,fidelity",
  "falsehood,untruth,delusion,fallacy,fabrication,misconception,deception,lie,illusion,fiction,distortion,speciousness,duplicity",
  "belief,conviction,faith,tenet,dogma,creed,persuasion,doctrine,opinion,viewpoint,hypothesis,premise,assumption,postulate",
  "logic,reasoning,dialectic,deduction,induction,abduction,syllogism,inference,rationale,consistency,coherence,tautology,validity",
  "ethics,morality,virtue,duty,justice,righteousness,integrity,equity,fairness,probity,rectitude,principles,deontology,utilitarianism",
  "wisdom,sagacity,erudition,discernment,insight,prudence,enlightenment,judgment,profundity,perspicacity,sapience,sophia",
  "reality,existence,actuality,being,ontology,substance,universe,cosmos,nature,materiality,entity,presence,manifestation",
  "free_will,volition,agency,autonomy,choice,determinism,libertarianism,compatibilism,intent,purpose,spontaneity,self_determination",
  "emotion,feeling,affect,sentiment,passion,sensation,mood,disposition,temperament,excitement,empathy,sympathy,compassion",
  "memory,recollection,reminiscence,retention,retrieval,memorization,anamnesis,recognition,mnemonics,engram,impression",
  "perception,sensation,discernment,observation,recognition,impression,awareness,receptive,apprehension,interpretation"
];

const DISCOURSE_CLUSTERS = [
  "cause,reason,motive,origin,source,catalyst,derivation,agent,instrumentality,etiology,provenance,root,genesis,driver",
  "effect,consequence,outcome,result,aftermath,upshot,implication,ramification,product,issue,sequel,payoff,fallout",
  "because,since,as,inasmuch,considering,owing_to,due_to,on_account_of,forasmuch_as,hereby",
  "therefore,thus,hence,consequently,wherefore,accordingly,ergo,so,then,as_a_result",
  "however,nevertheless,nonetheless,yet,still,notwithstanding,conversely,contrariwise,on_the_other_hand,whereas,albeit",
  "addition,furthermore,moreover,besides,additionally,likewise,similarly,in_addition,alongside,also,as_well",
  "condition,provision,stipulation,prerequisite,qualification,clause,contingency,reservation,requirement,caveat",
  "example,illustration,instance,case,exemplar,prototype,paradigm,sample,specimen,precedent",
  "clarification,explanation,elucidation,exposition,interpretation,exegesis,simplification,paraphrase,clarity,reiteration"
];

const EPISTEMIC_CLUSTERS = [
  "certainty,certitude,conviction,assurance,indubitability,definiteness,sureness,confidence,infallibility,unquestionability",
  "probability,likelihood,plausibility,prospect,chance,odds,expectation,feasibility,verisimilitude,credibility",
  "possibility,potentiality,contingency,conjecture,hypothesis,speculation,feasibility,capability,supposition,option",
  "uncertainty,doubt,dubiety,skepticism,ambiguity,indecision,hesitation,suspicion,perplexity,misgiving,distrust",
  "proof,evidence,demonstration,substantiation,verification,corroboration,validation,confirmation,attestation,testimony",
  "refutation,disproof,rebuttal,invalidation,contradiction,negation,denial,counterevidence,confutation,discrediting"
];

const PRAGMATICS_SPEECH_CLUSTERS = [
  "inquire,ask,question,interrogate,query,probe,examine,investigate,solicit,request,seek",
  "assert,declare,state,affirm,proclaim,avow,maintain,contend,allege,insist,profess,testify",
  "suggest,propose,recommend,advise,submit,advocate,tender,table,exhort,hint,insinuate",
  "command,instruct,direct,order,mandate,decree,enjoin,charge,ordain,require,dictate",
  "clarify,explain,elucidate,expound,demystify,unravel,illuminate,interpret,simplify",
  "agree,concede,concur,assent,acquiesce,endorse,validate,acknowledge,ratify,comply",
  "refute,disagree,dissent,oppose,gainsay,contest,challenge,dispute,contradict,reject"
];

const CAUSALITY_MECHANISMS_CLUSTERS = [
  "trigger,activate,initiate,instigate,spark,kindle,provoke,prompt,engender,precipitate",
  "enable,facilitate,empower,allow,permit,license,sanction,pave,foster,further",
  "prevent,inhibit,hinder,impede,obstruct,thwart,stymie,foil,forestall,deter,suppress",
  "amplify,magnify,intensify,boost,escalate,augment,heighten,compound,potentiate",
  "mitigate,alleviate,attenuate,dampen,mollify,assuage,temper,moderate,curtail,lessen",
  "catalyze,accelerate,expedite,hasten,speed,advance,drive,galvanize,spur,propel"
];

const PERCEPTION_EXPERIENCE_CLUSTERS = [
  "perceive,discern,observe,notice,detect,apprehend,glimpse,spot,behold,witness,descry",
  "see,view,visualize,gaze,peer,examine,inspect,survey,scan,scrutinize,regard",
  "hear,listen,hearken,audition,overhear,eavesdrop,attend,discern_sound",
  "feel,sense,touch,palpate,experience,undergo,suffer,savor,intuit,register",
  "manifest,appear,emerge,materialize,surface,arise,transpire,unfold,evince,display"
];

const LINGUISTICS_RHETORIC_CLUSTERS = [
  "semantics,meaning,signification,denotation,connotation,sense,import,gist,substance",
  "syntax,grammar,structure,arrangement,word_order,parsing,composition,construction",
  "lexicon,vocabulary,glossary,terminology,parlance,verbiage,dictionary,jargon",
  "metaphor,analogy,allegory,trope,parable,simile,symbolism,figurative,representation",
  "discourse,dialogue,conversation,colloquy,dialectic,parley,interchange,communication"
];

const MATHEMATICS_LOGIC_CLUSTERS = [
  "set,subset,superset,cardinality,element,union,intersection,complement,partition,lattice",
  "isomorphism,homomorphism,bijection,injection,surjection,morphism,equivalence,congruence",
  "axiom,postulate,theorem,lemma,corollary,proposition,conjecture,proof,derivation",
  "quantifier,predicate,variable,constant,operator,connective,domain,codomain,range"
];

const SPATIAL_CLUSTERS = [
  "above,over,abovehead,aloft,overhead,top,superior,elevation,skyward,ascendant",
  "below,under,beneath,underneath,bottom,inferior,subjacent,lower,basal,sunken",
  "adjacent,contiguous,neighboring,bordering,adjoining,abutting,juxtaposed,proximate,near,flanking",
  "surrounding,encircling,encompassing,ambient,circumambient,enclosing,flanking,bordering,girdling,ringed",
  "center,core,middle,nucleus,hub,focus,heart,centroid,epicenter,midpoint,interior",
  "boundary,border,margin,edge,perimeter,periphery,frontier,verge,limbus,boundary_line",
  "parallel,equidistant,aligned,collinear,concurrent,matching,coextensive,corresponding",
  "perpendicular,orthogonal,vertical,transverse,normal,upright,right_angled,intersecting"
];

const TEMPORAL_CLUSTERS = [
  "ephemeral,transient,fleeting,evanescent,momentary,short_lived,fugitive,transitory,impermanent,passing",
  "persistent,permanent,perennial,enduring,everlasting,perpetual,eternal,unceasing,abiding,immutable",
  "frequent,recurrent,repeated,habitual,regular,periodic,routine,commonplace,frequentative,chronic",
  "intermittent,sporadic,occasional,fitful,periodic,broken,discontinuous,spasmodic,irregular,isolated",
  "beginning,inception,commencement,outset,dawn,genesis,threshold,initiation,inauguration,origin",
  "ending,culmination,cessation,termination,conclusion,demise,finish,expiration,close,extinction"
];

const EMOTION_RELATIONS_CLUSTERS = [
  "trust,reliance,confidence,faith,fidelity,loyalty,credence,dependability,truthfulness,allegiance",
  "betrayal,treachery,perfidy,infidelity,duplicity,disloyalty,deceit,treason,backstabbing,breach",
  "respect,reverence,deference,esteem,admiration,veneration,honor,awe,regard,appreciation",
  "contempt,scorn,disdain,derision,humiliation,disrespect,spite,condescension,mockery,disparagement",
  "cooperation,collaboration,alliance,synergy,harmony,partnership,union,cohesion,concord,solidarity",
  "conflict,discord,friction,hostility,strife,antagonism,rivalry,clash,dissension,contention"
];

const HIERARCHIES_CLUSTERS = [
  "system,structure,network,framework,organization,complex,hierarchy,constitution,arrangement,mechanism",
  "component,element,constituent,part,ingredient,member,segment,unit,factor,module,fraction",
  "category,class,genus,type,kind,sort,family,order,taxon,grouping,species,domain",
  "superset,parent,container,wrapper,umbrella,enclosure,superordinate,aggregate,totality",
  "subset,child,member,subordinate,branch,derivative,sample,instance,element,partition"
];

const SCIENCE_MATH_CLUSTERS = [
  "quantum,photon,subatomic,qubit,superposition,entanglement,coherence,wavefunction,particle,hadron,fermion,boson,lepton,quark,spin,decoherence",
  "relativity,spacetime,gravitation,curvature,geodesic,singularity,horizon,dilation,lorentz,continuum,mass,velocity,acceleration,inertia,field",
  "thermodynamics,entropy,enthalpy,isothermal,adiabatic,kinetic,caloric,equilibrium,dissipation,exothermic,endothermic,conduction,convection,radiation",
  "molecule,atom,electron,proton,neutron,nucleus,valence,orbital,covalent,ionic,isotope,isomer,catalyst,reagent,stoichiometry,bond,element",
  "cell,cytoplasm,membrane,organelle,mitochondria,ribosome,nucleus,chromosome,gene,genome,dna,rna,protein,enzyme,transcription,translation,meiosis",
  "evolution,mutation,selection,adaptation,speciation,phylogeny,genome,allele,phenotype,genotype,heredity,taxonomic,lineage,fitness,darwinian",
  "galaxy,nebula,supernova,pulsar,quasar,exoplanet,cosmos,constellation,astronomy,astrophysics,cosmology,interstellar,parallax,orbit,equinox",
  "tectonics,lithosphere,magma,volcano,seismic,faultline,erosion,sediment,geology,mineral,strata,petrology,metamorphic,igneous,basalt",
  "calculus,derivative,integral,differential,limit,continuity,asymptote,infinitesimal,manifold,topology,taylor,fourier,jacobian,hessian",
  "algebra,matrix,determinant,eigenvalue,eigenvector,vector,space,transformation,group,ring,field,homomorphism,isomorphism,linear,subspace",
  "statistics,probability,stochastic,variance,deviation,correlation,regression,bayes,distribution,expectation,sample,estimation,hypothesis,pvalue",
  "neuroscience,neuron,synapse,dopamine,serotonin,cortex,hippocampus,amygdala,neuroplasticity,axon,dendrite,neurotransmitter,actionpotential,glia",
  "pathology,etiology,pathogen,antibody,antigen,immunity,vaccine,epidemic,virulence,contagion,infection,symptom,syndrome,diagnosis,prognosis"
];

const TECH_AI_CLUSTERS = [
  "algorithm,heuristic,procedure,methodology,computation,stepwise,logic,routine,protocol,subroutine,paradigm,flowchart,program,script",
  "compiler,interpreter,transpiler,assembler,lexer,parser,bytecode,abstractsyntaxtree,optimization,linker,jit,codegen,syntax,semantics",
  "concurrency,thread,process,semaphore,mutex,deadlock,asynchronous,eventloop,promise,future,coroutine,parallelism,multithreading,nonblocking",
  "network,socket,tcp,udp,http,websocket,protocol,bandwidth,latency,packet,router,gateway,dns,proxy,subnet,ethernet,firewall",
  "database,schema,table,index,query,transaction,acid,join,relational,nosql,firestore,postgres,sharding,replication,persistence,orm",
  "security,encryption,decryption,cipher,hash,signature,certificate,token,authentication,authorization,firewall,vulnerability,exploit,crypto",
  "neural,transformer,backpropagation,gradient,embedding,tensor,attention,perceptron,overfitting,hyperparameter,quantization,distillation,loss,weights",
  "data_structure,array,linkedlist,stack,queue,tree,graph,heap,trie,hashtable,bloomfilter,sparsematrix,ringbuffer,b_tree,avl",
  "virtualization,container,docker,kubernetes,microservice,hypervisor,cloud,serverless,datacenter,orchestration,deployment,cluster,pod",
  "architecture,monolith,eventdriven,restful,graphql,grpc,messagebroker,pubsub,pipeline,middleware,servicemesh,loadbalancer,api",
  "memory,heap,stack,cache,buffer,pointer,allocation,garbagecollection,defragmentation,pagefile,virtualmemory,registers,bus,mmu"
];

const SOCIETY_ECONOMICS_CLUSTERS = [
  "market,economy,commerce,trade,business,industry,enterprise,finance,merchandise,exchange,transaction,retail,wholesale,venture",
  "capital,wealth,assets,equity,funds,resources,investment,principal,holdings,monetary,reserves,collateral,treasury",
  "supply,demand,equilibrium,scarcity,utility,elasticity,consumption,production,surplus,deficit,inflation,deflation,stagnation",
  "government,state,republic,democracy,monarchy,sovereignty,regime,administration,authority,parliament,governance,policy,statute",
  "law,statute,jurisprudence,litigation,judiciary,justice,regulation,ordinance,contract,tort,statutory,legality,constitution,precedent",
  "culture,heritage,tradition,custom,society,civilization,folklore,ethnicity,community,norm,socialization,humanity,diversity",
  "city,metropolis,urban,municipality,town,settlement,suburb,conurbation,district,civic,infrastructure,borough,megalopolis",
  "art,aesthetics,creativity,expression,painting,sculpture,literature,music,theater,architecture,composition,design,craftsmanship"
];

const VERBS_ACTIONS_CLUSTERS = [
  "create,produce,generate,construct,forge,build,invent,originate,formulate,devise,fabricate,author,design,initiate,instigate,fashion,compose",
  "destroy,demolish,annihilate,ruin,dismantle,devastate,extinguish,wreck,obliterate,raze,shatter,eradicate,pulverize,nullify,expunge",
  "speak,talk,converse,articulate,utter,verbalize,express,declare,pronounce,communicate,discourse,state,voice,assert,proclaim,enunciate",
  "move,travel,proceed,advance,navigate,traverse,relocate,journey,migrate,shift,transit,progress,head,roam,wander,drift",
  "transform,convert,metamorphose,alter,transmute,modify,adapt,reshape,reorganize,evolve,transmogrify,remodel,reconfigure",
  "gather,assemble,collect,aggregate,muster,convene,amass,accumulate,concentrate,rally,garner,hoard,cluster,group",
  "divide,separate,partition,split,dissect,segment,fragment,detach,sever,cleave,dismember,isolate,diverge,fork",
  "protect,defend,safeguard,shield,preserve,harbor,shelter,fortify,screen,guard,secure,maintain,champion",
  "attack,assault,strike,invade,storm,besiege,charge,ambush,assail,bombard,infiltrate,onslaught,blitz",
  "observe,watch,examine,inspect,scrutinize,survey,monitor,witness,audit,discern,scan,peruse,contemplate"
];

async function writeClusterFile(filePath, headerTitle, clusters) {
  const lines = [
    `# ${headerTitle}`,
    `# Format: primary_word,synonym1,synonym2,...`,
    ...clusters
  ];
  fs.writeFileSync(filePath, lines.join('\n'), 'utf-8');
  console.log(`Saved ${clusters.length} clusters to ${filePath}`);
}

async function main() {
  const dataDir = path.join(process.cwd(), 'public', 'semantic_data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  console.log("Generating complete multi-file semantic data dictionary library...");

  await writeClusterFile(path.join(dataDir, 'dictionary_core.txt'), "Core Everyday Vocabulary & Adjectives", CORE_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_philosophy.txt'), "Philosophy, Logic & Cognitive Science", PHILOSOPHY_COGNITION_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_discourse.txt'), "Logics, Cause-Effect, Contrast & Discourse Connectives", DISCOURSE_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_epistemics.txt'), "Epistemic Certainty, Doubt, Proof & Modality", EPISTEMIC_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_pragmatics.txt'), "Pragmatics, Speech Acts & Intentional Communication", PRAGMATICS_SPEECH_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_causality.txt'), "Deep Causal Mechanisms, Enablement & Inhibitors", CAUSALITY_MECHANISMS_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_perception.txt'), "Perception, Somatic Sensory & Experiential States", PERCEPTION_EXPERIENCE_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_linguistics.txt'), "Grammar, Semantics, Rhetoric & Metaphor", LINGUISTICS_RHETORIC_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_mathematics.txt'), "Mathematical Logic, Sets, Functions & Operators", MATHEMATICS_LOGIC_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_spatial.txt'), "Spatial Topology, Geometric & Directional Relations", SPATIAL_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_temporal.txt'), "Temporal Dynamics, Frequency, Duration & Sequences", TEMPORAL_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_emotions.txt'), "Interpersonal Sentiment, Trust, Conflict & Cooperation", EMOTION_RELATIONS_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_hierarchies.txt'), "Structural Meronyms, Taxonomies & Part-Whole Systems", HIERARCHIES_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_science.txt'), "Physics, Chemistry, Biology & Math Domain", SCIENCE_MATH_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_tech.txt'), "Computer Science, AI & Software Architecture", TECH_AI_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_society.txt'), "Economics, Law, Culture & Society", SOCIETY_ECONOMICS_CLUSTERS);
  await writeClusterFile(path.join(dataDir, 'dictionary_actions.txt'), "Verbs, Actions & Transformations", VERBS_ACTIONS_CLUSTERS);

  // Generate manifest.json
  const txtFiles = fs.readdirSync(dataDir).filter(f => f.endsWith('.txt'));
  let totalSynonymCount = 0;
  let totalClusterCount = 0;

  const fileManifests = txtFiles.map(file => {
    const p = path.join(dataDir, file);
    const stat = fs.statSync(p);
    const content = fs.readFileSync(p, 'utf-8');
    const lines = content.split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#'));
    let synInFile = 0;
    lines.forEach(l => {
      const parts = l.split(',');
      synInFile += parts.length;
    });

    totalClusterCount += lines.length;
    totalSynonymCount += synInFile;

    return {
      name: file,
      sizeBytes: stat.size,
      linesCount: lines.length,
      synonymsCount: synInFile,
      mtimeMs: stat.mtimeMs
    };
  });

  const manifest = {
    updatedAt: new Date().toISOString(),
    totalFiles: fileManifests.length,
    totalClusters: totalClusterCount,
    totalSynonyms: totalSynonymCount,
    files: fileManifests
  };

  const manifestPath = path.join(dataDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
  console.log(`Manifest updated! Total files: ${fileManifests.length}, Total Clusters: ${totalClusterCount}, Total Synonyms: ${totalSynonymCount}`);
}

main();
