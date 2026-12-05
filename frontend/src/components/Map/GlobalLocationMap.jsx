import React, { useMemo } from 'react';
import LocationMap from './LocationMap';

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
      const address = place.address && typeof place.address === 'object'
        ? Object.values(place.address).filter(Boolean).join(', ')
        : '';
      return {
        id: place.id || `${place.source || 'global'}-${index}`,
        name: place.name,
        category: place.category,
        address: address || 'Address not provided by source',
        lat: place.lat,
        lng: place.lng,
        distanceKm: Number.isFinite(place.distanceMeters)
          ? `${(place.distanceMeters / 1000).toFixed(1)} km`
          : null,
        source: place.source,
        sourceUrl: place.sourceUrl,
        verificationStatus: place.verificationStatus,
      };
    });

  return places.length ? { places, showBusinessList: true } : null;
}

const GlobalLocationMap = ({ searchResult }) => {
  const locationData = useMemo(() => toLocationMapData(searchResult), [searchResult]);
  if (!locationData) return null;

  return <LocationMap locationData={locationData} userLocation={null} />;
};

export default GlobalLocationMap;
