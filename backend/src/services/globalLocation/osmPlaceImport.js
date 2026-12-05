import { categoryMatchesTags } from './categories.js';
import { normalizeLocationName } from './normalization.js';

const CATEGORY_TAGS = [
  [['craft', 'computer_repair'], 'laptop_repair'],
  [['service:computer', 'repair'], 'laptop_repair'],
  [['craft', 'mobile_phone_repair'], 'mobile_repair'],
  [['service:mobile_phone', 'repair'], 'mobile_repair'],
  [['amenity', 'hospital'], 'hospitals'],
  [['amenity', 'clinic'], 'hospitals'],
  [['amenity', 'doctors'], 'hospitals'],
  [['healthcare', 'hospital'], 'hospitals'],
  [['healthcare', 'clinic'], 'hospitals'],
  [['healthcare', 'doctor'], 'hospitals'],
  [['healthcare', 'health_centre'], 'hospitals'],
  [['healthcare', 'health_post'], 'hospitals'],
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
  [['tourism', 'gallery'], 'tourist_attractions'],
  [['tourism', 'viewpoint'], 'tourist_attractions'],
  [['tourism', 'artwork'], 'tourist_attractions'],
  [['tourism', 'zoo'], 'tourist_attractions'],
  [['tourism', 'aquarium'], 'tourist_attractions'],
  [['historic', 'castle'], 'tourist_attractions'],
  [['historic', 'monument'], 'tourist_attractions'],
  [['historic', 'memorial'], 'tourist_attractions'],
  [['historic', 'archaeological_site'], 'tourist_attractions'],
  [['historic', 'ruins'], 'tourist_attractions'],
  [['historic', 'fort'], 'tourist_attractions'],
  [['leisure', 'theme_park'], 'tourist_attractions'],
  [['leisure', 'water_park'], 'tourist_attractions'],
  [['natural', 'peak'], 'tourist_attractions'],
  [['natural', 'cave_entrance'], 'tourist_attractions'],
  [['natural', 'waterfall'], 'tourist_attractions'],
  [['natural', 'hot_spring'], 'tourist_attractions'],
  [['natural', 'beach'], 'tourist_attractions'],
  [['tourism', 'museum'], 'museums'],
  [['leisure', 'park'], 'parks'],
  [['amenity', 'pharmacy'], 'pharmacies'],
  [['healthcare', 'pharmacy'], 'pharmacies'],
  [['shop', 'chemist'], 'pharmacies'],
  [['amenity', 'bank'], 'banks'],
  [['amenity', 'atm'], 'atms'],
  [['amenity', 'fuel'], 'fuel_stations'],
  [['leisure', 'fitness_centre'], 'gyms'],
  [['leisure', 'sports_centre'], 'gyms'],
];

const SHOP_EXCLUSIONS = new Set(['beauty', 'hairdresser', 'barber']);
const ALTERNATIVE_NAME_KEYS = ['alt_name', 'official_name', 'short_name'];
const NON_ATTRACTION_PLACE_TYPES = new Set([
  'city', 'town', 'village', 'hamlet', 'suburb', 'neighbourhood', 'neighborhood',
  'quarter', 'borough', 'locality', 'municipality', 'administrative', 'street', 'road',
]);
const NON_ATTRACTION_AMENITIES = new Set([
  'school', 'university', 'college', 'kindergarten',
]);
const NON_ATTRACTION_TOURISM = new Set([
  'hotel', 'guest_house', 'hostel', 'motel', 'resort', 'chalet', 'alpine_hut',
  'camp_site', 'caravan_site', 'camp_pitch', 'information',
]);
const NON_ATTRACTION_HIGHWAYS = new Set([
  'road', 'motorway', 'trunk', 'primary', 'secondary', 'tertiary',
  'residential', 'living_street', 'service', 'pedestrian',
]);

export function categoryFromOsmTags(tags) {
  const sourceClassifiesAttraction = CATEGORY_TAGS.some(([[key, value], categoryKey]) =>
    ['tourist_attractions', 'museums'].includes(categoryKey) && tags[key] === value
  );
  if (sourceClassifiesAttraction && (
    tags.boundary === 'administrative' ||
    NON_ATTRACTION_PLACE_TYPES.has(tags.place) ||
    NON_ATTRACTION_AMENITIES.has(tags.amenity) ||
    NON_ATTRACTION_TOURISM.has(tags.tourism) ||
    tags.office === 'educational_institution' ||
    NON_ATTRACTION_HIGHWAYS.has(tags.highway)
  )) {
    return null;
  }
  for (const [[key, value], categoryKey] of CATEGORY_TAGS) {
    if (tags[key] === value) return categoryKey;
  }
  if (typeof tags.shop === 'string' && !SHOP_EXCLUSIONS.has(tags.shop)) return 'shops';
  return null;
}

function coordinatesFromGeoJson(geometry) {
  if (!geometry || !['LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'].includes(geometry.type)) return null;
  const ringCentroid = (ring) => {
    let crossSum = 0;
    let longitudeSum = 0;
    let latitudeSum = 0;
    for (let index = 0; index < ring.length - 1; index += 1) {
      const [x1, y1] = ring[index];
      const [x2, y2] = ring[index + 1];
      const cross = (x1 * y2) - (x2 * y1);
      crossSum += cross;
      longitudeSum += (x1 + x2) * cross;
      latitudeSum += (y1 + y2) * cross;
    }
    if (Math.abs(crossSum) < Number.EPSILON) return null;
    return {
      area: Math.abs(crossSum / 2),
      coordinates: [longitudeSum / (3 * crossSum), latitudeSum / (3 * crossSum)],
    };
  };
  const pointAverage = (points) => {
    if (!points.length) return null;
    return [
      points.reduce((sum, point) => sum + Number(point[0]), 0) / points.length,
      points.reduce((sum, point) => sum + Number(point[1]), 0) / points.length,
    ];
  };
  const isInsideRing = (point, ring) => {
    let inside = false;
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
      const [x1, y1] = ring[index];
      const [x2, y2] = ring[previous];
      if ((y1 > point[1]) !== (y2 > point[1]) &&
          point[0] < ((x2 - x1) * (point[1] - y1)) / (y2 - y1) + x1) {
        inside = !inside;
      }
    }
    return inside;
  };
  const isInsidePolygon = (point, polygon) =>
    Boolean(polygon[0] && isInsideRing(point, polygon[0])) &&
    !(polygon.slice(1).some((ring) => isInsideRing(point, ring)));
  const pointOnSurface = (polygon, centroid) => {
    if (centroid && isInsidePolygon(centroid.coordinates, polygon)) return centroid.coordinates;
    const outer = polygon[0];
    if (!outer?.length) return null;
    let minLongitude = Infinity;
    let maxLongitude = -Infinity;
    let minLatitude = Infinity;
    let maxLatitude = -Infinity;
    for (const [longitude, latitude] of outer) {
      minLongitude = Math.min(minLongitude, longitude);
      maxLongitude = Math.max(maxLongitude, longitude);
      minLatitude = Math.min(minLatitude, latitude);
      maxLatitude = Math.max(maxLatitude, latitude);
    }

    for (let step = 0; step <= 64; step += 1) {
      const latitude = minLatitude + ((maxLatitude - minLatitude) * step / 64);
      const intersections = [];
      for (const ring of polygon) {
        for (let index = 0; index < ring.length - 1; index += 1) {
          const [x1, y1] = ring[index];
          const [x2, y2] = ring[index + 1];
          if ((y1 > latitude) !== (y2 > latitude)) {
            intersections.push(x1 + ((latitude - y1) * (x2 - x1)) / (y2 - y1));
          }
        }
      }
      intersections.sort((left, right) => left - right);
      for (let index = 0; index < intersections.length - 1; index += 1) {
        const point = [(intersections[index] + intersections[index + 1]) / 2, latitude];
        if (isInsidePolygon(point, polygon)) return point;
      }
    }
    return isInsidePolygon(outer[0], polygon) ? outer[0] : null;
  };

  let coordinates = null;
  if (geometry.type === 'LineString' || geometry.type === 'MultiLineString') {
    const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
    coordinates = pointAverage(lines.flat().filter((point) => Array.isArray(point) && point.length >= 2));
  } else {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    let largestPolygon = null;
    for (const polygon of polygons || []) {
      let weightedLongitude = 0;
      let weightedLatitude = 0;
      let totalArea = 0;
      for (let index = 0; index < (polygon || []).length; index += 1) {
        const ring = polygon[index];
        if (!Array.isArray(ring)) continue;
        const centroid = ringCentroid(ring);
        if (!centroid) continue;
        const area = centroid.area * (index === 0 ? 1 : -1);
        weightedLongitude += centroid.coordinates[0] * area;
        weightedLatitude += centroid.coordinates[1] * area;
        totalArea += area;
      }
      if (totalArea <= 0) continue;
      const centroid = {
        area: totalArea,
        coordinates: [weightedLongitude / totalArea, weightedLatitude / totalArea],
      };
      if (!largestPolygon || totalArea > largestPolygon.area) {
        largestPolygon = {
          area: totalArea,
          coordinates: pointOnSurface(polygon, centroid),
        };
      }
    }
    coordinates = largestPolygon?.coordinates || null;
  }
  if (!coordinates) return null;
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

function validCoordinate(coordinate) {
  return Array.isArray(coordinate) &&
    coordinate.length >= 2 &&
    Number.isFinite(Number(coordinate[0])) &&
    Number(coordinate[0]) >= -180 &&
    Number(coordinate[0]) <= 180 &&
    Number.isFinite(Number(coordinate[1])) &&
    Number(coordinate[1]) >= -90 &&
    Number(coordinate[1]) <= 90;
}

function validRing(ring) {
  if (!Array.isArray(ring) || ring.length < 4 || !ring.every(validCoordinate)) return false;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Number(first[0]) !== Number(last[0]) || Number(first[1]) !== Number(last[1])) return false;
  let twiceArea = 0;
  for (let index = 0; index < ring.length - 1; index += 1) {
    twiceArea += (Number(ring[index][0]) * Number(ring[index + 1][1])) -
      (Number(ring[index + 1][0]) * Number(ring[index][1]));
  }
  return Math.abs(twiceArea) > Number.EPSILON;
}

export function isValidAreaGeometry(geometry) {
  if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type)) return false;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return Array.isArray(polygons) &&
    polygons.length > 0 &&
    polygons.every((polygon) =>
      Array.isArray(polygon) &&
      polygon.length > 0 &&
      polygon.every(validRing)
    );
}

function localizedNames(tags) {
  return Object.fromEntries(
    Object.entries(tags)
      .filter(([key, value]) => key.startsWith('name:') && String(value).trim())
      .map(([key, value]) => [key.slice(5), String(value).trim()])
  );
}

function primaryName(tags) {
  const preferred = [tags.name, tags['name:en'], tags['name:local']];
  const fallback = Object.entries(tags)
    .filter(([key]) => key.startsWith('name:'))
    .map(([, value]) => value);
  return [...preferred, ...fallback].map((value) => String(value || '').trim()).find(Boolean) || '';
}

function alternativeNames(tags, name, namesByLanguage = {}) {
  const values = [
    ...Object.values(namesByLanguage),
    ...ALTERNATIVE_NAME_KEYS.flatMap((key) => String(tags[key] || '').split(';')),
  ];
  return [...new Set(values.map((value) => String(value).trim()).filter((value) => value && value !== name))];
}

export function transformGlobalOsmElement(element, { extractId, datasetVersion } = {}) {
  if (!element || !['node', 'way', 'relation'].includes(element.type) || element.id == null) return null;
  const tags = element.tags && typeof element.tags === 'object' ? element.tags : {};

  if (tags.boundary === 'administrative' && element.type === 'relation') {
    const name = String(tags.name || tags['name:en'] || '').trim();
    if (!name || !element.geometry || !['Polygon', 'MultiPolygon'].includes(element.geometry.type)) return null;
    const normalizedName = normalizeLocationName(name);
    const placeType = tags.place;
    const regionType = ['city', 'town', 'village', 'locality', 'state', 'province'].includes(placeType)
      ? placeType
      : 'admin';
    const subdivisionCode = String(tags['ISO3166-2'] || tags['iso3166-2'] || '').toUpperCase() || null;
    const countryCode = String(
      tags['ISO3166-1:alpha2'] ||
      tags['iso3166-1:alpha2'] ||
      subdivisionCode?.slice(0, 2) ||
      ''
    ).toUpperCase() || null;
    const adminLevel = Number.isInteger(Number(tags.admin_level)) ? Number(tags.admin_level) : null;
    const isCountry = adminLevel === 2;
    const sourceObjectId = String(element.id);

    return {
      kind: 'region',
      region: {
        regionId: isCountry && countryCode ? `iso3166-1:${countryCode}` : `osm:relation:${sourceObjectId}`,
        name,
        normalizedName,
        aliases: alternativeNames(tags, name).map(normalizeLocationName),
        regionType: isCountry ? 'country' : regionType,
        parentRegionId: isCountry || !countryCode ? null : `iso3166-1:${countryCode}`,
        countryCode,
        subdivisionCode,
        adminLevel,
        source: 'OpenStreetMap',
        sourceObjectType: 'relation',
        sourceObjectId,
        geometry: element.geometry,
        representativePoint: coordinatesFromGeoJson(element.geometry),
        boundaryStatus: 'IMPORTED',
      },
    };
  }

  const categoryKey = categoryFromOsmTags(tags);
  const name = primaryName(tags);
  if (!categoryKey) return null;

  const location = pointFromElement(element);
  if (!validPoint(location)) return null;

  const namesByLanguage = localizedNames(tags);
  const areaGeometry = isValidAreaGeometry(element.geometry) ? element.geometry : null;
  const sourceObjectId = String(element.id);
  const taggedCountry = String(tags['addr:country'] || '').trim();
  const countryCode = /^[a-z]{2}$/i.test(taggedCountry) ? taggedCountry.toUpperCase() : null;
  return {
    kind: 'place',
    place: {
      source: 'OpenStreetMap',
      sourceObjectType: element.type,
      sourceObjectId,
      categoryKey,
      name,
      normalizedName: name ? normalizeLocationName(name) : '',
      alternativeNames: alternativeNames(tags, name, namesByLanguage),
      localizedNames: namesByLanguage,
      categoryStatus: 'SOURCE_TAG_CONFIRMED',
      locationKind: element.type === 'node'
        ? 'OSM_NODE'
        : areaGeometry
          ? 'AREA_REPRESENTATIVE_POINT'
          : 'GEOMETRY_REPRESENTATIVE_POINT',
      location,
      countryCode,
      country: tags['addr:country:name'] || (countryCode ? '' : taggedCountry),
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
    areaGeometry,
  };
}

export function isGlobalCategoryMatch(category, tags) {
  return categoryMatchesTags(category, tags);
}
