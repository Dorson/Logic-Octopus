import fs from 'fs';
import path from 'path';

function rebuildManifest() {
  const datasetDir = path.join(process.cwd(), 'public', 'semantic_data');
  if (!fs.existsSync(datasetDir)) {
    console.error(`Dataset directory ${datasetDir} does not exist.`);
    return;
  }

  const files = fs.readdirSync(datasetDir).filter(f => f.endsWith('.txt'));
  let totalClusters = 0;
  let totalSynonyms = 0;
  let fileList = [];

  for (const fileName of files) {
    const filePath = path.join(datasetDir, fileName);
    const content = fs.readFileSync(filePath, 'utf-8');
    const stat = fs.statSync(filePath);

    const lines = content.split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#'));
    let fileSynonyms = 0;

    for (const line of lines) {
      const synonyms = line.split(',').filter(s => s.trim());
      fileSynonyms += synonyms.length;
    }

    totalClusters += lines.length;
    totalSynonyms += fileSynonyms;

    fileList.push({
      name: fileName,
      sizeBytes: stat.size,
      linesCount: lines.length,
      synonymsCount: fileSynonyms,
      mtimeMs: stat.mtimeMs
    });
  }

  const manifest = {
    updatedAt: new Date().toISOString(),
    totalFiles: fileList.length,
    totalClusters: totalClusters,
    totalSynonyms: totalSynonyms,
    files: fileList
  };

  const manifestPath = path.join(datasetDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');

  console.log(`Successfully updated dataset manifest!`);
  console.log(`Total Files: ${fileList.length}`);
  console.log(`Total Clusters: ${totalClusters}`);
  console.log(`Total Synonyms: ${totalSynonyms}`);
  console.log(`Manifest written to ${manifestPath}`);
}

rebuildManifest();
