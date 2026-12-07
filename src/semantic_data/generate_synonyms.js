import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// A curated list of root words to fetch synonyms for
const baseWords = [
  "algorithm", "function", "variable", "database", "server", "client", "network", "protocol",
  "compile", "execute", "debug", "deploy", "iteration", "recursion", "array", "pointer",
  "physics", "quantum", "relativity", "gravity", "mass", "velocity", "acceleration", "force",
  "chemistry", "molecule", "atom", "electron", "proton", "neutron", "reaction", "catalyst",
  "biology", "cell", "dna", "gene", "protein", "enzyme", "organ", "tissue",
  "astronomy", "galaxy", "nebula", "supernova", "blackhole", "asteroid", "comet", "orbit",
  "mathematics", "algebra", "geometry", "calculus", "equation", "theorem", "proof", "axiom",
  "philosophy", "epistemology", "ontology", "ethics", "aesthetics", "logic", "metaphysics", "phenomenology",
  "psychology", "cognition", "perception", "memory", "attention", "consciousness", "subconscious", "behavior",
  "sociology", "culture", "norm", "institution", "stratification", "demographics", "migration", "community",
  "economics", "market", "supply", "demand", "capital", "labor", "inflation", "recession",
  "medicine", "anatomy", "physiology", "pathology", "pharmacology", "surgery", "therapy", "diagnosis"
];

// Deduplicate base words
const uniqueBaseWords = [...new Set(baseWords)];

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function generateSynonyms() {
  console.log(`Starting to fetch synonyms for ${uniqueBaseWords.length} base words...`);
  const outputFile = path.join(process.cwd(), 'public', 'semantic_data', 'synonyms_generated.txt');
  let stream = fs.createWriteStream(outputFile, { flags: 'a' });
  
  let totalSynonyms = 0;

  for (let i = 0; i < uniqueBaseWords.length; i++) {
    const word = uniqueBaseWords[i];
    try {
      const response = await axios.get(`https://api.datamuse.com/words?ml=${word}&max=25`);
      const data = response.data;
      
      if (data && data.length > 0) {
        const synonyms = data.map(d => d.word).filter(w => !w.includes(' ')); // Single words only
        if (synonyms.length > 0) {
          const cluster = [word, ...synonyms];
          const uniqueCluster = [...new Set(cluster)];
          stream.write(uniqueCluster.join(',') + '\n');
          totalSynonyms += uniqueCluster.length;
        }
      }
      
      // Respect rate limits (datamuse allows 100k requests per day, but we don't want to spam)
      await delay(100); 
      
      if (i % 20 === 0) {
        console.log(`Processed ${i}/${uniqueBaseWords.length} words... (${totalSynonyms} total synonyms so far)`);
      }
    } catch (err) {
      console.error(`Failed to fetch synonyms for ${word}:`, err.message);
    }
  }

  stream.end();
  console.log(`\nFinished generating synonyms! File saved to ${outputFile}`);
  console.log(`Total synonyms collected in this batch: ${totalSynonyms}`);
  
  // Since we want 10,000, we'll write a loop to recursively fetch synonyms of synonyms if we don't have enough
  /*
  if (totalSynonyms < 10000) {
     console.log("Generating additional clusters to reach 10,000 goal...");
     const extraWords = ["discover", "explore", "learn", "teach", "understand", "comprehend", "analyze", "synthesize", "evaluate", "create",
                         "innovate", "invent", "design", "develop", "construct", "build", "produce", "manufacture", "assemble", "compose",
                         "write", "read", "speak", "listen", "communicate", "express", "convey", "transmit", "receive", "interpret",
                         "translate", "decode", "encode", "cipher", "decipher", "encrypt", "decrypt", "secure", "protect", "defend",
                         "attack", "assault", "invade", "conquer", "defeat", "surrender", "yield", "submit", "comply", "obey",
                         "command", "order", "direct", "guide", "lead", "follow", "chase", "pursue", "hunt", "track",
                         "find", "locate", "discover", "uncover", "reveal", "expose", "hide", "conceal", "cover", "mask",
                         "camouflage", "disguise", "pretend", "fake", "forge", "counterfeit", "copy", "reproduce", "duplicate", "replicate"];
     
     for (let i = 0; i < extraWords.length; i++) {
        const word = extraWords[i];
        try {
          const response = await axios.get(`https://api.datamuse.com/words?ml=${word}&max=30`);
          const data = response.data;
          if (data && data.length > 0) {
            const synonyms = data.map(d => d.word).filter(w => !w.includes(' ')); 
            if (synonyms.length > 0) {
              const cluster = [word, ...synonyms];
              const uniqueCluster = [...new Set(cluster)];
              fs.appendFileSync(outputFile, uniqueCluster.join(',') + '\n');
              totalSynonyms += uniqueCluster.length;
            }
          }
          await delay(100);
        } catch (e) {}
     }
  }
  */
  
  console.log(`Final total synonyms: ~${totalSynonyms}`);
}

generateSynonyms();
