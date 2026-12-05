export function validateCoordinates(lat, lng) {
  const latNum = typeof lat === 'number' ? lat : Number(lat);
  const lngNum = typeof lng === 'number' ? lng : Number(lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
    return { valid: false, lat: null, lng: null };
  }
  if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) {
    return { valid: false, lat: null, lng: null };
  }
  return { valid: true, lat: latNum, lng: lngNum };
}

export function haversineDistance(lat1, lon1, lat2, lon2) {
  const origin = validateCoordinates(lat1, lon1);
  const destination = validateCoordinates(lat2, lon2);
  if (!origin.valid || !destination.valid) return null;
  const earthRadiusKm = 6371;
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const dLat = toRadians(destination.lat - origin.lat);
  const dLng = toRadians(destination.lng - origin.lng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(origin.lat)) * Math.cos(toRadians(destination.lat)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusKm * c;
}

export function formatDistance(distanceKm) {
  if (!Number.isFinite(distanceKm)) return null;
  if (distanceKm < 1) {
    return { metres: Math.round(distanceKm * 1000), label: `${Math.round(distanceKm * 1000)} m` };
  }
  return { metres: Math.round(distanceKm * 1000), label: `${distanceKm.toFixed(1)} km` };
}

export default { validateCoordinates, haversineDistance, formatDistance };
