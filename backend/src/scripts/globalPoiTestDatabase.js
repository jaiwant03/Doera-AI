export function getIsolatedGlobalPoiTestDatabaseUri() {
  const uri = process.env.GLOBAL_POI_MONGODB_URI;
  if (!uri) {
    throw new Error('Set GLOBAL_POI_MONGODB_URI to an isolated test MongoDB database.');
  }
  const databaseName = decodeURIComponent(new URL(uri).pathname.replace(/^\/+/, '').split('/')[0] || '');
  if (databaseName !== 'doera_poi_test') {
    throw new Error('Global POI CLI commands only accept the isolated "doera_poi_test" database.');
  }
  return { uri, databaseName };
}
