const CATEGORY_BY_TAG = new Map([
  ['shop=beauty', 'beauty_salon'],
  ['shop=hairdresser', 'barber_shop'],
  ['amenity=barber', 'barber_shop'],
  ['shop=barber', 'barber_shop'],
  ['leisure=park', 'parks'],
  ['leisure=garden', 'parks'],
  ['shop=mall', 'shopping_malls'],
  ['shop=department_store', 'shopping_malls'],
  ['amenity=fuel', 'petrol_pumps'],
  ['amenity=cinema', 'cinemas'],
  ['amenity=hospital', 'hospitals'],
  ['amenity=clinic', 'hospitals'],
  ['amenity=doctors', 'hospitals'],
  ['amenity=restaurant', 'restaurants'],
  ['amenity=cafe', 'restaurants'],
  ['amenity=fast_food', 'restaurants'],
  ['tourism=hotel', 'hotels'],
  ['tourism=guest_house', 'hotels'],
  ['amenity=pharmacy', 'pharmacies'],
  ['shop=chemist', 'pharmacies'],
  ['amenity=bank', 'banks_atms'],
  ['amenity=atm', 'banks_atms'],
  ['leisure=fitness_centre', 'gyms'],
  ['leisure=sports_centre', 'gyms'],
  ['shop=supermarket', 'supermarkets'],
  ['shop=convenience', 'supermarkets'],
  ['shop=computer', 'laptop_repair'],
  ['craft=electronics_repair', 'laptop_repair'],
  ['shop=mobile_phone', 'mobile_repair'],
  ['craft=electrician', 'electricians'],
  ['craft=plumber', 'plumbers'],
]);

const normalizeName = (name) => String(name || '')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .replace(/\b(?:the|shop|store|salon|parlour|parlor|centre|center)\b/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export function transformOsmElement(element) {
  if (!element || !['node', 'way', 'relation'].includes(element.type) || element.id == null) return null;

  const tags = element.tags || {};
  const name = String(tags.name || tags['name:en'] || '').trim();
  if (!name) return null;

  const categoryKey = Object.entries(tags)
    .map(([key, value]) => CATEGORY_BY_TAG.get(`${key}=${value}`))
    .find(Boolean);
  if (!categoryKey) return null;

  const lat = Number(element.lat ?? element.center?.lat);
  const lng = Number(element.lon ?? element.center?.lon);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) return null;

  const locality = tags['addr:suburb'] || tags['addr:neighbourhood'] || tags['addr:district'] || '';
  const city = tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || '';
  const address = [
    tags['addr:housenumber'],
    tags['addr:street'],
    locality,
    city,
    tags['addr:postcode'],
  ].filter(Boolean).join(', ');
  const sourceId = `osm:${element.type}:${element.id}`;
  const parsedTimestamp = element.timestamp ? new Date(element.timestamp) : null;

  return {
    sourceId,
    source: 'OpenStreetMap',
    sourceUrl: `https://www.openstreetmap.org/${element.type}/${element.id}`,
    sourceUpdatedAt: parsedTimestamp && Number.isFinite(parsedTimestamp.getTime()) ? parsedTimestamp : null,
    categoryKey,
    name,
    nameNormalized: normalizeName(name),
    address,
    city,
    locality,
    phone: tags.phone || tags['contact:phone'] || null,
    website: tags.website || tags['contact:website'] || null,
    osmType: tags.shop || tags.amenity || tags.leisure || tags.tourism || tags.craft || null,
    tags,
    location: { type: 'Point', coordinates: [lng, lat] },
  };
}

export function parseOsmExtract(extract) {
  if (!Array.isArray(extract?.elements)) {
    throw new TypeError('OSM extract must contain an elements array.');
  }
  return extract.elements.map(transformOsmElement).filter(Boolean);
}
