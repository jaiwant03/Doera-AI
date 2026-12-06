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
const NODE_LOOKUP_BATCH_SIZE = 5000;
const WAY_BUILD_BATCH_SIZE = 200;
const MAX_WAY_REFS_PER_BATCH = 50000;
const MAX_WAY_NODE_REFS = 100000;
const MAX_RELATION_WAYS = 10000;
const MAX_RELATION_COORDINATES = 200000;
const MAX_RELATION_DEPTH = 8;
const MAX_IN_MEMORY_NODES = 1500000;
const MAX_CACHED_NESTED_RELATIONS = 50000;
const IMPORT_LOCK_MS = 30 * 60 * 1000;
const IMPORT_MODELS = [
  GlobalDatasetCoverage,
  GlobalDatasetImport,
  GeographicRegion,
  GlobalPlace,
  GlobalPlaceDatasetMembership,
  GlobalPlaceGeometry,
  GlobalOsmNodeStage,
  GlobalOsmWayStage,
  GlobalOsmRelationStage,
];

async function getFileSha256(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

function timestampDate(timestamp) {
  const parsed = timestamp ? Date.parse(timestamp) : NaN;
  return Number.isFinite(parsed) ? new Date(parsed) : null;
}

function hasOsmName(tags = {}) {
  return Boolean([
    tags.name,
    tags['name:en'],
    tags['name:local'],
    ...Object.entries(tags)
      .filter(([key]) => key.startsWith('name:'))
      .map(([, value]) => value),
  ].some((value) => String(value || '').trim()));
}

export async function validateOsmPbfExtract(filePath, { onProgress } = {}) {
  const fileInfo = await stat(filePath);
  if (!fileInfo.isFile() || !filePath.toLowerCase().endsWith('.osm.pbf')) {
    throw new TypeError('The input must be an existing local .osm.pbf file.');
  }
  const { header, blocks } = await openOsmPbf(filePath);
  const summary = {
    status: 'VALIDATED',
    fileSizeBytes: fileInfo.size,
    requiredFeatures: header.required_features || [],
    headerBbox: header.bbox || null,
    blocks: 0,
    nodes: 0,
    ways: 0,
    relations: 0,
    categorizedElements: 0,
    administrativeBoundaries: 0,
    missingNames: 0,
    invalidNodeCoordinates: 0,
    categories: {},
  };
  for await (const block of blocks) {
    summary.blocks += 1;
    for (const element of block.elements) {
      summary[`${element.type}s`] += 1;
      const tags = element.tags || {};
      if (tags.boundary === 'administrative' && hasOsmName(tags)) {
        summary.administrativeBoundaries += 1;
      }
      const categoryKey = categoryFromOsmTags(tags);
      if (!categoryKey) continue;
      summary.categorizedElements += 1;
      summary.categories[categoryKey] = (summary.categories[categoryKey] || 0) + 1;
      if (!hasOsmName(tags)) summary.missingNames += 1;
      if (element.type === 'node' && (
        !Number.isFinite(Number(element.lon)) ||
        !Number.isFinite(Number(element.lat)) ||
        Number(element.lon) < -180 || Number(element.lon) > 180 ||
        Number(element.lat) < -90 || Number(element.lat) > 90
      )) {
        summary.invalidNodeCoordinates += 1;
      }
    }
    if (onProgress && summary.blocks % 100 === 0) {
      await onProgress({ phase: 'VALIDATING', blocks: summary.blocks });
    }
  }
  return summary;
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
        importId: job._id,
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
        datasetExtractId: job.extractId,
        importId: job._id,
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
          importId: job._id,
          sourceUrl: place.sourceUrl,
        },
      },
      upsert: true,
    },
  };
}

function regionOperation(region) {
  const { aliases = [], coverageExtractIds = [], ...fields } = region;
  return {
    updateOne: {
      filter: { regionId: region.regionId },
      update: {
        $set: fields,
        $addToSet: {
          aliases: { $each: aliases },
          coverageExtractIds: { $each: coverageExtractIds },
        },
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
  if (job.onProgress && (blockIndex + 1) % 100 === 0) {
    await job.onProgress({ phase, block: blockIndex + 1, ...counters });
  }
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
  let stagedWayCount = 0;
  let stagedRelationCount = 0;
  const neededNestedRelationIds = new Set();
  const stagedRelationIds = new Set();
  const deferredNestedRelations = new Map();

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
        stagedWayCount += 1;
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
        const relId = String(element.id);
        const members = element.members?.length <= MAX_RELATION_WAYS ? element.members : [];
        const oversized = (element.members?.length || 0) > MAX_RELATION_WAYS;

        if (categoryKey || administrativeBoundary) {
          stagedRelationIds.add(relId);
          stagedRelationCount += 1;
          for (const m of members) {
            if (m.type === 'relation') neededNestedRelationIds.add(String(m.ref));
          }
          relationOperations.push(stageOperation(
            GlobalOsmRelationStage,
            { jobId: job._id, relationId: relId },
            {
              jobId: job._id,
              relationId: relId,
              tags,
              members,
              timestamp: timestampDate(element.timestamp),
              categoryKey,
              isAdministrativeBoundary: administrativeBoundary,
              oversized,
            }
          ));
        } else if (deferredNestedRelations.size < MAX_CACHED_NESTED_RELATIONS) {
          deferredNestedRelations.set(relId, {
            relationId: relId,
            tags,
            members,
            timestamp: timestampDate(element.timestamp),
            oversized,
          });
        }
      }
    }

    const placeSummary = await writeInBatches(GlobalPlace, placeOperations);
    await writeInBatches(GlobalPlaceDatasetMembership, membershipOperations);
    await writeInBatches(GlobalOsmWayStage, wayOperations);
    await writeInBatches(GlobalOsmRelationStage, relationOperations);
    if (
      placeOperations.length ||
      wayOperations.length ||
      relationOperations.length ||
      block.index % 100 === 0
    ) {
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
  }

  // Stage any nested child relations referenced by relevant administrative/categorized relations
  const nestedOps = [];
  const queue = [...neededNestedRelationIds].filter((id) => !stagedRelationIds.has(id));
  while (queue.length) {
    const childId = queue.pop();
    if (stagedRelationIds.has(childId)) continue;
    const child = deferredNestedRelations.get(childId);
    if (!child) continue;
    stagedRelationIds.add(childId);
    stagedRelationCount += 1;
    for (const m of child.members) {
      if (m.type === 'relation' && !stagedRelationIds.has(String(m.ref))) {
        queue.push(String(m.ref));
      }
    }
    nestedOps.push(stageOperation(
      GlobalOsmRelationStage,
      { jobId: job._id, relationId: child.relationId },
      {
        jobId: job._id,
        relationId: child.relationId,
        tags: child.tags,
        members: child.members,
        timestamp: child.timestamp,
        categoryKey: null,
        isAdministrativeBoundary: false,
        oversized: child.oversized,
      }
    ));
  }
  deferredNestedRelations.clear();
  if (nestedOps.length) await writeInBatches(GlobalOsmRelationStage, nestedOps);

  if (job.onProgress) {
    await job.onProgress({
      phase: 'DISCOVERY_COMPLETE',
      nodeCount,
      wayCount,
      relationCount,
      stagedWayCount,
      stagedRelationCount,
    });
  }

  await GlobalDatasetImport.updateOne(
    { _id: job._id, lockToken: job.lockToken },
    { $set: { phase: 'WAY_RESOLUTION', lastCompletedBlock: -1 } }
  );
  return { nodeCount, wayCount, relationCount, stagedWayCount, stagedRelationCount };
}

async function runWayResolutionPhase(filePath, job) {
  const [existingWays, stagedRelations] = await Promise.all([
    GlobalOsmWayStage.find({ jobId: job._id }).select('wayId').lean(),
    GlobalOsmRelationStage.find({ jobId: job._id }).select('members').lean(),
  ]);
  const candidateIds = new Set(existingWays.map((w) => w.wayId));
  const referencedIds = new Set();
  for (const rel of stagedRelations) {
    for (const m of rel.members || []) {
      if (m.type === 'way') referencedIds.add(String(m.ref));
    }
  }

  let stagedReferencedWays = 0;
  for await (const block of readOsmPbfBlocks(filePath)) {
    if (block.index <= job.lastCompletedBlock) continue;
    const operations = [];
    for (const element of block.elements) {
      if (element.type !== 'way') continue;
      const wayId = String(element.id);
      if (!candidateIds.has(wayId) && !referencedIds.has(wayId)) continue;
      if (!candidateIds.has(wayId)) stagedReferencedWays += 1;
      operations.push(stageOperation(
        GlobalOsmWayStage,
        { jobId: job._id, wayId },
        {
          jobId: job._id,
          wayId,
          refs: element.refs.map(String),
          tags: element.tags || {},
          categoryKey: categoryFromOsmTags(element.tags || {}) || null,
          timestamp: timestampDate(element.timestamp),
        }
      ));
    }
    if (operations.length) {
      await writeInBatches(GlobalOsmWayStage, operations);
      await recordBlock(job, 'WAY_RESOLUTION', block.index, {});
    } else if (block.index % 200 === 0) {
      await recordBlock(job, 'WAY_RESOLUTION', block.index, {});
    }
  }

  if (job.onProgress) {
    await job.onProgress({
      phase: 'WAY_RESOLUTION_COMPLETE',
      totalStagedWays: candidateIds.size + stagedReferencedWays,
    });
  }

  await GlobalDatasetImport.updateOne(
    { _id: job._id, lockToken: job.lockToken },
    { $set: { phase: 'NODE_RESOLUTION', lastCompletedBlock: -1 } }
  );
}

async function runNodeResolutionPhase(filePath, job) {
  const neededNodeIds = new Set();
  const wayCursor = GlobalOsmWayStage.find({ jobId: job._id, refs: { $ne: [] } })
    .select('refs')
    .lean()
    .cursor({ batchSize: 1000 });
  for await (const way of wayCursor) {
    for (const ref of way.refs || []) neededNodeIds.add(ref);
  }

  const nodeCoordMap = new Map();
  let overflowOperations = [];
  let spilledToMongo = 0;

  for await (const block of readOsmPbfBlocks(filePath)) {
    let sawNonNode = false;
    for (const element of block.elements) {
      if (element.type !== 'node') {
        sawNonNode = true;
        continue;
      }
      const nodeId = String(element.id);
      if (!neededNodeIds.has(nodeId)) continue;
      if (nodeCoordMap.size < MAX_IN_MEMORY_NODES) {
        nodeCoordMap.set(nodeId, [element.lon, element.lat]);
      } else {
        spilledToMongo += 1;
        overflowOperations.push(stageOperation(
          GlobalOsmNodeStage,
          { jobId: job._id, nodeId },
          {
            jobId: job._id,
            nodeId,
            longitude: element.lon,
            latitude: element.lat,
          }
        ));
        if (overflowOperations.length >= WRITE_BATCH_SIZE) {
          await writeInBatches(GlobalOsmNodeStage, overflowOperations);
          overflowOperations = [];
        }
      }
    }
    if (sawNonNode || (neededNodeIds.size > 0 && nodeCoordMap.size + spilledToMongo >= neededNodeIds.size)) {
      break;
    }
    if (block.index % 200 === 0) {
      await refreshImportLock(job);
    }
  }
  if (overflowOperations.length) {
    await writeInBatches(GlobalOsmNodeStage, overflowOperations);
  }

  if (job.onProgress) {
    await job.onProgress({
      phase: 'NODE_RESOLUTION_COMPLETE',
      neededNodes: neededNodeIds.size,
      inMemoryNodes: nodeCoordMap.size,
      spilledNodes: spilledToMongo,
    });
  }

  await GlobalDatasetImport.updateOne(
    { _id: job._id, lockToken: job.lockToken },
    { $set: { phase: 'GEOMETRY_BUILD', lastCompletedBlock: -1 } }
  );
  return nodeCoordMap;
}

async function getWayCoordinates(jobId, ways, nodeCoordMap = null) {
  const refs = [...new Set(ways.flatMap((way) => way.refs))];
  const nodeMap = new Map();
  const missingRefs = [];
  for (const ref of refs) {
    const inMem = nodeCoordMap?.get(ref);
    if (inMem) nodeMap.set(ref, inMem);
    else missingRefs.push(ref);
  }
  for (let offset = 0; offset < missingRefs.length; offset += NODE_LOOKUP_BATCH_SIZE) {
    const nodeIds = missingRefs.slice(offset, offset + NODE_LOOKUP_BATCH_SIZE);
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
  return new Map(ways.map((way) => {
    const coordinates = way.refs.map((ref) => nodeMap.get(ref));
    return [way.wayId, coordinates.every(Boolean) ? coordinates : null];
  }));
}

function isClosedRing(refs) {
  return refs.length >= 4 && refs[0] === refs[refs.length - 1];
}

async function buildWayGeometries(job, extractId, datasetVersion, nodeCoordMap = null) {
  const cursor = GlobalOsmWayStage.find({ jobId: job._id, refs: { $ne: [] } })
    .lean()
    .cursor({ batchSize: WAY_BUILD_BATCH_SIZE });
  const summary = {
    insertedPlaces: 0,
    updatedPlaces: 0,
    importedPlaces: 0,
    rejected: 0,
    geometryErrors: 0,
  };
  let wayBatch = [];
  let batchReferenceCount = 0;
  let processed = 0;
  const buildBatch = async (ways) => {
    if (!ways.length) return;
    const coordinatesByWay = await getWayCoordinates(job._id, ways, nodeCoordMap);
    const wayOperations = [];
    const placeOperations = [];
    const membershipOperations = [];
    const geometryOperations = [];

    for (const way of ways) {
      const coordinates = coordinatesByWay.get(way.wayId);
      if (!coordinates || coordinates.length < 2) {
        if (way.categoryKey) summary.rejected += 1;
        processed += 1;
        continue;
      }
      const lineGeometry = { type: 'LineString', coordinates };
      wayOperations.push(stageOperation(
        GlobalOsmWayStage,
        { _id: way._id },
        { geometry: lineGeometry }
      ));
      if (!way.categoryKey) {
        processed += 1;
        continue;
      }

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
        summary.importedPlaces += 1;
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
    }

    const result = await writeInBatches(GlobalOsmWayStage, wayOperations);
    const placeResult = await writeInBatches(GlobalPlace, placeOperations);
    await writeInBatches(GlobalPlaceDatasetMembership, membershipOperations);
    await writeInBatches(GlobalPlaceGeometry, geometryOperations);
    summary.insertedPlaces += placeResult.upserted;
    summary.updatedPlaces += placeResult.modified;
    await refreshImportLock(job);
    if (job.onProgress) {
      await job.onProgress({
        phase: 'GEOMETRY_BUILD',
        processedWays: processed,
        stagedWaysUpdated: result.modified,
      });
    }
  };

  for await (const way of cursor) {
    if (way.refs.length > MAX_WAY_NODE_REFS) {
      if (way.categoryKey) summary.rejected += 1;
      summary.geometryErrors += 1;
      processed += 1;
      continue;
    }
    if (wayBatch.length && (
      wayBatch.length >= WAY_BUILD_BATCH_SIZE ||
      batchReferenceCount + way.refs.length > MAX_WAY_REFS_PER_BATCH
    )) {
      await buildBatch(wayBatch);
      wayBatch = [];
      batchReferenceCount = 0;
    }
    wayBatch.push(way);
    batchReferenceCount += way.refs.length;
  }
  await buildBatch(wayBatch);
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

export function stitchRings(members, wayMap, nestedGeometries = new Map()) {
  const segments = [];
  for (const member of members) {
    if (member.type === 'node') continue;
    if (member.role && !['outer', 'inner'].includes(member.role)) continue;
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
      continue;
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
          segment.refs?.[segment.refs.length - 1] === tail ||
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

async function buildRelationGeometry(relation, jobId, context, depth = 0) {
  if (
    depth > MAX_RELATION_DEPTH ||
    context.active.has(relation.relationId) ||
    context.remainingMembers <= 0 ||
    relation.oversized ||
    !Array.isArray(relation.members) ||
    relation.members.length > MAX_RELATION_WAYS
  ) {
    return null;
  }
  const cached = context.cache.get(relation.relationId);
  if (cached) return cached;

  context.remainingMembers -= relation.members.length;
  context.active.add(relation.relationId);
  try {
    const wayIds = [...new Set(
      relation.members.filter((member) => member.type === 'way').map((member) => member.ref)
    )];
    const relationIds = [...new Set(
      relation.members.filter((member) => member.type === 'relation').map((member) => member.ref)
    )];
    if (wayIds.length + relationIds.length > MAX_RELATION_WAYS) return null;

    const ways = wayIds.length
      ? await GlobalOsmWayStage.find({
          jobId,
          wayId: { $in: wayIds },
          geometry: { $ne: null },
        })
        .select('wayId refs geometry')
        .lean()
      : [];
    const wayMap = new Map(ways.map((way) => [way.wayId, way]));
    const nestedGeometries = new Map();
    if (relationIds.length) {
      const nestedRelations = await GlobalOsmRelationStage.find({
        jobId,
        relationId: { $in: relationIds },
      }).lean();
      const nestedById = new Map(nestedRelations.map((child) => [child.relationId, child]));
      for (const relationId of relationIds) {
        const child = nestedById.get(relationId);
        if (!child) return null;
        const geometry = await buildRelationGeometry(child, jobId, context, depth + 1);
        if (!geometry) return null;
        nestedGeometries.set(relationId, geometry);
      }
    }

    const geometry = stitchRings(relation.members, wayMap, nestedGeometries);
    if (geometry) {
      if (context.cache.size >= 128) context.cache.delete(context.cache.keys().next().value);
      context.cache.set(relation.relationId, geometry);
    }
    return geometry;
  } finally {
    context.active.delete(relation.relationId);
  }
}

async function importRelations(job, extractId, datasetVersion) {
  const cursor = GlobalOsmRelationStage.find({
    jobId: job._id,
    $or: [{ isAdministrativeBoundary: true }, { categoryKey: { $ne: null } }],
  }).lean().cursor();
  const summary = {
    importedPlaces: 0,
    insertedPlaces: 0,
    updatedPlaces: 0,
    importedBoundaries: 0,
    rejected: 0,
    geometryErrors: 0,
  };
  let processed = 0;

  for await (const relation of cursor) {
    const geometry = await buildRelationGeometry(relation, job._id, {
      active: new Set(),
      cache: new Map(),
      remainingMembers: MAX_RELATION_WAYS,
    });
    if (!geometry) {
      summary.rejected += 1;
      summary.geometryErrors += 1;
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
      await GeographicRegion.bulkWrite([regionOperation({
        ...transformed.region,
        coverageExtractIds: [extractId],
      })]);
      summary.importedBoundaries += 1;
    } else if (transformed?.kind === 'place') {
      const result = await GlobalPlace.updateOne({
        source: transformed.place.source,
        sourceObjectType: transformed.place.sourceObjectType,
        sourceObjectId: transformed.place.sourceObjectId,
      }, { $set: transformed.place }, { upsert: true });
      await GlobalPlaceDatasetMembership.updateOne(
        {
          source: transformed.place.source,
          sourceObjectType: transformed.place.sourceObjectType,
          sourceObjectId: transformed.place.sourceObjectId,
          extractId,
          importId: job._id,
        },
        {
          $set: {
            datasetVersion,
            importId: job._id,
            categoryKey: transformed.place.categoryKey,
            hasAreaGeometry: Boolean(transformed.areaGeometry),
          },
        },
        { upsert: true }
      );
      const geometryOperation = areaGeometryOperation(transformed.place, transformed.areaGeometry, job);
      if (geometryOperation) await GlobalPlaceGeometry.bulkWrite([geometryOperation]);
      summary.importedPlaces += 1;
      summary.insertedPlaces += result.upsertedCount || 0;
      summary.updatedPlaces += result.modifiedCount || 0;
    }
    processed += 1;
    if (processed % 100 === 0) {
      await refreshImportLock(job);
      if (job.onProgress) await job.onProgress({ phase: 'RELATION_BUILD', processedRelations: processed });
    }
  }
  return summary;
}

async function associatePlacesWithBoundaries(extractId, importId, job) {
  const cursor = GeographicRegion.find({
    coverageExtractIds: extractId,
    boundaryStatus: 'IMPORTED',
    geometry: { $exists: true, $ne: null },
  })
    .select('regionId name regionType countryCode geometry')
    .lean()
    .cursor({ batchSize: WRITE_BATCH_SIZE });
  let processedRegions = 0;
  for await (const region of cursor) {
    const setFields = {};
    if (region.regionType === 'country') {
      setFields.country = region.name;
      if (region.countryCode) setFields.countryCode = region.countryCode;
    } else if (['state', 'province'].includes(region.regionType)) {
      setFields.stateOrProvince = region.name;
    } else if (['city', 'town', 'village', 'locality'].includes(region.regionType)) {
      setFields.city = region.name;
    }

    await GlobalPlace.updateMany(
      { location: { $geoWithin: { $geometry: region.geometry } } },
      {
        $addToSet: { regionIds: region.regionId },
        ...(Object.keys(setFields).length ? { $set: setFields } : {}),
      }
    );
    processedRegions += 1;
    if (processedRegions % 100 === 0) await refreshImportLock(job);
    if (job.onProgress && processedRegions % 100 === 0) {
      await job.onProgress({ phase: 'ADMIN_ASSOCIATION', processedRegions });
    }
  }
  if (job.onProgress) {
    await job.onProgress({ phase: 'ADMIN_ASSOCIATION', processedRegions, extractId, importId });
  }
}

async function reconcileStaleMemberships(extractId, importId) {
  const cursor = GlobalPlaceDatasetMembership.find({
    extractId,
    importId: { $ne: importId },
  }).lean().cursor();
  let batch = [];

  const reconcileBatch = async (staleBatch) => {
    if (!staleBatch.length) return;
    await GlobalPlaceDatasetMembership.deleteMany({
      _id: { $in: staleBatch.map((membership) => membership._id) },
    });
    const staleAreas = staleBatch.filter((membership) => membership.hasAreaGeometry);
    if (staleAreas.length) {
      await GlobalPlaceGeometry.deleteMany({
        $or: staleAreas.map((membership) => ({
          source: membership.source,
          sourceObjectType: membership.sourceObjectType,
          sourceObjectId: membership.sourceObjectId,
          datasetExtractId: membership.extractId,
          importId: membership.importId,
        })),
      });
    }
    const identities = staleBatch.map((membership) => ({
      source: membership.source,
      sourceObjectType: membership.sourceObjectType,
      sourceObjectId: membership.sourceObjectId,
    }));
    const remaining = await GlobalPlaceDatasetMembership.find({ $or: identities })
      .select('source sourceObjectType sourceObjectId hasAreaGeometry')
      .lean();
    const remainingKeys = new Set(remaining.map((membership) =>
      `${membership.source}:${membership.sourceObjectType}:${membership.sourceObjectId}`
    ));
    const removable = identities.filter((identity) =>
      !remainingKeys.has(`${identity.source}:${identity.sourceObjectType}:${identity.sourceObjectId}`)
    );
    if (removable.length) {
      await Promise.all([
        GlobalPlace.deleteMany({ $or: removable }),
        GlobalPlaceGeometry.deleteMany({ $or: removable }),
      ]);
    }
  };

  for await (const membership of cursor) {
    batch.push(membership);
    if (batch.length >= WRITE_BATCH_SIZE) {
      await reconcileBatch(batch);
      batch = [];
    }
  }
  await reconcileBatch(batch);
}

export async function importOsmPbfExtract({
  filePath,
  extractId,
  datasetVersion,
  fileSizeBytes,
  sourceUrl,
  datasetType = 'GEOFABRIK',
  sourceProvider = 'Geofabrik',
  sourceDatasetId = null,
  sourceDatasetVersion = null,
  sourceSnapshotDate = null,
  scope = 'MULTI_REGION',
  scopeRegionId = null,
  attribution = '© OpenStreetMap contributors',
  license = 'ODbL-1.0',
  expectedFileSha256 = null,
  onProgress,
}) {
  if (
    !filePath ||
    !extractId ||
    !datasetVersion ||
    !Number.isSafeInteger(fileSizeBytes) ||
    fileSizeBytes < 1 ||
    typeof sourceUrl !== 'string'
  ) {
    throw new TypeError('A PBF path, dataset ID, dataset version, HTTPS source URL, and positive file size are required.');
  }
  const parsedSourceUrl = new URL(sourceUrl);
  if (
    parsedSourceUrl.protocol !== 'https:' ||
    parsedSourceUrl.username ||
    parsedSourceUrl.password ||
    (parsedSourceUrl.port && parsedSourceUrl.port !== '443') ||
    !parsedSourceUrl.pathname.endsWith('.osm.pbf') ||
    !['GEOFABRIK', 'CUSTOM'].includes(datasetType) ||
    (datasetType === 'GEOFABRIK' && parsedSourceUrl.hostname !== 'download.geofabrik.de') ||
    typeof sourceProvider !== 'string' ||
    !sourceProvider.trim()
  ) {
    throw new Error('The PBF source metadata is invalid or does not match the registered dataset type.');
  }
  const fileInfo = await stat(filePath);
  if (!fileInfo.isFile() || fileInfo.size !== fileSizeBytes) {
    throw new Error('The local PBF file size does not match the import metadata.');
  }
  const validation = await validateOsmPbfExtract(filePath, { onProgress });
  const fileSha256 = await getFileSha256(filePath);
  if (expectedFileSha256 && expectedFileSha256 !== fileSha256) {
    throw new Error('The local PBF SHA-256 does not match the registered custom dataset.');
  }
  await Promise.all(IMPORT_MODELS.map((Model) => Model.createIndexes()));
  const jobKey = `${extractId}:${datasetVersion}:${fileSha256}`;
  const job = await GlobalDatasetImport.findOneAndUpdate(
    { jobKey },
    {
      $setOnInsert: {
        jobKey,
        extractId,
        source: sourceProvider,
        datasetType,
        sourceProvider,
        sourceDatasetId,
        sourceDatasetVersion,
        sourceSnapshotDate,
        scope,
        scopeRegionId,
        attribution,
        license,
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
    job.sourceUrl !== sourceUrl ||
    (job.datasetType && job.datasetType !== datasetType) ||
    (job.sourceProvider && job.sourceProvider !== sourceProvider)
  ) {
    throw new Error('The saved import checkpoint does not match the provided dataset metadata.');
  }
  if (job.status === 'COMPLETED') return { jobId: String(job._id), status: job.status, resumed: false };
  const resumed = job.status === 'FAILED' || job.phase !== 'DISCOVERY' || job.lastCompletedBlock >= 0;

  const lockToken = randomUUID();
  const now = new Date();
  const lockExpiresAt = new Date(now.getTime() + IMPORT_LOCK_MS);
  const coverageLock = await GlobalDatasetCoverage.findOneAndUpdate(
    {
      extractId,
      availableInCurrentIndex: true,
      $or: [
        { importLockExpiresAt: null },
        { importLockExpiresAt: { $lt: now } },
      ],
    },
    { $set: { importLockToken: lockToken, importLockExpiresAt: lockExpiresAt } },
    { new: true }
  );
  if (!coverageLock) {
    throw new Error(`Extract "${extractId}" is missing from the current index or is already being imported.`);
  }
  job.lockToken = lockToken;
  job.onProgress = onProgress;

  try {
    await GlobalDatasetImport.updateOne(
      { _id: job._id },
      {
        $set: {
          status: 'RUNNING',
          lockToken,
          lockExpiresAt,
          startedAt: job.startedAt || now,
          lastError: null,
        },
      }
    );
    if (onProgress) await onProgress({ phase: 'VALIDATED', ...validation });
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
    let nodeCoordMap = null;
    if (job.phase === 'NODE_RESOLUTION' || job.phase === 'GEOMETRY_BUILD') {
      nodeCoordMap = await runNodeResolutionPhase(filePath, job);
      job.phase = 'GEOMETRY_BUILD';
    }

    await GlobalDatasetImport.updateOne(
      { _id: job._id, lockToken },
      { $set: { phase: 'GEOMETRY_BUILD', lastCompletedBlock: -1 } }
    );
    const waySummary = await buildWayGeometries(job, extractId, datasetVersion, nodeCoordMap);
    if (nodeCoordMap) nodeCoordMap.clear();
    const relationSummary = await importRelations(job, extractId, datasetVersion);
    await associatePlacesWithBoundaries(extractId, job._id, job);
    await reconcileStaleMemberships(extractId, job._id);
    const categoryCounts = await GlobalPlaceDatasetMembership.aggregate([
      { $match: { extractId, importId: job._id } },
      { $group: { _id: '$categoryKey', count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);
    const categories = categoryCounts.map(({ _id }) => _id);
    const importedPlaceCount = await GlobalPlaceDatasetMembership.countDocuments({
      extractId,
      importId: job._id,
    });
    const completedAt = new Date();

    const completed = await GlobalDatasetImport.updateOne(
      { _id: job._id, lockToken },
      {
        $set: {
          status: 'COMPLETED',
          phase: 'COMPLETED',
          importedBoundaries: relationSummary.importedBoundaries,
          importedPlaceCount,
          acceptedWays: waySummary.importedPlaces,
          acceptedRelations: relationSummary.importedPlaces,
          geometryErrorCount: waySummary.geometryErrors + relationSummary.geometryErrors,
          categoryCounts: Object.fromEntries(categoryCounts.map(({ _id, count }) => [_id, count])),
          completedAt,
        },
        $inc: {
          insertedPlaces: waySummary.insertedPlaces + relationSummary.insertedPlaces,
          updatedPlaces: waySummary.updatedPlaces + relationSummary.updatedPlaces,
          rejectedElements: waySummary.rejected + relationSummary.rejected,
        },
      }
    );
    if (!completed.matchedCount) throw new Error('Global POI import lock was lost before finalization.');
    const coverageUpdated = await GlobalDatasetCoverage.updateOne(
      { extractId, importLockToken: lockToken },
      {
        $set: {
          importStatus: 'IMPORTED',
          lastSuccessfulImportId: job._id,
          latestImportedVersion: datasetVersion,
          importedAt: completedAt,
          processedElementCount: validation.nodes + validation.ways + validation.relations,
          rejectedGeometryCount: waySummary.geometryErrors + relationSummary.geometryErrors,
          availableCategories: categories,
          importedPlaceCount,
          importLockToken: null,
          importLockExpiresAt: null,
        },
      }
    );
    if (!coverageUpdated.matchedCount) {
      throw new Error('Global POI coverage lock was lost before finalization.');
    }
    await GlobalDatasetImport.updateOne(
      { _id: job._id, lockToken },
      { $set: { lockToken: null, lockExpiresAt: null } }
    );

    let cleanupWarning = null;
    try {
      await Promise.all([
        GlobalOsmNodeStage.deleteMany({ jobId: job._id }),
        GlobalOsmWayStage.deleteMany({ jobId: job._id }),
        GlobalOsmRelationStage.deleteMany({ jobId: job._id }),
      ]);
    } catch (cleanupError) {
      cleanupWarning = cleanupError.message;
      await GlobalDatasetImport.updateOne(
        { _id: job._id, status: 'COMPLETED' },
        { $set: { lastError: `Staging cleanup failed: ${cleanupError.message}` }, $inc: { errorCount: 1 } }
      );
    }
    return {
      jobId: String(job._id),
      status: 'COMPLETED',
      resumed,
      importedPlaceCount,
      importedBoundaries: relationSummary.importedBoundaries,
      rejectedElements: waySummary.rejected + relationSummary.rejected,
      categories,
      categoryCounts: Object.fromEntries(categoryCounts.map(({ _id, count }) => [_id, count])),
      validation,
      geometryErrors: waySummary.geometryErrors + relationSummary.geometryErrors,
      cleanupWarning,
    };
  } catch (error) {
    await GlobalDatasetImport.updateOne(
      { _id: job._id, lockToken },
      { $set: { status: 'FAILED', lastError: error.message, lockToken: null, lockExpiresAt: null } }
    );
    await GlobalDatasetCoverage.updateOne(
      { extractId, importLockToken: lockToken },
      {
        $set: {
          importStatus: coverageLock.lastSuccessfulImportId ? 'IMPORTED' : 'FAILED',
          importLockToken: null,
          importLockExpiresAt: null,
        },
      }
    );
    throw error;
  }
}

export default { importOsmPbfExtract };
