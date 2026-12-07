import React from 'react';
import { Navigation, Star, Phone, ExternalLink } from 'lucide-react';
import { buildExternalDirectionsUrls } from '../../services/routeNavigationService';

const LocationResult = ({
  place,
  index,
  isSelected,
  onSelect,
  userOrigin = null,
  travelMode = 'driving',
  routeInfo = null,
}) => {
  if (!place) return null;

  const hasValidCoords = Number.isFinite(Number(place.lat)) && Number.isFinite(Number(place.lng));
  const { googleMapsUrl: directionsUrl } = hasValidCoords
    ? buildExternalDirectionsUrls({
        origin: userOrigin,
        destination: { lat: Number(place.lat), lng: Number(place.lng) },
        mode: travelMode,
      })
    : { googleMapsUrl: null };
  const safeWebsite = place.website && /^https?:\/\//i.test(String(place.website).trim())
    ? String(place.website).trim()
    : null;

  return (
    <div
      className={`doera-place-card ${isSelected ? 'active' : ''}`}
      onClick={() => onSelect && onSelect(place)}
    >
      <div className="doera-place-top">
        <div className="doera-place-badge">
          {place.index || index || '★'}
        </div>
        <div className="doera-place-info">
          <h4 className="doera-place-name" title={place.name}>
            {place.name}
          </h4>
          {place.address && (
            <p className="doera-place-addr">
              {place.address}
            </p>
          )}
          {place.phone && (
            <p style={{ fontSize: '11px', color: '#FF7BD5', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <Phone size={11} aria-hidden="true" /> {place.phone}
            </p>
          )}
          {place.openingHours && (
            <p style={{ fontSize: '11px', color: '#D3C4D6', marginTop: '2px' }}>
              {place.openingHours}
            </p>
          )}
          {safeWebsite && (
            <p style={{ fontSize: '11px', marginTop: '2px' }}>
              <a
                href={safeWebsite}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: '#FF55BD', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                onClick={(e) => e.stopPropagation()}
              >
                <ExternalLink size={10} aria-hidden="true" /> Website
              </a>
            </p>
          )}
        </div>
      </div>

      <div className="doera-place-footer">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span
            style={{
              fontSize: '10px',
              fontWeight: 700,
              padding: '2px 6px',
              borderRadius: '4px',
              letterSpacing: '0.4px',
              textTransform: 'uppercase',
              background: 'rgba(16, 185, 129, 0.15)',
              color: '#34D399',
              border: '1px solid rgba(16, 185, 129, 0.35)',
            }}
          >
            {place.source || 'Public directory listing'}
          </span>

          {place.suitability && (
            <span
              style={{
                fontSize: '10px',
                fontWeight: 700,
                padding: '2px 6px',
                borderRadius: '4px',
                letterSpacing: '0.4px',
                background: place.suitability === 'HIGH' ? 'rgba(16, 185, 129, 0.2)' : 'rgba(245, 158, 11, 0.2)',
                color: place.suitability === 'HIGH' ? '#10B981' : '#F59E0B',
                border: `1px solid ${place.suitability === 'HIGH' ? 'rgba(16, 185, 129, 0.4)' : 'rgba(245, 158, 11, 0.4)'}`,
              }}
            >
              {place.suitability === 'HIGH' ? 'HIGH MATCH' : (place.suitability === 'MODERATE' ? 'MODERATE MATCH' : 'GENERAL SERVICE')}
            </span>
          )}

          {place.rating ? (
            <span style={{ color: '#FBBF24', display: 'flex', alignItems: 'center', gap: '3px', fontWeight: 600 }}>
              <Star size={12} fill="#FBBF24" aria-hidden="true" />
              {place.rating}
              {place.reviewsCount ? ` (${place.reviewsCount})` : ''}
            </span>
          ) : !place.hideMissingFields ? (
            <span style={{ color: '#887491', fontSize: '10.5px' }}>No rating from source</span>
          ) : null}

          {routeInfo?.status === 'success' && routeInfo.distanceLabel ? (
            <span className="doera-place-dist">
              {place.distanceKm ? `${place.distanceKm} straight-line · ` : ''}
              {routeInfo.distanceLabel} road
              {routeInfo.durationFormatted ? ` · ${routeInfo.durationFormatted}` : ''}
            </span>
          ) : place.distanceKm ? (
            <span className="doera-place-dist">
              {place.distanceKm} straight-line
            </span>
          ) : null}
        </div>

        {directionsUrl && (
          <a
            href={directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="doera-directions-link"
            onClick={(e) => e.stopPropagation()}
          >
            <Navigation size={12} aria-hidden="true" />
            Directions
          </a>
        )}
      </div>
    </div>
  );
};

export default LocationResult;
