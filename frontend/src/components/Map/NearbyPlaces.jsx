import React from 'react';
import LocationResult from './LocationResult';

const NearbyPlaces = ({
  places = [],
  selectedPlaceId,
  onSelectPlace,
  userOrigin = null,
  travelMode = 'driving',
  routesByPlaceId = null,
}) => {
  if (!places || places.length === 0) return null;

  return (
    <div className="doera-map-places-grid">
      {places.map((place, idx) => (
        <LocationResult
          key={place.id || idx}
          place={place}
          index={idx + 1}
          isSelected={selectedPlaceId === place.id}
          onSelect={onSelectPlace}
          userOrigin={userOrigin}
          travelMode={travelMode}
          routeInfo={routesByPlaceId ? routesByPlaceId[place.id] || null : null}
        />
      ))}
    </div>
  );
};

export default NearbyPlaces;
