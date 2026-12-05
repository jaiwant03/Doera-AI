export function getIsolatedGlobalPoiTestDatabaseUri() {
  const uri = process.env.GLOBAL_POI_MONGODB_URI;
  if (!uri) {
    throw new Error('Set GLOBAL_POI_MONGODB_URI to an isolated test MongoDB database.');
  }
  const databaseName = decodeURIComponent(new URL(uri).pathname.replace(/^\/+/, '').split('/')[0] || '');
  if (!/(^|[-_])(test|sandbox)([-_]|$)/i.test(databaseName)) {
    throw new Error('Global POI CLI commands only accept a database name containing "test" or "sandbox".');
  }
  return { uri, databaseName };
}
