import { createReadStream } from 'node:fs';
import { readOsmPbf } from '@osmix/pbf';

const SUPPORTED_REQUIRED_FEATURES = new Set(['OsmSchema-V0.6', 'DenseNodes', 'HistoricalInformation']);
const MEMBER_TYPES = ['node', 'way', 'relation'];

function decodeStringTable(stringTable) {
  const decoder = new TextDecoder();
  return stringTable.map((value) => decoder.decode(value));
}

function decodeTags(keys = [], values = [], stringTable) {
  if (keys.length !== values.length) {
    throw new Error('Malformed OSM PBF element: tag key/value counts do not match.');
  }
  const tags = {};
  for (let index = 0; index < keys.length; index += 1) {
    const key = stringTable[keys[index]];
    const value = stringTable[values[index]];
    if (key === undefined || value === undefined) {
      throw new Error('Malformed OSM PBF element: tag references an unknown string.');
    }
    if (key) tags[key] = value;
  }
  return tags;
}

function decodeTimestamp(info, dateGranularity) {
  if (!Number.isFinite(info?.timestamp)) return null;
  const date = new Date(info.timestamp * dateGranularity);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function decodeDenseTimestamp(timestamp, dateGranularity) {
  if (!Number.isFinite(timestamp) || !Number.isFinite(dateGranularity) || dateGranularity <= 0) return null;
  const date = new Date(timestamp * dateGranularity);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function decodeDenseNodes(dense, stringTable, settings) {
  if (
    dense.lat.length !== dense.id.length ||
    dense.lon.length !== dense.id.length ||
    (dense.denseinfo?.timestamp && dense.denseinfo.timestamp.length !== dense.id.length)
  ) {
    throw new Error('Malformed OSM PBF dense-node fields have different lengths.');
  }
  const elements = [];
  let id = 0;
  let latitude = 0;
  let longitude = 0;
  let timestamp = 0;
  let tagIndex = 0;
  const keyValues = dense.keys_vals || [];

  for (let index = 0; index < dense.id.length; index += 1) {
    id += dense.id[index];
    latitude += dense.lat[index];
    longitude += dense.lon[index];

    const tags = {};
    while (tagIndex < keyValues.length && keyValues[tagIndex] !== 0) {
      const key = stringTable[keyValues[tagIndex]];
      const value = stringTable[keyValues[tagIndex + 1]];
      if (key === undefined || value === undefined || tagIndex + 1 >= keyValues.length) {
        throw new Error('Malformed OSM PBF dense-node tag list.');
      }
      tags[key] = value;
      tagIndex += 2;
    }
    if (keyValues.length > 0) {
      if (keyValues[tagIndex] !== 0) {
        throw new Error('Malformed OSM PBF dense-node tag list is missing a node separator.');
      }
      tagIndex += 1;
    }

    if (dense.denseinfo?.timestamp) timestamp += dense.denseinfo.timestamp[index] || 0;
    const parsedTimestamp = dense.denseinfo?.timestamp
      ? decodeDenseTimestamp(timestamp, settings.dateGranularity)
      : null;

    elements.push({
      type: 'node',
      id: String(id),
      lon: settings.lon_offset + ((longitude * settings.granularity) / 1e9),
      lat: settings.lat_offset + ((latitude * settings.granularity) / 1e9),
      tags,
      timestamp: parsedTimestamp,
    });
  }

  if (tagIndex !== keyValues.length) {
    throw new Error('Malformed OSM PBF dense-node tag list has trailing entries.');
  }
  return elements;
}

export function decodeOsmPbfBlock(block) {
  if (!block || !Array.isArray(block.primitivegroup) || !Array.isArray(block.stringtable)) {
    throw new TypeError('Expected an OSM PBF primitive block.');
  }

  const stringTable = decodeStringTable(block.stringtable);
  const settings = {
    granularity: block.granularity ?? 100,
    dateGranularity: block.date_granularity ?? 1000,
    lat_offset: block.lat_offset ?? 0,
    lon_offset: block.lon_offset ?? 0,
  };
  if (!Number.isFinite(settings.granularity) || settings.granularity <= 0) {
    throw new Error('OSM PBF block has an invalid coordinate granularity.');
  }
  if (!Number.isFinite(settings.dateGranularity) || settings.dateGranularity <= 0) {
    throw new Error('OSM PBF block has an invalid timestamp granularity.');
  }
  if (!Number.isFinite(settings.lat_offset) || !Number.isFinite(settings.lon_offset)) {
    throw new Error('OSM PBF block has an invalid coordinate offset.');
  }

  const elements = [];
  for (const group of block.primitivegroup) {
    for (const node of group.nodes || []) {
      elements.push({
        type: 'node',
        id: String(node.id),
        lon: settings.lon_offset + ((node.lon * settings.granularity) / 1e9),
        lat: settings.lat_offset + ((node.lat * settings.granularity) / 1e9),
        tags: decodeTags(node.keys, node.vals, stringTable),
        timestamp: decodeTimestamp(node.info, settings.dateGranularity),
      });
    }

    if (group.dense) {
      elements.push(...decodeDenseNodes(group.dense, stringTable, settings));
    }

    for (const way of group.ways || []) {
      let ref = 0;
      const refs = way.refs.map((delta) => {
        ref += delta;
        return String(ref);
      });
      elements.push({
        type: 'way',
        id: String(way.id),
        refs,
        tags: decodeTags(way.keys, way.vals, stringTable),
        timestamp: decodeTimestamp(way.info, settings.dateGranularity),
      });
    }

    for (const relation of group.relations || []) {
      if (
        relation.memids.length !== relation.roles_sid.length ||
        relation.memids.length !== relation.types.length
      ) {
        throw new Error('Malformed OSM PBF relation: member fields have different lengths.');
      }
      let ref = 0;
      const members = relation.memids.map((delta, index) => {
        ref += delta;
        const type = MEMBER_TYPES[relation.types[index]];
        const role = stringTable[relation.roles_sid[index]];
        if (!type || role === undefined) {
          throw new Error('Malformed OSM PBF relation member.');
        }
        return { type, ref: String(ref), role };
      });
      elements.push({
        type: 'relation',
        id: String(relation.id),
        members,
        tags: decodeTags(relation.keys, relation.vals, stringTable),
        timestamp: decodeTimestamp(relation.info, settings.dateGranularity),
      });
    }
  }

  return elements;
}

export async function openOsmPbf(filePath) {
  const input = createReadStream(filePath);
  try {
    const { header, blocks } = await readOsmPbf(input);
    const unsupported = (header.required_features || []).filter(
      (feature) => !SUPPORTED_REQUIRED_FEATURES.has(feature)
    );
    if (unsupported.length) {
      throw new Error(`Unsupported required OSM PBF features: ${unsupported.join(', ')}.`);
    }

    async function* decodedBlocks() {
      try {
        let blockIndex = 0;
        for await (const block of blocks) {
          yield { index: blockIndex, elements: decodeOsmPbfBlock(block) };
          blockIndex += 1;
        }
      } finally {
        input.destroy();
      }
    }

    return { header, blocks: decodedBlocks() };
  } catch (error) {
    input.destroy();
    throw error;
  }
}

export async function* readOsmPbfBlocks(filePath) {
  const { blocks } = await openOsmPbf(filePath);
  yield* blocks;
}
