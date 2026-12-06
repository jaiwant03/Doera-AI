import {
  categoryMatchesTags,
  classifyGlobalCategoryFromTags,
  isGlobalAttractionTag,
} from './categories.js';
import { normalizeLocationName } from './normalization.js';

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
  if (isGlobalAttractionTag(tags) && (
    tags.boundary === 'administrative' ||
    NON_ATTRACTION_PLACE_TYPES.has(tags.place) ||
    NON_ATTRACTION_AMENITIES.has(tags.amenity) ||
    NON_ATTRACTION_TOURISM.has(tags.tourism) ||
    tags.office === 'educational_institution' ||
    NON_ATTRACTION_HIGHWAYS.has(tags.highway)
  )) {
    return null;
  }
  return classifyGlobalCategoryFromTags(tags);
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

function pointInRing(point, ring) {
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
}

function segmentsIntersect(first, second) {
  const cross = (a, b, c) =>
    ((b[0] - a[0]) * (c[1] - a[1])) - ((b[1] - a[1]) * (c[0] - a[0]));
  const onSegment = (a, b, point) =>
    point[0] >= Math.min(a[0], b[0]) - 1e-12 &&
    point[0] <= Math.max(a[0], b[0]) + 1e-12 &&
    point[1] >= Math.min(a[1], b[1]) - 1e-12 &&
    point[1] <= Math.max(a[1], b[1]) + 1e-12;
  const a = first.start;
  const b = first.end;
  const c = second.start;
  const d = second.end;
  const abC = cross(a, b, c);
  const abD = cross(a, b, d);
  const cdA = cross(c, d, a);
  const cdB = cross(c, d, b);
  if (((abC > 0 && abD < 0) || (abC < 0 && abD > 0)) &&
      ((cdA > 0 && cdB < 0) || (cdA < 0 && cdB > 0))) return true;
  return (Math.abs(abC) <= 1e-12 && onSegment(a, b, c)) ||
    (Math.abs(abD) <= 1e-12 && onSegment(a, b, d)) ||
    (Math.abs(cdA) <= 1e-12 && onSegment(c, d, a)) ||
    (Math.abs(cdB) <= 1e-12 && onSegment(c, d, b));
}

function hasIntersectingRings(polygons) {
  const edges = [];
  const edgeKeys = new Set();
  for (let polygonIndex = 0; polygonIndex < polygons.length; polygonIndex += 1) {
    for (let ringIndex = 0; ringIndex < polygons[polygonIndex].length; ringIndex += 1) {
      const ring = polygons[polygonIndex][ringIndex];
      for (let edgeIndex = 0; edgeIndex < ring.length - 1; edgeIndex += 1) {
        const start = ring[edgeIndex].map(Number);
        const end = ring[edgeIndex + 1].map(Number);
        const startKey = `${start[0]},${start[1]}`;
        const endKey = `${end[0]},${end[1]}`;
        const edgeKey = startKey < endKey ? `${startKey}|${endKey}` : `${endKey}|${startKey}`;
        if (edgeKeys.has(edgeKey)) return true;
        edgeKeys.add(edgeKey);
        edges.push({
          start,
          end,
          minX: Math.min(start[0], end[0]),
          maxX: Math.max(start[0], end[0]),
          minY: Math.min(start[1], end[1]),
          maxY: Math.max(start[1], end[1]),
          polygonIndex,
          ringIndex,
          edgeIndex,
          edgeCount: ring.length - 1,
        });
      }
    }
  }
  if (edges.length > 200000) return true;

  edges.sort((left, right) => left.minX - right.minX || left.maxX - right.maxX);
  let active = [];
  let comparisons = 0;
  for (const edge of edges) {
    active = active.filter((candidate) => candidate.maxX >= edge.minX);
    for (const candidate of active) {
      comparisons += 1;
      if (comparisons > 200000) return true;
      if (candidate.maxY < edge.minY || candidate.minY > edge.maxY) continue;
      const sameRing = candidate.polygonIndex === edge.polygonIndex &&
        candidate.ringIndex === edge.ringIndex;
      const adjacent = sameRing && (
        Math.abs(candidate.edgeIndex - edge.edgeIndex) === 1 ||
        Math.abs(candidate.edgeIndex - edge.edgeIndex) === candidate.edgeCount - 1
      );
      if (adjacent) continue;
      if (segmentsIntersect(candidate, edge)) return true;
    }
    active.push(edge);
  }
  return false;
}

const areaGeometryValidityCache = new WeakMap();

export function isValidAreaGeometry(geometry) {
  if (geometry && typeof geometry === 'object' && areaGeometryValidityCache.has(geometry)) {
    return areaGeometryValidityCache.get(geometry);
  }
  if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type)) return false;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  if (!(Array.isArray(polygons) &&
    polygons.length > 0 &&
    polygons.every((polygon) =>
      Array.isArray(polygon) &&
      polygon.length > 0 &&
      polygon.every(validRing)
    ))) return false;

  for (const polygon of polygons) {
    const [outer, ...holes] = polygon;
    if (holes.some((hole) => !pointInRing(hole[0], outer))) return false;
    for (let index = 0; index < holes.length; index += 1) {
      for (let otherIndex = index + 1; otherIndex < holes.length; otherIndex += 1) {
        if (pointInRing(holes[index][0], holes[otherIndex]) ||
            pointInRing(holes[otherIndex][0], holes[index])) return false;
      }
    }
  }
  for (let index = 0; index < polygons.length; index += 1) {
    for (let otherIndex = index + 1; otherIndex < polygons.length; otherIndex += 1) {
      const firstPoint = polygons[index][0][0];
      const secondPoint = polygons[otherIndex][0][0];
      const firstInsideSecond = pointInRing(firstPoint, polygons[otherIndex][0]) &&
        !polygons[otherIndex].slice(1).some((ring) => pointInRing(firstPoint, ring));
      const secondInsideFirst = pointInRing(secondPoint, polygons[index][0]) &&
        !polygons[index].slice(1).some((ring) => pointInRing(secondPoint, ring));
      if (firstInsideSecond || secondInsideFirst) return false;
    }
  }
  const isValid = !hasIntersectingRings(polygons);
  areaGeometryValidityCache.set(geometry, isValid);
  return isValid;
}

export function isPointWithinAreaGeometry(point, geometry) {
  if (!validCoordinate(point) || !isValidAreaGeometry(geometry)) return false;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.some((polygon) =>
    pointInRing(point, polygon[0]) &&
    !polygon.slice(1).some((hole) => pointInRing(point, hole))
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
    const name = primaryName(tags);
    if (!name || !element.geometry || !['Polygon', 'MultiPolygon'].includes(element.geometry.type)) return null;
    const normalizedName = normalizeLocationName(name);
    const regionAliases = [...new Set(
      alternativeNames(tags, name, localizedNames(tags))
        .map(normalizeLocationName)
        .filter((alias) => alias && alias !== normalizedName)
    )];
    const placeType = tags.place;
    const adminLevel = Number.isInteger(Number(tags.admin_level)) ? Number(tags.admin_level) : null;
    const isCountry = adminLevel === 2;
    let regionType = 'admin';
    if (isCountry) {
      regionType = 'country';
    } else if (['city', 'town', 'village', 'locality', 'state', 'province', 'district', 'subdistrict'].includes(placeType)) {
      regionType = placeType;
    } else if (adminLevel === 4) {
      regionType = 'state';
    } else if (adminLevel === 5) {
      regionType = 'district';
    } else if (adminLevel === 6) {
      regionType = 'subdistrict';
    } else if (adminLevel === 8) {
      const urbanHint = [tags.operator, tags.official_name, tags['official_name:en'], tags.description, tags.name]
        .filter(Boolean)
        .join(' ');
      if (/\b(corporation|municipality|municipal|managaratchi|metropolitan|city)\b/i.test(urbanHint) || tags.capital) {
        regionType = 'city';
      }
    }
    const subdivisionCode = String(tags['ISO3166-2'] || tags['iso3166-2'] || '').toUpperCase() || null;
    const countryCode = String(
      tags['ISO3166-1:alpha2'] ||
      tags['iso3166-1:alpha2'] ||
      subdivisionCode?.slice(0, 2) ||
      ''
    ).toUpperCase() || null;
    const sourceObjectId = String(element.id);

    return {
      kind: 'region',
      region: {
        regionId: isCountry && countryCode ? `iso3166-1:${countryCode}` : `osm:relation:${sourceObjectId}`,
        name,
        normalizedName,
        aliases: regionAliases,
        regionType,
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

export function parseOsmPolyToGeoJson(polyText) {
  if (typeof polyText !== 'string' || !polyText.trim()) {
    throw new TypeError('Non-empty .poly content is required.');
  }
  const lines = polyText.split(/\r?\n/);
  const rings = [];
  let currentRing = null;
  let currentIsHole = false;

  for (let i = 1; i < lines.length; i += 1) {
    const t = lines[i].trim();
    if (!t) continue;
    if (t === 'END') {
      if (currentRing) {
        if (currentRing.length >= 3) {
          const first = currentRing[0];
          const last = currentRing[currentRing.length - 1];
          if (first[0] !== last[0] || first[1] !== last[1]) {
            currentRing.push([...first]);
          }
          rings.push({ isHole: currentIsHole, ring: currentRing });
        }
        currentRing = null;
      } else {
        break;
      }
      continue;
    }
    if (!currentRing) {
      currentIsHole = t.startsWith('!');
      currentRing = [];
      continue;
    }
    const parts = t.split(/\s+/);
    if (parts.length >= 2) {
      const lon = Number(parts[0]);
      const lat = Number(parts[1]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        throw new RangeError(`Invalid .poly coordinate: ${t}`);
      }
      const prev = currentRing[currentRing.length - 1];
      if (!prev || prev[0] !== lon || prev[1] !== lat) {
        currentRing.push([lon, lat]);
      }
    }
  }

  const outers = rings.filter((r) => !r.isHole).map((r) => r.ring);
  const inners = rings.filter((r) => r.isHole).map((r) => r.ring);
  if (!outers.length) {
    throw new TypeError('No outer polygon rings found in .poly content.');
  }

  const geometry = outers.length === 1
    ? { type: 'Polygon', coordinates: [outers[0], ...inners] }
    : { type: 'MultiPolygon', coordinates: outers.map((outer, idx) => (idx === 0 ? [outer, ...inners] : [outer])) };

  if (!isValidAreaGeometry(geometry)) {
    throw new TypeError('Parsed .poly geometry failed area geometry validation.');
  }
  const representativePoint = coordinatesFromGeoJson(geometry);
  return { geometry, representativePoint };
}
