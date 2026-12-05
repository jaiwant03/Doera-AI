import { categoryMatchesTags } from './categories.js';
import { normalizeLocationName } from './normalization.js';

const CATEGORY_TAGS = [
  [['shop', 'computer'], 'laptop_repair'],
  [['shop', 'mobile_phone'], 'mobile_repair'],
  [['amenity', 'hospital'], 'hospitals'],
  [['amenity', 'clinic'], 'hospitals'],
  [['amenity', 'doctors'], 'hospitals'],
  [['healthcare', 'hospital'], 'hospitals'],
  [['healthcare', 'clinic'], 'hospitals'],
  [['healthcare', 'doctor'], 'hospitals'],
  [['healthcare', 'health_centre'], 'hospitals'],
  [['amenity', 'restaurant'], 'restaurants'],
  [['amenity', 'cafe'], 'restaurants'],
  [['amenity', 'fast_food'], 'restaurants'],
  [['amenity', 'food_court'], 'restaurants'],
  [['tourism', 'hotel'], 'hotels'],
  [['tourism', 'guest_house'], 'hotels'],
  [['tourism', 'hostel'], 'hotels'],
  [['tourism', 'motel'], 'hotels'],
  [['tourism', 'resort'], 'hotels'],
  [['shop', 'beauty'], 'salons'],
  [['shop', 'hairdresser'], 'salons'],
  [['shop', 'barber'], 'salons'],
  [['amenity', 'barber'], 'salons'],
  [['amenity', 'school'], 'education'],
  [['amenity', 'university'], 'education'],
  [['amenity', 'college'], 'education'],
  [['amenity', 'kindergarten'], 'education'],
  [['amenity', 'post_office'], 'public_facilities'],
  [['amenity', 'police'], 'public_facilities'],
  [['amenity', 'fire_station'], 'public_facilities'],
  [['amenity', 'library'], 'public_facilities'],
  [['amenity', 'townhall'], 'public_facilities'],
  [['amenity', 'community_centre'], 'public_facilities'],
  [['amenity', 'toilets'], 'public_facilities'],
  [['tourism', 'attraction'], 'tourist_attractions'],
  [['tourism', 'museum'], 'tourist_attractions'],
  [['tourism', 'viewpoint'], 'tourist_attractions'],
  [['tourism', 'theme_park'], 'tourist_attractions'],
  [['tourism', 'zoo'], 'tourist_attractions'],
  [['historic', 'castle'], 'tourist_attractions'],
  [['historic', 'monument'], 'tourist_attractions'],
  [['historic', 'memorial'], 'tourist_attractions'],
  [['historic', 'archaeological_site'], 'tourist_attractions'],
  [['historic', 'ruins'], 'tourist_attractions'],
  [['historic', 'fort'], 'tourist_attractions'],
  [['natural', 'peak'], 'tourist_attractions'],
  [['natural', 'cave_entrance'], 'tourist_attractions'],
  [['natural', 'waterfall'], 'tourist_attractions'],
  [['natural', 'hot_spring'], 'tourist_attractions'],
  [['natural', 'beach'], 'tourist_attractions'],
];

const SHOP_EXCLUSIONS = new Set(['computer', 'mobile_phone', 'beauty', 'hairdresser', 'barber']);
const ALTERNATIVE_NAME_KEYS = ['alt_name', 'official_name', 'short_name', 'name:en', 'name:local'];

export function categoryFromOsmTags(tags) {
  for (const [[key, value], categoryKey] of CATEGORY_TAGS) {
    if (tags[key] === value) return categoryKey;
  }
  if (typeof tags.shop === 'string' && !SHOP_EXCLUSIONS.has(tags.shop)) return 'shops';
  return null;
}

function coordinatesFromGeoJson(geometry) {
  if (!geometry || !['LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'].includes(geometry.type)) return null;
  const points = [];
  const visit = (value) => {
    if (!Array.isArray(value)) return;
    if (
      value.length >= 2 &&
      Number.isFinite(Number(value[0])) &&
      Number.isFinite(Number(value[1]))
    ) {
      points.push([Number(value[0]), Number(value[1])]);
      return;
    }
    value.forEach(visit);
  };
  visit(geometry.coordinates);
  if (!points.length) return null;
  const coordinates = [
    points.reduce((sum, point) => sum + point[0], 0) / points.length,
    points.reduce((sum, point) => sum + point[1], 0) / points.length,
  ];
  return {
    type: 'Point',
    coordinates,
  };
}

function pointFromElement(element) {
  if (element.type === 'node') {
    return { type: 'Point', coordinates: [Number(element.lon), Number(element.lat)] };
  }
  if (element.center && Number.isFinite(Number(element.center.lon)) && Number.isFinite(Number(element.center.lat))) {
    return { type: 'Point', coordinates: [Number(element.center.lon), Number(element.center.lat)] };
  }
  return coordinatesFromGeoJson(element.geometry);
}

function validPoint(point) {
  const coordinates = point?.coordinates;
  return point?.type === 'Point' &&
    Array.isArray(coordinates) &&
    coordinates.length === 2 &&
    Number.isFinite(coordinates[0]) &&
    coordinates[0] >= -180 &&
    coordinates[0] <= 180 &&
    Number.isFinite(coordinates[1]) &&
    coordinates[1] >= -90 &&
    coordinates[1] <= 90;
}

function alternativeNames(tags, name) {
  return [...new Set(
    ALTERNATIVE_NAME_KEYS
      .flatMap((key) => String(tags[key] || '').split(';'))
      .map((value) => value.trim())
      .filter((value) => value && value !== name)
  )];
}

export function transformGlobalOsmElement(element, { extractId, datasetVersion } = {}) {
  if (!element || !['node', 'way', 'relation'].includes(element.type) || element.id == null) return null;
  const tags = element.tags && typeof element.tags === 'object' ? element.tags : {};

  if (tags.boundary === 'administrative' && element.type === 'relation') {
    const name = String(tags.name || tags['name:en'] || '').trim();
    if (!name || !element.geometry || !['Polygon', 'MultiPolygon'].includes(element.geometry.type)) return null;
    const normalizedName = normalizeLocationName(name);
    const placeType = tags.place;
    const regionType = ['city', 'town', 'village', 'locality'].includes(placeType) ? placeType : 'admin';
    const countryCode = String(tags['ISO3166-1:alpha2'] || tags['iso3166-1:alpha2'] || '').toUpperCase() || null;

    return {
      kind: 'region',
      region: {
        regionId: `osm:relation:${String(element.id)}`,
        name,
        normalizedName,
        aliases: alternativeNames(tags, name).map(normalizeLocationName),
        regionType,
        parentRegionId: null,
        countryCode,
        source: 'OpenStreetMap',
        sourceObjectType: 'relation',
        sourceObjectId: String(element.id),
        geometry: element.geometry,
        boundaryStatus: 'IMPORTED',
      },
    };
  }

  const categoryKey = categoryFromOsmTags(tags);
  const name = String(tags.name || tags['name:en'] || '').trim();
  if (!categoryKey || !name) return null;

  const location = pointFromElement(element);
  if (!validPoint(location)) return null;

  const sourceObjectId = String(element.id);
  return {
    kind: 'place',
    place: {
      source: 'OpenStreetMap',
      sourceObjectType: element.type,
      sourceObjectId,
      categoryKey,
      name,
      normalizedName: normalizeLocationName(name),
      alternativeNames: alternativeNames(tags, name),
      location,
      countryCode: String(tags['addr:country'] || '').toUpperCase() || null,
      country: tags['addr:country:name'] || '',
      stateOrProvince: tags['addr:state'] || '',
      city: tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || '',
      locality: tags['addr:suburb'] || tags['addr:neighbourhood'] || tags['addr:district'] || '',
      regionIds: Array.isArray(element.regionIds) ? element.regionIds : [],
      sourceUrl: `https://www.openstreetmap.org/${element.type}/${sourceObjectId}`,
      sourceTags: tags,
      sourceUpdatedAt: element.timestamp && Number.isFinite(Date.parse(element.timestamp))
        ? new Date(element.timestamp)
        : null,
      datasetExtractId: extractId,
      datasetVersion,
      verificationStatus: 'NOT_INDEPENDENTLY_VERIFIED',
    },
  };
}

export function isGlobalCategoryMatch(category, tags) {
  return categoryMatchesTags(category, tags);
}
