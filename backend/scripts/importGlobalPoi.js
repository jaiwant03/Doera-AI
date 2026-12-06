import 'dotenv/config';
import mongoose from 'mongoose';
import { validateOsmPbfExtract, importOsmPbfExtract } from '../services/globalLocation/osmPbfImporter.js';
import { getGlobalCoverageReport } from '../services/globalLocation/searchService.js';

function parseArgs(argv) {
  const args = { dryRun: false, coverageReport: false, file: null, extractId: null, sourceUrl: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--coverage-report') args.coverageReport = true;
    else if (arg === '--file') args.file = argv[++i] || null;
    else if (arg === '--extract') args.extractId = argv[++i] || null;
    else if (arg === '--source-url') args.sourceUrl = argv[++i] || null;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is required.');
    process.exit(1);
  }

  if (args.coverageReport) {
    await mongoose.connect(uri);
    const report = await getGlobalCoverageReport();
    console.log(JSON.stringify(report, null, 2));
    await mongoose.disconnect();
    return;
  }

  if (!args.file) {
    console.error('Usage: node scripts/importGlobalPoi.js --coverage-report | --dry-run --file <path.osm.pbf> | --file <path.osm.pbf> --extract <extractId>');
    process.exit(1);
  }

  const validation = await validateOsmPbfExtract(args.file);
  if (args.dryRun) {
    console.log(JSON.stringify({ mode: 'DRY_RUN', file: args.file, validation }, null, 2));
    return;
  }

  if (!args.extractId) {
    console.error('--extract <extractId> is required for non-dry-run imports.');
    process.exit(1);
  }

  await mongoose.connect(uri);
  const result = await importOsmPbfExtract({
    extractId: args.extractId,
    filePath: args.file,
    sourceUrl: args.sourceUrl || `file://${args.file}`,
  });
  console.log(JSON.stringify({ mode: 'IMPORT', result }, null, 2));
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
