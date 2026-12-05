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

export default { searchGlobalLocations };
