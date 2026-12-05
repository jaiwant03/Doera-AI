import api from './api';

export async function searchGlobalLocations(query, options = {}) {
  const { coordinates, page, pageSize } = options;
  const { data } = await api.post('/global-location/search', {
    query,
    coordinates,
    page,
    pageSize,
  });
  return data;
}

export async function searchLiveGlobalLocations(query, options = {}) {
  const { coordinates, page, pageSize } = options;
  const { data } = await api.post('/global-location/live-search', {
    query,
    coordinates,
    page,
    pageSize,
  });
  return data;
}

export default { searchGlobalLocations, searchLiveGlobalLocations };
