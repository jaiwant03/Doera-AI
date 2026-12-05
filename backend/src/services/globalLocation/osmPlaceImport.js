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

const SHOP_EXCLUSIONS = new Set(['beauty', 'hairdresser', 'barber']);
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
  const name = String(tags.name || tags['name:en'] || '').trim();
  if (!categoryKey || !name) return null;

  const location = pointFromElement(element);
  if (!validPoint(location)) return null;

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
      normalizedName: normalizeLocationName(name),
      alternativeNames: alternativeNames(tags, name),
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
  };
}

export function isGlobalCategoryMatch(category, tags) {
  return categoryMatchesTags(category, tags);
}
