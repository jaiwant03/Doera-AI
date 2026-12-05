import React, { useEffect, useRef, useState, useMemo } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './LocationMap.css';

import {
  MapPin,
  Maximize2,
  Minimize2,
  Sun,
  Moon,
  Compass,
  Navigation,
  Clock,
  Layers,
} from 'lucide-react';
import {
  createPlaceMarkerIcon,
  createWaypointIcon,
  createUserLocationIcon,
  buildPopupContent,
} from './MapMarker';
import { drawRouteOnMap } from './RouteVisualization';
import NearbyPlaces from './NearbyPlaces';

const TILE_URL = import.meta.env.VITE_MAP_TILE_URL || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION = import.meta.env.VITE_MAP_TILE_ATTRIBUTION ||
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
const DARK_TILE_URL = import.meta.env.VITE_MAP_DARK_TILE_URL ||
  'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
const DARK_TILE_ATTRIBUTION = import.meta.env.VITE_MAP_DARK_TILE_ATTRIBUTION ||
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';
const isValidCoordinate = (lat, lng) =>
  Number.isFinite(Number(lat)) &&
  Number.isFinite(Number(lng)) &&
  Number(lat) >= -90 &&
  Number(lat) <= 90 &&
  Number(lng) >= -180 &&
  Number(lng) <= 180;

const LocationMap = ({ locationData, userLocation, defaultTileMode = 'standard' }) => {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const tileLayerRef = useRef(null);
  const markersRef = useRef([]);
  const routeRef = useRef(null);

  const [tileMode, setTileMode] = useState(defaultTileMode); // 'standard' (default natural color) | 'dark'
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [selectedPlaceId, setSelectedPlaceId] = useState(null);

  const places = useMemo(() => {
    return Array.isArray(locationData?.places)
      ? locationData.places.filter((place) => isValidCoordinate(place?.lat, place?.lng))
      : [];
  }, [locationData]);

  const route = useMemo(() => {
    return locationData?.route || null;
  }, [locationData]);

  const routeCoordinates = useMemo(
    () => Array.isArray(route?.coordinates)
      ? route.coordinates.filter((coordinate) =>
          Array.isArray(coordinate) && isValidCoordinate(coordinate[0], coordinate[1]))
      : [],
    [route]
  );
  const hasRoute = routeCoordinates.length > 0;

  // Initialize Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return; // Prevent double init

    const map = L.map(mapContainerRef.current, {
      center: [20, 0],
      zoom: 2,
      zoomControl: false,
    });

    // Custom Luxury Zoom Control at top right
    L.control.zoom({ position: 'topright' }).addTo(map);

    mapInstanceRef.current = map;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    tileLayerRef.current?.remove();
    tileLayerRef.current = L.tileLayer(tileMode === 'dark' ? DARK_TILE_URL : TILE_URL, {
      maxZoom: 19,
      subdomains: tileMode === 'dark' ? 'abcd' : 'abc',
      attribution: tileMode === 'dark' ? DARK_TILE_ATTRIBUTION : TILE_ATTRIBUTION,
    }).addTo(map);
  }, [tileMode]);

  // Render Markers and Polyline
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    // Clear previous markers
    markersRef.current.forEach((m) => {
      try {
        map.removeLayer(m);
      } catch (_) {}
    });
    markersRef.current = [];

    // Clear previous route
    if (routeRef.current) {
      routeRef.current.remove();
      routeRef.current = null;
    }

    const bounds = [];

    const origin = locationData?.searchOrigin;
    const hasSearchOrigin = origin && isValidCoordinate(origin.lat, origin.lng);

    // 1. Draw Polyline Route if available
    if (hasRoute) {
      const drawn = drawRouteOnMap(map, routeCoordinates);
      routeRef.current = drawn;
      routeCoordinates.forEach((coord) => bounds.push(coord));
    }

    // 2. Draw Place / Waypoint Markers
    places.forEach((place, index) => {
      const isStart = place.category === 'START' || place.index === 'A';
      const isFinish = place.category === 'FINISH' || place.index === 'B';

      let icon;
      if (isStart) {
        icon = createWaypointIcon('A');
      } else if (isFinish) {
        icon = createWaypointIcon('B');
      } else {
        const markerIndex = place.index || index + 1;
        icon = createPlaceMarkerIcon(markerIndex, selectedPlaceId === place.id);
      }

      const marker = L.marker([place.lat, place.lng], { icon }).addTo(map);

      // Popup
      const popupHtml = buildPopupContent(place);
      marker.bindPopup(popupHtml, { maxWidth: 280, closeButton: false });

      marker.on('click', () => {
        setSelectedPlaceId(place.id);
      });

      marker._placeId = place.id;
      markersRef.current.push(marker);
      bounds.push([place.lat, place.lng]);
    });

    // Use the origin that produced this result set; do not mix it with a different
    // device location that may have changed since the search was run.
    if (hasSearchOrigin) {
      const userMarker = L.marker([Number(origin.lat), Number(origin.lng)], {
        icon: createUserLocationIcon(),
      }).addTo(map);
      userMarker.bindPopup(
        `<div class="doera-popup-card"><div class="doera-popup-title">Search origin</div><div class="doera-popup-address">${String(origin.label || 'Search origin').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])}</div></div>`,
        { closeButton: false }
      );
      markersRef.current.push(userMarker);
      bounds.push([Number(origin.lat), Number(origin.lng)]);
    } else if (userLocation && isValidCoordinate(userLocation.lat, userLocation.lng) && hasRoute) {
      const userMarker = L.marker([Number(userLocation.lat), Number(userLocation.lng)], {
        icon: createUserLocationIcon(),
      }).addTo(map);
      markersRef.current.push(userMarker);
      bounds.push([Number(userLocation.lat), Number(userLocation.lng)]);
    }

    const radiusKm = Number(locationData?.searchRadiusKm);
    if (hasSearchOrigin && Number.isFinite(radiusKm) && radiusKm > 0) {
      const radius = L.circle([Number(origin.lat), Number(origin.lng)], {
        radius: radiusKm * 1000,
        color: '#F12D98',
        weight: 1.5,
        fillColor: '#F12D98',
        fillOpacity: 0.08,
      }).addTo(map);
      markersRef.current.push(radius);
      bounds.push(radius.getBounds().getSouthWest(), radius.getBounds().getNorthEast());
    }
    const accuracyMeters = Number(origin?.accuracyMeters);
    if (hasSearchOrigin && Number.isFinite(accuracyMeters) && accuracyMeters > 0) {
      const accuracyCircle = L.circle([Number(origin.lat), Number(origin.lng)], {
        radius: accuracyMeters,
        color: '#3B82F6',
        weight: 1,
        fillColor: '#3B82F6',
        fillOpacity: 0.12,
      }).addTo(map);
      markersRef.current.push(accuracyCircle);
    }

    // Fit bounds automatically with padding
    if (bounds.length > 0) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    } else if (locationData?.center && isValidCoordinate(locationData.center.lat, locationData.center.lng)) {
      map.setView([Number(locationData.center.lat), Number(locationData.center.lng)], locationData.zoom || 12);
    }
  }, [places, hasRoute, route, routeCoordinates, userLocation, selectedPlaceId, locationData]);

  // Handle place selection from cards below
  const handleSelectPlace = (place) => {
    setSelectedPlaceId(place.id);
    const map = mapInstanceRef.current;
    if (!map || !isValidCoordinate(place.lat, place.lng)) return;

    map.flyTo([Number(place.lat), Number(place.lng)], Math.max(map.getZoom(), 14), {
      duration: 0.8,
    });

    const marker = markersRef.current.find((m) => m._placeId === place.id);
    if (marker) {
      marker.openPopup();
    }
  };

  // Recenter button
  const handleRecenter = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const bounds = places.map((p) => [Number(p.lat), Number(p.lng)]);
    if (locationData?.searchOrigin && isValidCoordinate(locationData.searchOrigin.lat, locationData.searchOrigin.lng)) {
      bounds.push([Number(locationData.searchOrigin.lat), Number(locationData.searchOrigin.lng)]);
    }
    const radiusKm = Number(locationData?.searchRadiusKm);
    if (
      locationData?.searchOrigin &&
      isValidCoordinate(locationData.searchOrigin.lat, locationData.searchOrigin.lng) &&
      Number.isFinite(radiusKm) &&
      radiusKm > 0
    ) {
      const radiusBounds = L.circle(
        [Number(locationData.searchOrigin.lat), Number(locationData.searchOrigin.lng)],
        { radius: radiusKm * 1000 }
      ).getBounds();
      bounds.push(radiusBounds.getSouthWest(), radiusBounds.getNorthEast());
    }
    if (bounds.length > 0) {
      map.fitBounds(bounds, { padding: [40, 40] });
    }
  };

  const mapTitle = hasRoute
    ? `Route: ${route.originName || 'Origin'} ➔ ${route.destinationName || 'Destination'}`
    : `${places.length} Location Result${places.length === 1 ? '' : 's'} Found`;
  const searchRadiusKm = Number(locationData?.searchRadiusKm);
  const originDetails = locationData?.searchOrigin
    ? [
        locationData.searchOrigin.label,
        locationData.searchOrigin.precision === 'precise' ? 'precise origin' : 'approximate origin',
        Number.isFinite(searchRadiusKm) && searchRadiusKm > 0 ? `${searchRadiusKm} km radius` : null,
      ].filter(Boolean).join(' · ')
    : null;

  return (
    <div className={`doera-map-container ${tileMode === 'dark' ? 'theme-dark' : 'theme-light'} ${isFullscreen ? 'fullscreen' : ''}`}>
      {/* Header Controls */}
      <div className="doera-map-header">
        <div className="doera-map-title-wrap">
          <span className="doera-map-badge">
            <MapPin size={12} aria-hidden="true" />
            {hasRoute ? 'Live Route' : 'Geographic Map'}
          </span>
          <h4 className="doera-map-title" title={mapTitle}>
            {mapTitle}
          </h4>
          {originDetails && (
            <div className="doera-map-title" style={{ fontSize: '10px', opacity: 0.75 }} title={originDetails}>
              {originDetails}
            </div>
          )}
        </div>

        <div className="doera-map-controls">
          <button
            type="button"
            className="doera-map-btn"
            onClick={() => setTileMode((prev) => (prev === 'dark' ? 'standard' : 'dark'))}
            title={tileMode === 'dark' ? 'Switch to Standard OpenStreetMap' : 'Switch to Dark Luxury Map'}
          >
            {tileMode === 'dark' ? <Sun size={13} aria-hidden="true" /> : <Moon size={13} aria-hidden="true" />}
            <span style={{ fontSize: '11px' }}>{tileMode === 'dark' ? 'Light' : 'Dark'}</span>
          </button>

          <button
            type="button"
            className="doera-map-btn"
            onClick={handleRecenter}
            title="Recenter Map View"
          >
            <Compass size={13} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="doera-map-btn"
            onClick={() => {
              setIsFullscreen((prev) => !prev);
              setTimeout(() => {
                mapInstanceRef.current?.invalidateSize();
              }, 250);
            }}
            title={isFullscreen ? 'Exit Fullscreen' : 'Expand Fullscreen'}
          >
            {isFullscreen ? <Minimize2 size={13} aria-hidden="true" /> : <Maximize2 size={13} aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* Route Overview Stat Banner */}
      {hasRoute && (
        <div className="doera-route-banner">
          <div className="doera-route-stat">
            <Navigation size={14} color="#F12D98" />
            <span>{route.distanceKm} km</span> Total Road Distance
          </div>
          <div className="doera-route-stat">
            <Clock size={14} color="#9C52E8" />
            <span>{route.durationFormatted}</span> Driving Time
          </div>
          <div style={{ fontSize: '11px', color: '#A795B1' }}>
            Routing Engine: Open Source Routing Machine (OSRM)
          </div>
        </div>
      )}

      {/* Leaflet Map Viewport */}
      <div ref={mapContainerRef} className="doera-map-viewport" />

      {/* Places Cards Grid beneath map (Rendered when business list presentation is enabled) */}
      {places.length > 0 && !hasRoute && locationData?.showBusinessList !== false && (
        <NearbyPlaces
          places={places}
          selectedPlaceId={selectedPlaceId}
          onSelectPlace={handleSelectPlace}
        />
      )}
    </div>
  );
};

export default LocationMap;
