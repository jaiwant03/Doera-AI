import React, { useMemo } from 'react';
import LocationMap from './LocationMap';

const MISSING_PLACEHOLDER_PATTERN =
  /^(?:not\s+available(?:\s+in\s+source\s+data)?|unknown|n\/?a|null|undefined|none|nil|no\s+information\s+available|no\s+rating\s+from\s+source|rating\s+not\s+verified|address\s+not\s+provided\s+by\s+source|-)$/i;

function cleanOptionalField(value) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  if (!trimmed || MISSING_PLACEHOLDER_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function toLocationMapData(searchResult) {
  if (searchResult?.status !== 'OK' || !Array.isArray(searchResult.results)) return null;

  const places = searchResult.results
    .filter((place) =>
      Number.isFinite(place?.lat) &&
      place.lat >= -90 &&
      place.lat <= 90 &&
      Number.isFinite(place?.lng) &&
      place.lng >= -180 &&
      place.lng <= 180
    )
    .map((place, index) => {
      const rawAddress = typeof place.address === 'string'
        ? place.address
        : place.address && typeof place.address === 'object'
          ? (place.address.formatted || Object.values(place.address).filter(Boolean).join(', '))
          : '';
      return {
        id: place.id || `${place.source || 'global'}-${index}`,
        name: cleanOptionalField(place.name),
        category: cleanOptionalField(place.category),
        address: cleanOptionalField(rawAddress),
        lat: place.lat,
        lng: place.lng,
        distanceKm: Number.isFinite(place.distanceMeters)
          ? `${(place.distanceMeters / 1000).toFixed(1)} km`
          : null,
        phone: cleanOptionalField(place.phone),
        website: cleanOptionalField(place.website),
        openingHours: cleanOptionalField(place.openingHours),
        rating: cleanOptionalField(place.rating),
        hideMissingFields: true,
        source: cleanOptionalField(place.source),
        sourceUrl: place.sourceUrl || null,
        verificationStatus: place.verificationStatus,
      };
    })
    .filter((place) => Boolean(place.name));

  return places.length ? { places, showBusinessList: true } : null;
}

const GlobalLocationMap = ({ searchResult, userLocation = null }) => {
  const locationData = useMemo(() => toLocationMapData(searchResult), [searchResult]);
  if (!locationData) return null;

  return <LocationMap locationData={locationData} userLocation={userLocation} />;
};

export default GlobalLocationMap;
