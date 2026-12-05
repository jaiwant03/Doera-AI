import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import GlobalDatasetCoverage from '../../models/GlobalDatasetCoverage.js';
import GlobalDatasetImport from '../../models/GlobalDatasetImport.js';
import GeographicRegion from '../../models/GeographicRegion.js';
import GlobalPlace from '../../models/GlobalPlace.js';
import GlobalPlaceDatasetMembership from '../../models/GlobalPlaceDatasetMembership.js';
import GlobalPlaceGeometry from '../../models/GlobalPlaceGeometry.js';
import GlobalOsmNodeStage from '../../models/GlobalOsmNodeStage.js';
import GlobalOsmRelationStage from '../../models/GlobalOsmRelationStage.js';
import GlobalOsmWayStage from '../../models/GlobalOsmWayStage.js';
import {
  categoryFromOsmTags,
  isValidAreaGeometry,
  transformGlobalOsmElement,
} from './osmPlaceImport.js';
import { openOsmPbf, readOsmPbfBlocks } from './pbfElementStream.js';

const WRITE_BATCH_SIZE = 500;
const NODE_LOOKUP_BATCH_SIZE = 1000;
const MAX_WAY_NODE_REFS = 100000;
const MAX_RELATION_WAYS = 10000;
const MAX_RELATION_COORDINATES = 200000;
const MAX_RELATION_DEPTH = 8;
const IMPORT_LOCK_MS = 30 * 60 * 1000;

async function getFileSha256(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

function timestampDate(timestamp) {
  const parsed = timestamp ? Date.parse(timestamp) : NaN;
  return Number.isFinite(parsed) ? new Date(parsed) : null;
}

async function writeInBatches(Model, operations) {
  const summary = { upserted: 0, modified: 0 };
  for (let offset = 0; offset < operations.length; offset += WRITE_BATCH_SIZE) {
    const result = await Model.bulkWrite(operations.slice(offset, offset + WRITE_BATCH_SIZE), { ordered: false });
    summary.upserted += result.upsertedCount || 0;
    summary.modified += result.modifiedCount || 0;
  }
  return summary;
}

function placeOperation(place) {
  return {
    updateOne: {
      filter: {
        source: place.source,
        sourceObjectType: place.sourceObjectType,
        sourceObjectId: place.sourceObjectId,
      },
      update: { $set: place },
      upsert: true,
    },
  };
}

function membershipOperation(place, job, hasAreaGeometry = false) {
  return {
    updateOne: {
      filter: {
        source: place.source,
        sourceObjectType: place.sourceObjectType,
        sourceObjectId: place.sourceObjectId,
        extractId: job.extractId,
      },
      update: {
        $set: {
          datasetVersion: job.datasetVersion,
          importId: job._id,
          categoryKey: place.categoryKey,
          hasAreaGeometry,
        },
      },
      upsert: true,
    },
  };
}

function areaGeometryOperation(place, areaGeometry, job) {
  if (!areaGeometry) return null;
  return {
    updateOne: {
      filter: {
        source: place.source,
        sourceObjectType: place.sourceObjectType,
        sourceObjectId: place.sourceObjectId,
      },
      update: {
        $set: {
          source: place.source,
          sourceObjectType: place.sourceObjectType,
          sourceObjectId: place.sourceObjectId,
          geometry: areaGeometry,
          representativePoint: place.location,
          datasetExtractId: job.extractId,
          datasetVersion: job.datasetVersion,
          sourceUrl: place.sourceUrl,
        },
      },
      upsert: true,
    },
  };
}

function regionOperation(region) {
  const { aliases = [], ...fields } = region;
  return {
    updateOne: {
      filter: { regionId: region.regionId },
      update: {
        $set: fields,
        $addToSet: { aliases: { $each: aliases } },
      },
      upsert: true,
    },
  };
}

function stageOperation(Model, filter, value) {
  return {
    updateOne: {
      filter,
      update: { $set: value },
      upsert: true,
    },
  };
}

function isCategorized(tags) {
  return Boolean(categoryFromOsmTags(tags));
}

function isAdministrativeRelation(tags) {
  return tags.boundary === 'administrative' &&
    Boolean(String(tags.name || tags['name:en'] || '').trim());
}

async function recordBlock(job, phase, blockIndex, counters = {}) {
  const increment = Object.fromEntries(
    Object.entries(counters).filter(([, value]) => Number.isFinite(value) && value !== 0)
  );
  const updated = await GlobalDatasetImport.updateOne(
    { _id: job._id, lockToken: job.lockToken },
    {
      $set: {
        phase,
        lastCompletedBlock: blockIndex,
        lockExpiresAt: new Date(Date.now() + IMPORT_LOCK_MS),
      },
      ...(Object.keys(increment).length ? { $inc: increment } : {}),
    }
  );
  if (!updated.matchedCount) throw new Error('Global POI import lock was lost.');
  await refreshImportLock(job);
}

async function refreshImportLock(job) {
  const lockExpiresAt = new Date(Date.now() + IMPORT_LOCK_MS);
  const [jobLock, coverageLock] = await Promise.all([
    GlobalDatasetImport.updateOne(
      { _id: job._id, lockToken: job.lockToken },
      { $set: { lockExpiresAt } }
    ),
    GlobalDatasetCoverage.updateOne(
      { extractId: job.extractId, importLockToken: job.lockToken },
      { $set: { importLockExpiresAt: lockExpiresAt } }
    ),
  ]);
  if (!jobLock.matchedCount || !coverageLock.matchedCount) {
    throw new Error('Global POI import lock was lost.');
  }
}

async function runDiscoveryPhase(filePath, job, extractId, datasetVersion) {
  let nodeCount = 0;
  let wayCount = 0;
  let relationCount = 0;
  for await (const block of readOsmPbfBlocks(filePath)) {
    if (block.index <= job.lastCompletedBlock) continue;

    const placeOperations = [];
    const membershipOperations = [];
    const wayOperations = [];
    const relationOperations = [];
    let rejectedElements = 0;
    let rejectedInvalidCoordinates = 0;

    for (const element of block.elements) {
      if (element.type === 'node') {
        nodeCount += 1;
        if (!isCategorized(element.tags || {})) continue;
        const transformed = transformGlobalOsmElement(element, { extractId, datasetVersion });
        if (transformed?.kind === 'place') {
          placeOperations.push(placeOperation(transformed.place));
          membershipOperations.push(membershipOperation(transformed.place, job));
        } else {
          rejectedElements += 1;
          if (!Number.isFinite(Number(element.lon)) ||
              !Number.isFinite(Number(element.lat)) ||
              Number(element.lon) < -180 || Number(element.lon) > 180 ||
              Number(element.lat) < -90 || Number(element.lat) > 90) {
            rejectedInvalidCoordinates += 1;
          }
        }
      } else if (element.type === 'way') {
        wayCount += 1;
        if (!isCategorized(element.tags || {})) continue;
        wayOperations.push(stageOperation(
          GlobalOsmWayStage,
          { jobId: job._id, wayId: String(element.id) },
          {
            jobId: job._id,
            wayId: String(element.id),
            refs: element.refs.map(String),
            tags: element.tags || {},
            categoryKey: categoryFromOsmTags(element.tags || {}),
            timestamp: timestampDate(element.timestamp),
          }
        ));
      } else if (element.type === 'relation') {
        relationCount += 1;
        const tags = element.tags || {};
        const categoryKey = isCategorized(tags) ? categoryFromOsmTags(tags) : null;
        const administrativeBoundary = isAdministrativeRelation(tags);
        relationOperations.push(stageOperation(
          GlobalOsmRelationStage,
          { jobId: job._id, relationId: String(element.id) },
          {
            jobId: job._id,
            relationId: String(element.id),
            tags,
            members: element.members || [],
            timestamp: timestampDate(element.timestamp),
            categoryKey,
            isAdministrativeBoundary: administrativeBoundary,
          }
        ));
      }
    }

    const placeSummary = await writeInBatches(GlobalPlace, placeOperations);
    await writeInBatches(GlobalPlaceDatasetMembership, membershipOperations);
    await writeInBatches(GlobalOsmWayStage, wayOperations);
    await writeInBatches(GlobalOsmRelationStage, relationOperations);
    await recordBlock(job, 'DISCOVERY', block.index, {
      processedBlocks: 1,
      processedNodes: block.elements.filter((element) => element.type === 'node').length,
      processedWays: block.elements.filter((element) => element.type === 'way').length,
      processedRelations: block.elements.filter((element) => element.type === 'relation').length,
      insertedPlaces: placeSummary.upserted,
      updatedPlaces: placeSummary.modified,
      rejectedElements,
      rejectedInvalidCoordinates,
      acceptedNodes: placeOperations.length,
    });
  }

  await GlobalDatasetImport.updateOne(
    { _id: job._id, lockToken: job.lockToken },
    { $set: { phase: 'WAY_RESOLUTION', lastCompletedBlock: -1 } }
  );
  return { nodeCount, wayCount, relationCount };
}

async function runWayResolutionPhase(filePath, job) {
  for await (const block of readOsmPbfBlocks(filePath)) {
    if (block.index <= job.lastCompletedBlock) continue;
    const ways = block.elements.filter((element) => element.type === 'way');
    const wayIds = ways.map((way) => String(way.id));
    const candidates = wayIds.length
      ? await GlobalOsmWayStage.find({ jobId: job._id, wayId: { $in: wayIds } })
        .select('wayId categoryKey')
        .lean()
      : [];
    const candidateIds = new Set(candidates.map((way) => way.wayId));

    const referencedIds = new Set();
    if (wayIds.length) {
      const members = await GlobalOsmRelationStage.aggregate([
        {
          $match: {
            jobId: job._id,
            $or: [{ isAdministrativeBoundary: true }, { categoryKey: { $ne: null } }],
            'members.type': 'way',
            'members.ref': { $in: wayIds },
          },
        },
        { $unwind: '$members' },
        { $match: { 'members.type': 'way', 'members.ref': { $in: wayIds } } },
        { $project: { _id: 0, wayId: '$members.ref' } },
      ]);
      for (const member of members) referencedIds.add(member.wayId);
    }

    const operations = [];
    for (const way of ways) {
      const wayId = String(way.id);
      if (!candidateIds.has(wayId) && !referencedIds.has(wayId)) continue;
      operations.push(stageOperation(
        GlobalOsmWayStage,
        { jobId: job._id, wayId },
        {
          jobId: job._id,
          wayId,
          refs: way.refs.map(String),
          tags: way.tags || {},
          categoryKey: categoryFromOsmTags(way.tags || {}) || null,
          timestamp: timestampDate(way.timestamp),
        }
      ));
    }
    await writeInBatches(GlobalOsmWayStage, operations);
    await recordBlock(job, 'WAY_RESOLUTION', block.index, {});
  }

  await GlobalDatasetImport.updateOne(
    { _id: job._id },
    { $set: { phase: 'NODE_RESOLUTION', lastCompletedBlock: -1 } }
  );
}

async function runNodeResolutionPhase(filePath, job) {
  for await (const block of readOsmPbfBlocks(filePath)) {
    if (block.index <= job.lastCompletedBlock) continue;
    const nodes = block.elements.filter((element) => element.type === 'node');
    const nodeIds = nodes.map((node) => String(node.id));
    const referencedNodeIds = nodeIds.length
      ? new Set(await GlobalOsmWayStage.distinct('refs', {
          jobId: job._id,
          refs: { $in: nodeIds },
        }))
      : new Set();
    const operations = nodes
      .filter((node) => referencedNodeIds.has(String(node.id)))
      .map((node) => stageOperation(
        GlobalOsmNodeStage,
        { jobId: job._id, nodeId: String(node.id) },
        {
          jobId: job._id,
          nodeId: String(node.id),
          longitude: node.lon,
          latitude: node.lat,
        }
      ));
    await writeInBatches(GlobalOsmNodeStage, operations);
    await recordBlock(job, 'NODE_RESOLUTION', block.index, {});
  }

  await GlobalDatasetImport.updateOne(
    { _id: job._id },
    { $set: { phase: 'GEOMETRY_BUILD', lastCompletedBlock: -1 } }
  );
}

async function getWayCoordinates(jobId, refs) {
  if (!Array.isArray(refs) || refs.length < 2 || refs.length > MAX_WAY_NODE_REFS) return null;
  const nodeMap = new Map();
  for (let offset = 0; offset < refs.length; offset += NODE_LOOKUP_BATCH_SIZE) {
    const nodeIds = refs.slice(offset, offset + NODE_LOOKUP_BATCH_SIZE);
    const nodes = await GlobalOsmNodeStage.find({
      jobId,
      nodeId: { $in: nodeIds },
    })
      .select('nodeId longitude latitude')
      .lean();
    for (const node of nodes) {
      nodeMap.set(node.nodeId, [node.longitude, node.latitude]);
    }
  }
  const coordinates = refs.map((ref) => nodeMap.get(ref));
  return coordinates.every(Boolean) ? coordinates : null;
}

function isClosedRing(refs) {
  return refs.length >= 4 && refs[0] === refs[refs.length - 1];
}

async function buildWayGeometries(job, extractId, datasetVersion) {
  const cursor = GlobalOsmWayStage.find({ jobId: job._id, refs: { $ne: [] } }).lean().cursor();
  const summary = { insertedPlaces: 0, updatedPlaces: 0, rejected: 0, geometryErrors: 0 };
  const placeOperations = [];
  const membershipOperations = [];
  const geometryOperations = [];
  let processed = 0;
  for await (const way of cursor) {
    const coordinates = await getWayCoordinates(job._id, way.refs);
    if (!coordinates) {
      if (way.categoryKey) summary.rejected += 1;
      continue;
    }
    const lineGeometry = { type: 'LineString', coordinates };
    await GlobalOsmWayStage.updateOne(
      { _id: way._id },
      { $set: { geometry: lineGeometry } }
    );

    if (!way.categoryKey || !String(way.tags?.name || way.tags?.['name:en'] || '').trim()) continue;
    const areaCandidate = isClosedRing(way.refs) && way.tags?.area !== 'no';
    const geometry = areaCandidate
      ? { type: 'Polygon', coordinates: [coordinates] }
      : lineGeometry;
    const transformed = transformGlobalOsmElement({
      type: 'way',
      id: way.wayId,
      tags: way.tags,
      geometry,
      timestamp: way.timestamp?.toISOString?.() || null,
    }, { extractId, datasetVersion });
    if (transformed?.kind === 'place') {
      placeOperations.push(placeOperation(transformed.place));
      membershipOperations.push(membershipOperation(
        transformed.place,
        job,
        Boolean(transformed.areaGeometry)
      ));
      const geometryOperation = areaGeometryOperation(transformed.place, transformed.areaGeometry, job);
      if (geometryOperation) geometryOperations.push(geometryOperation);
      if (areaCandidate && !transformed.areaGeometry) summary.geometryErrors += 1;
    } else {
      summary.rejected += 1;
    }
    processed += 1;
    if (placeOperations.length >= WRITE_BATCH_SIZE) {
      const result = await writeInBatches(GlobalPlace, placeOperations.splice(0));
      await writeInBatches(GlobalPlaceDatasetMembership, membershipOperations.splice(0));
      await writeInBatches(GlobalPlaceGeometry, geometryOperations.splice(0));
      summary.insertedPlaces += result.upserted;
      summary.updatedPlaces += result.modified;
    }
    if (processed % 100 === 0) await refreshImportLock(job);
  }
  const result = await writeInBatches(GlobalPlace, placeOperations);
  await writeInBatches(GlobalPlaceDatasetMembership, membershipOperations);
  await writeInBatches(GlobalPlaceGeometry, geometryOperations);
  summary.insertedPlaces += result.upserted;
  summary.updatedPlaces += result.modified;
  return summary;
}

function pointInRing(point, ring) {
  const [longitude, latitude] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses = (yi > latitude) !== (yj > latitude) &&
      longitude < ((xj - xi) * (latitude - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function stitchRings(members, wayMap, nestedGeometries = new Map()) {
  const segments = [];
  for (const member of members) {
    if (member.type === 'way') {
      const way = wayMap.get(member.ref);
      if (!way?.geometry?.coordinates) return null;
      segments.push({
        role: member.role === 'inner' ? 'inner' : 'outer',
        refs: [...way.refs],
        coordinates: [...way.geometry.coordinates],
      });
    } else if (member.type === 'relation') {
      const geometry = nestedGeometries.get(member.ref);
      if (!geometry) return null;
      const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
      for (const polygon of polygons) {
        for (let ringIndex = 0; ringIndex < polygon.length; ringIndex += 1) {
          const nestedRole = ringIndex === 0 ? 'outer' : 'inner';
          const role = member.role === 'inner'
            ? (nestedRole === 'outer' ? 'inner' : 'outer')
            : nestedRole;
          segments.push({
            role,
            refs: null,
            coordinates: [...polygon[ringIndex]],
            complete: true,
          });
        }
      }
    } else {
      return null;
    }
  }
  if (!segments.length || segments.length > MAX_RELATION_WAYS) return null;

  const ringsByRole = { outer: [], inner: [] };
  for (const role of ['outer', 'inner']) {
    const unused = segments.filter((segment) => segment.role === role);
    while (unused.length) {
      const first = unused.pop();
      const coordinates = [...first.coordinates];
      const refs = first.refs ? [...first.refs] : null;
      let completed = first.complete || (refs && refs[0] === refs[refs.length - 1]);
      let attempts = 0;
      while (!completed && unused.length && attempts < MAX_RELATION_WAYS) {
        attempts += 1;
        if (!refs) return null;
        const tail = refs[refs.length - 1];
        const head = refs[0];
        const index = unused.findIndex((segment) =>
          segment.refs?.[0] === tail ||
          segment.refs[segment.refs.length - 1] === tail ||
          segment.refs?.[segment.refs.length - 1] === head ||
          segment.refs?.[0] === head
        );
        if (index < 0) return null;
        const [next] = unused.splice(index, 1);
        if (!next.refs || next.complete) return null;
        if (next.refs[0] === tail) {
          refs.push(...next.refs.slice(1));
          coordinates.push(...next.coordinates.slice(1));
        } else if (next.refs[next.refs.length - 1] === tail) {
          refs.push(...next.refs.slice(0, -1).reverse());
          coordinates.push(...next.coordinates.slice(0, -1).reverse());
        } else if (next.refs[next.refs.length - 1] === head) {
          refs.unshift(...next.refs.slice(0, -1));
          coordinates.unshift(...next.coordinates.slice(0, -1));
        } else {
          refs.unshift(...next.refs.slice(1).reverse());
          coordinates.unshift(...next.coordinates.slice(1).reverse());
        }
        completed = refs[0] === refs[refs.length - 1];
      }
      if (!completed || coordinates.length > MAX_RELATION_COORDINATES) return null;
      ringsByRole[role].push(coordinates);
    }
  }

  if (!ringsByRole.outer.length) return null;
  const polygons = ringsByRole.outer.map((outer) => [outer]);
  for (const inner of ringsByRole.inner) {
    const polygonIndex = ringsByRole.outer.findIndex((outer) => pointInRing(inner[0], outer));
    if (polygonIndex < 0) return null;
    polygons[polygonIndex].push(inner);
  }
  const totalCoordinates = polygons.reduce(
    (sum, polygon) => sum + polygon.reduce((polygonSum, ring) => polygonSum + ring.length, 0),
    0
  );
  if (totalCoordinates > MAX_RELATION_COORDINATES) return null;
  const geometry = polygons.length === 1
    ? { type: 'Polygon', coordinates: polygons[0] }
    : { type: 'MultiPolygon', coordinates: polygons };
  return isValidAreaGeometry(geometry) ? geometry : null;
}

async function importRelations(job, extractId, datasetVersion) {
  const cursor = GlobalOsmRelationStage.find({
    jobId: job._id,
    $or: [{ isAdministrativeBoundary: true }, { categoryKey: { $ne: null } }],
  }).lean().cursor();
  const summary = { importedPlaces: 0, insertedPlaces: 0, updatedPlaces: 0, importedBoundaries: 0, rejected: 0 };

  for await (const relation of cursor) {
    const wayIds = [...new Set(
      relation.members.filter((member) => member.type === 'way').map((member) => member.ref)
    )];
    if (!wayIds.length || wayIds.length > MAX_RELATION_WAYS) {
      summary.rejected += 1;
      continue;
    }
    const ways = await GlobalOsmWayStage.find({
      jobId: job._id,
      wayId: { $in: wayIds },
      geometry: { $ne: null },
    })
      .select('wayId refs geometry')
      .lean();
    const wayMap = new Map(ways.map((way) => [way.wayId, way]));
    const geometry = stitchRings(relation.members, wayMap);
    if (!geometry) {
      summary.rejected += 1;
      continue;
    }

    const transformed = transformGlobalOsmElement({
      type: 'relation',
      id: relation.relationId,
      tags: relation.tags,
      members: relation.members,
      geometry,
    }, { extractId, datasetVersion });
    if (transformed?.kind === 'region') {
      await GeographicRegion.bulkWrite([regionOperation(transformed.region)]);
      summary.importedBoundaries += 1;
    } else if (transformed?.kind === 'place') {
      const result = await GlobalPlace.updateOne(
        {
          source: transformed.place.source,
          sourceObjectType: transformed.place.sourceObjectType,
          sourceObjectId: transformed.place.sourceObjectId,
        },
        { $set: transformed.place },
        { upsert: true }
      );
      summary.importedPlaces += 1;
      summary.insertedPlaces += result.upsertedCount || 0;
      summary.updatedPlaces += result.modifiedCount || 0;
    }
  }
  return summary;
}

export async function importOsmPbfExtract({
  filePath,
  extractId,
  datasetVersion,
  fileSizeBytes,
  sourceUrl,
}) {
  if (
    !filePath ||
    !extractId ||
    !datasetVersion ||
    !Number.isSafeInteger(fileSizeBytes) ||
    fileSizeBytes < 1 ||
    typeof sourceUrl !== 'string'
  ) {
    throw new TypeError('A PBF path, extract ID, dataset version, Geofabrik URL, and positive file size are required.');
  }
  const parsedSourceUrl = new URL(sourceUrl);
  if (
    parsedSourceUrl.protocol !== 'https:' ||
    parsedSourceUrl.hostname !== 'download.geofabrik.de' ||
    parsedSourceUrl.username ||
    parsedSourceUrl.password ||
    (parsedSourceUrl.port && parsedSourceUrl.port !== '443') ||
    !parsedSourceUrl.pathname.endsWith('.osm.pbf')
  ) {
    throw new Error('Only verified Geofabrik HTTPS PBF URLs can be imported.');
  }
  const fileInfo = await stat(filePath);
  if (!fileInfo.isFile() || fileInfo.size !== fileSizeBytes) {
    throw new Error('The local PBF file size does not match the import metadata.');
  }
  const fileSha256 = await getFileSha256(filePath);
  const jobKey = `${extractId}:${datasetVersion}:${fileSha256}`;
  const job = await GlobalDatasetImport.findOneAndUpdate(
    { jobKey },
    {
      $setOnInsert: {
        jobKey,
        extractId,
        source: 'Geofabrik',
        sourceUrl,
        datasetVersion,
        fileSha256,
        fileSizeBytes,
        status: 'QUEUED',
        phase: 'DISCOVERY',
        lastCompletedBlock: -1,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  if (
    job.fileSizeBytes !== fileSizeBytes ||
    job.fileSha256 !== fileSha256 ||
    job.sourceUrl !== sourceUrl
  ) {
    throw new Error('The saved import checkpoint does not match the provided dataset metadata.');
  }
  if (job.status === 'COMPLETED') return { jobId: String(job._id), status: job.status, resumed: false };

  await GlobalDatasetImport.updateOne(
    { _id: job._id },
    { $set: { status: 'RUNNING', startedAt: job.startedAt || new Date(), lastError: null } }
  );

  try {
    if (job.phase === 'DISCOVERY') {
      await runDiscoveryPhase(filePath, job, extractId, datasetVersion);
      job.phase = 'WAY_RESOLUTION';
      job.lastCompletedBlock = -1;
    }
    if (job.phase === 'WAY_RESOLUTION') {
      await runWayResolutionPhase(filePath, job);
      job.phase = 'NODE_RESOLUTION';
      job.lastCompletedBlock = -1;
    }
    if (job.phase === 'NODE_RESOLUTION') {
      await runNodeResolutionPhase(filePath, job);
      job.phase = 'GEOMETRY_BUILD';
    }

    await GlobalDatasetImport.updateOne(
      { _id: job._id },
      { $set: { phase: 'GEOMETRY_BUILD', lastCompletedBlock: -1 } }
    );
    const waySummary = await buildWayGeometries(job, extractId, datasetVersion);
    const relationSummary = await importRelations(job, extractId, datasetVersion);
    const categories = await GlobalPlace.distinct('categoryKey', { datasetExtractId: extractId });
    const importedPlaceCount = await GlobalPlace.countDocuments({ datasetExtractId: extractId });
    const completedAt = new Date();

    await GlobalDatasetCoverage.updateOne(
      { extractId },
      {
        $set: {
          importStatus: 'IMPORTED',
          lastSuccessfulImportId: job._id,
          availableCategories: categories,
          importedPlaceCount,
        },
      }
    );
    await GlobalDatasetImport.updateOne(
      { _id: job._id },
      {
        $set: {
          status: 'COMPLETED',
          phase: 'COMPLETED',
          importedBoundaries: relationSummary.importedBoundaries,
          completedAt,
        },
        $inc: {
          insertedPlaces: waySummary.insertedPlaces + relationSummary.insertedPlaces,
          updatedPlaces: waySummary.updatedPlaces + relationSummary.updatedPlaces,
          rejectedElements: waySummary.rejected + relationSummary.rejected,
        },
      }
    );

    await Promise.all([
      GlobalOsmNodeStage.deleteMany({ jobId: job._id }),
      GlobalOsmWayStage.deleteMany({ jobId: job._id }),
      GlobalOsmRelationStage.deleteMany({ jobId: job._id }),
    ]);
    return {
      jobId: String(job._id),
      status: 'COMPLETED',
      importedPlaceCount,
      importedBoundaries: relationSummary.importedBoundaries,
      rejectedElements: waySummary.rejected + relationSummary.rejected,
      categories,
    };
  } catch (error) {
    await GlobalDatasetImport.updateOne(
      { _id: job._id },
      { $set: { status: 'FAILED', lastError: error.message } }
    );
    await GlobalDatasetCoverage.updateOne(
      { extractId, lastSuccessfulImportId: null },
      { $set: { importStatus: 'FAILED' } }
    );
    throw error;
  }
}

export default { importOsmPbfExtract };
