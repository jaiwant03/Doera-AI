import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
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
  LocateFixed,
  Car,
  Footprints,
  Bike,
  X,
  Loader2,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import {
  createPlaceMarkerIcon,
  createWaypointIcon,
  createUserLocationIcon,
  buildPopupContent,
} from './MapMarker';
import { drawRouteOnMap } from './RouteVisualization';
import NearbyPlaces from './NearbyPlaces';
import {
  TRAVEL_MODES,
  isValidCoordinate,
  fetchRoadRoute,
  buildExternalDirectionsUrls,
} from '../../services/routeNavigationService';

const TILE_URL = import.meta.env.VITE_MAP_TILE_URL || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION = import.meta.env.VITE_MAP_TILE_ATTRIBUTION ||
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
const DARK_TILE_URL = import.meta.env.VITE_MAP_DARK_TILE_URL ||
  'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
const DARK_TILE_ATTRIBUTION = import.meta.env.VITE_MAP_DARK_TILE_ATTRIBUTION ||
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';

const INITIAL_ROUTE_STATE = {
  status: 'idle',
  destinationId: null,
  destinationName: null,
  mode: 'driving',
  coordinates: [],
  distanceLabel: null,
  durationFormatted: null,
  errorMessage: null,
};

const MODE_ICON_MAP = {
  driving: Car,
  walking: Footprints,
  cycling: Bike,
};

function getInitialDeviceLocation(userLocation) {
  const isDeviceSource =
    userLocation?.source === 'browser_geolocation' ||
    userLocation?.source === 'device_location';
  if (isDeviceSource && isValidCoordinate(userLocation?.lat, userLocation?.lng)) {
    return {
      status: 'granted',
      lat: Number(userLocation.lat),
      lng: Number(userLocation.lng),
      accuracy: Number.isFinite(Number(userLocation.accuracy)) ? Number(userLocation.accuracy) : null,
      error: null,
    };
  }
  if (userLocation?.denied || userLocation?.source === 'denied') {
    return {
      status: 'denied',
      lat: null,
      lng: null,
      accuracy: null,
      error: 'Location permission was denied. Enable browser location access to calculate routes from your position.',
    };
  }
  return {
    status: 'idle',
    lat: null,
    lng: null,
    accuracy: null,
    error: null,
  };
}

const LocationMap = ({ locationData, userLocation, defaultTileMode = 'standard' }) => {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const tileLayerRef = useRef(null);
  const markersRef = useRef([]);
  const routeRef = useRef(null);
  const routeAbortRef = useRef(null);
  const routeRequestIdRef = useRef(0);

  const [tileMode, setTileMode] = useState(defaultTileMode);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [selectedPlaceId, setSelectedPlaceId] = useState(null);
  const [travelMode, setTravelMode] = useState('driving');
  const [deviceLocation, setDeviceLocation] = useState(() => getInitialDeviceLocation(userLocation));
  const [routeState, setRouteState] = useState(INITIAL_ROUTE_STATE);

  // Sync deviceLocation when parent updates genuine browser GPS coordinates
  useEffect(() => {
    const isDeviceSource =
      userLocation?.source === 'browser_geolocation' ||
      userLocation?.source === 'device_location';
    if (isDeviceSource && isValidCoordinate(userLocation?.lat, userLocation?.lng)) {
      setDeviceLocation({
        status: 'granted',
        lat: Number(userLocation.lat),
        lng: Number(userLocation.lng),
        accuracy: Number.isFinite(Number(userLocation.accuracy)) ? Number(userLocation.accuracy) : null,
        error: null,
      });
    } else if (userLocation?.denied || userLocation?.source === 'denied') {
      setDeviceLocation((prev) => ({
        ...prev,
        status: 'denied',
        lat: null,
        lng: null,
        error: 'Location permission was denied. Destination markers remain available.',
      }));
    }
  }, [userLocation]);

  const places = useMemo(() => {
    return Array.isArray(locationData?.places)
      ? locationData.places.filter((place) => isValidCoordinate(place?.lat, place?.lng))
      : [];
  }, [locationData]);

  const selectedPlace = useMemo(
    () => places.find((p) => p.id === selectedPlaceId) || null,
    [places, selectedPlaceId]
  );

  const backendRoute = useMemo(() => {
    return locationData?.route || null;
  }, [locationData]);

  const backendRouteCoordinates = useMemo(
    () =>
      Array.isArray(backendRoute?.coordinates)
        ? backendRoute.coordinates.filter(
            (coordinate) =>
              Array.isArray(coordinate) && isValidCoordinate(coordinate[0], coordinate[1])
          )
        : [],
    [backendRoute]
  );
  const hasBackendRoute = backendRouteCoordinates.length > 0;
  const hasInteractiveRoute =
    routeState.status === 'success' && Array.isArray(routeState.coordinates) && routeState.coordinates.length > 1;
  const activeRouteCoordinates = hasInteractiveRoute ? routeState.coordinates : backendRouteCoordinates;
  const hasRoute = activeRouteCoordinates.length > 0;

  // Request actual browser device geolocation (never fabricates fallback coordinates)
  const requestDeviceLocation = useCallback(() => {
    if (typeof window === 'undefined' || !navigator?.geolocation) {
      const errState = {
        status: 'unavailable',
        lat: null,
        lng: null,
        accuracy: null,
        error: 'Browser geolocation is unavailable in this environment or non-HTTPS context.',
      };
      setDeviceLocation(errState);
      return Promise.resolve(errState);
    }

    setDeviceLocation((prev) => ({ ...prev, status: 'requesting', error: null }));

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos?.coords?.latitude;
          const lng = pos?.coords?.longitude;
          const accuracy = Number.isFinite(Number(pos?.coords?.accuracy))
            ? Number(pos.coords.accuracy)
            : null;
          if (!isValidCoordinate(lat, lng)) {
            const invalidState = {
              status: 'unavailable',
              lat: null,
              lng: null,
              accuracy: null,
              error: 'Device returned invalid coordinates.',
            };
            setDeviceLocation(invalidState);
            resolve(invalidState);
            return;
          }
          const grantedState = {
            status: 'granted',
            lat: Number(lat),
            lng: Number(lng),
            accuracy,
            error: null,
          };
          setDeviceLocation(grantedState);
          resolve(grantedState);
        },
        (err) => {
          let status = 'unavailable';
          let errorMsg = 'Unable to determine your current location.';
          if (err?.code === 1) {
            status = 'denied';
            errorMsg = 'Location permission denied. Destination markers remain interactive; enable location access for live routing.';
          } else if (err?.code === 3) {
            status = 'timeout';
            errorMsg = 'Location request timed out. Try recentering or use external Directions.';
          }
          const failState = { status, lat: null, lng: null, accuracy: null, error: errorMsg };
          setDeviceLocation(failState);
          resolve(failState);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      );
    });
  }, []);

  // Cancel in-flight route request on unmount
  useEffect(() => {
    return () => {
      routeAbortRef.current?.abort();
    };
  }, []);

  // Calculate OSRM road route from actual device location to selected destination
  const calculateRoute = useCallback(
    async (place, mode = travelMode) => {
      if (!place || !isValidCoordinate(place.lat, place.lng)) return;

      routeAbortRef.current?.abort();
      const controller = new AbortController();
      routeAbortRef.current = controller;
      const reqId = ++routeRequestIdRef.current;

      setRouteState({
        status: 'loading',
        destinationId: place.id,
        destinationName: place.name,
        mode,
        coordinates: [],
        distanceLabel: null,
        durationFormatted: null,
        errorMessage: null,
      });

      let origin =
        deviceLocation.status === 'granted' && isValidCoordinate(deviceLocation.lat, deviceLocation.lng)
          ? { lat: deviceLocation.lat, lng: deviceLocation.lng }
          : null;

      if (!origin) {
        const locResult = await requestDeviceLocation();
        if (reqId !== routeRequestIdRef.current || controller.signal.aborted) return;
        if (locResult.status === 'granted' && isValidCoordinate(locResult.lat, locResult.lng)) {
          origin = { lat: locResult.lat, lng: locResult.lng };
        } else {
          setRouteState({
            status: 'error',
            destinationId: place.id,
            destinationName: place.name,
            mode,
            coordinates: [],
            distanceLabel: null,
            durationFormatted: null,
            errorMessage: locResult.error || 'Current location unavailable. Use external Directions below.',
          });
          return;
        }
      }

      try {
        const result = await fetchRoadRoute({
          origin,
          destination: { lat: Number(place.lat), lng: Number(place.lng) },
          mode,
          signal: controller.signal,
        });
        if (reqId !== routeRequestIdRef.current) return;
        setRouteState({
          status: 'success',
          destinationId: place.id,
          destinationName: place.name,
          mode: result.mode,
          coordinates: result.coordinates,
          distanceLabel: result.distanceLabel,
          durationFormatted: result.durationFormatted,
          errorMessage: null,
        });
      } catch (err) {
        if (reqId !== routeRequestIdRef.current || err?.code === 'ABORTED' || err?.name === 'AbortError') {
          return;
        }
        setRouteState({
          status: 'error',
          destinationId: place.id,
          destinationName: place.name,
          mode,
          coordinates: [],
          distanceLabel: null,
          durationFormatted: null,
          errorMessage: err?.message || 'Unable to calculate road route. Use external Directions below.',
        });
      }
    },
    [deviceLocation.status, deviceLocation.lat, deviceLocation.lng, travelMode, requestDeviceLocation]
  );

  // Initialize Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [20, 0],
      zoom: 2,
      zoomControl: false,
    });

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

  const handleSelectPlace = useCallback(
    (place) => {
      if (!place) return;
      setSelectedPlaceId(place.id);
      if (!hasBackendRoute) {
        calculateRoute(place, travelMode);
      }
      const marker = markersRef.current.find((m) => m._placeId === place.id);
      if (marker) {
        marker.openPopup();
      }
    },
    [calculateRoute, travelMode, hasBackendRoute]
  );

  const handleSelectMode = useCallback(
    (nextMode) => {
      setTravelMode(nextMode);
      if (selectedPlace && !hasBackendRoute) {
        calculateRoute(selectedPlace, nextMode);
      }
    },
    [selectedPlace, calculateRoute, hasBackendRoute]
  );

  const handleClearRoute = useCallback(() => {
    routeAbortRef.current?.abort();
    routeRequestIdRef.current += 1;
    setSelectedPlaceId(null);
    setRouteState(INITIAL_ROUTE_STATE);
  }, []);

  // Render Markers, Current Device Location, Accuracy Circle, and Route Polyline
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    markersRef.current.forEach((m) => {
      try {
        map.removeLayer(m);
      } catch (_) {}
    });
    markersRef.current = [];

    if (routeRef.current) {
      routeRef.current.remove();
      routeRef.current = null;
    }

    const bounds = [];
    const hasDeviceOrigin =
      deviceLocation.status === 'granted' && isValidCoordinate(deviceLocation.lat, deviceLocation.lng);
    const origin = locationData?.searchOrigin;
    const hasSearchOrigin = origin && isValidCoordinate(origin.lat, origin.lng);

    // 1. Draw Route Polyline (interactive OSRM route or backend route)
    if (hasRoute) {
      const drawn = drawRouteOnMap(map, activeRouteCoordinates);
      routeRef.current = drawn;
      activeRouteCoordinates.forEach((coord) => bounds.push(coord));
    }

    // 2. Draw Destination / Waypoint Markers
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
      const popupHtml = buildPopupContent(place, hasDeviceOrigin ? { lat: deviceLocation.lat, lng: deviceLocation.lng } : null);
      marker.bindPopup(popupHtml, { maxWidth: 280, closeButton: false });

      marker.on('click', () => {
        setSelectedPlaceId(place.id);
        if (!hasBackendRoute) {
          calculateRoute(place, travelMode);
        }
      });

      marker._placeId = place.id;
      markersRef.current.push(marker);
      bounds.push([place.lat, place.lng]);
    });

    // 3. Draw Blue Current Device Location Marker & Accuracy Circle when granted
    if (hasDeviceOrigin) {
      const deviceMarker = L.marker([deviceLocation.lat, deviceLocation.lng], {
        icon: createUserLocationIcon(),
        zIndexOffset: 500,
      }).addTo(map);
      const accText = Number.isFinite(deviceLocation.accuracy)
        ? `Accuracy: ±${Math.round(deviceLocation.accuracy)} m`
        : 'Browser device location';
      deviceMarker.bindPopup(
        `<div class="doera-popup-card"><div class="doera-popup-title">My Current Location</div><div class="doera-popup-address">${accText}</div></div>`,
        { closeButton: false }
      );
      markersRef.current.push(deviceMarker);
      bounds.push([deviceLocation.lat, deviceLocation.lng]);

      if (Number.isFinite(deviceLocation.accuracy) && deviceLocation.accuracy > 0) {
        const accuracyCircle = L.circle([deviceLocation.lat, deviceLocation.lng], {
          radius: deviceLocation.accuracy,
          color: '#3B82F6',
          weight: 1.5,
          fillColor: '#3B82F6',
          fillOpacity: 0.12,
        }).addTo(map);
        markersRef.current.push(accuracyCircle);
      }
    } else if (hasSearchOrigin) {
      const originMarker = L.marker([Number(origin.lat), Number(origin.lng)], {
        icon: createUserLocationIcon(),
      }).addTo(map);
      originMarker.bindPopup(
        `<div class="doera-popup-card"><div class="doera-popup-title">Search origin</div><div class="doera-popup-address">${String(origin.label || 'Search origin').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])}</div></div>`,
        { closeButton: false }
      );
      markersRef.current.push(originMarker);
      bounds.push([Number(origin.lat), Number(origin.lng)]);
    }

    const radiusKm = Number(locationData?.searchRadiusKm);
    if (!hasInteractiveRoute && hasSearchOrigin && Number.isFinite(radiusKm) && radiusKm > 0) {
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

    // Fit map bounds to show route/origin/destination with padding
    if (hasInteractiveRoute && hasDeviceOrigin && selectedPlace) {
      const routeBounds = [
        [deviceLocation.lat, deviceLocation.lng],
        [Number(selectedPlace.lat), Number(selectedPlace.lng)],
        ...routeState.coordinates,
      ];
      map.fitBounds(routeBounds, { padding: [48, 48], maxZoom: 16 });
    } else if (bounds.length > 0) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    } else if (locationData?.center && isValidCoordinate(locationData.center.lat, locationData.center.lng)) {
      map.setView([Number(locationData.center.lat), Number(locationData.center.lng)], locationData.zoom || 12);
    }
  }, [
    places,
    hasRoute,
    hasInteractiveRoute,
    activeRouteCoordinates,
    routeState.coordinates,
    deviceLocation,
    selectedPlaceId,
    selectedPlace,
    locationData,
    hasBackendRoute,
    calculateRoute,
    travelMode,
  ]);

  // Recenter on all results/route
  const handleRecenter = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const bounds = places.map((p) => [Number(p.lat), Number(p.lng)]);
    if (deviceLocation.status === 'granted' && isValidCoordinate(deviceLocation.lat, deviceLocation.lng)) {
      bounds.push([deviceLocation.lat, deviceLocation.lng]);
    } else if (locationData?.searchOrigin && isValidCoordinate(locationData.searchOrigin.lat, locationData.searchOrigin.lng)) {
      bounds.push([Number(locationData.searchOrigin.lat), Number(locationData.searchOrigin.lng)]);
    }
    if (bounds.length > 0) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    }
  };

  // Recenter directly onto the user's current device location
  const handleRecenterMyLocation = async () => {
    const map = mapInstanceRef.current;
    if (deviceLocation.status === 'granted' && isValidCoordinate(deviceLocation.lat, deviceLocation.lng)) {
      map?.flyTo([deviceLocation.lat, deviceLocation.lng], 15, { duration: 0.7 });
      return;
    }
    const loc = await requestDeviceLocation();
    if (loc.status === 'granted' && isValidCoordinate(loc.lat, loc.lng)) {
      map?.flyTo([loc.lat, loc.lng], 15, { duration: 0.7 });
    }
  };

  const externalDirections = useMemo(() => {
    if (!selectedPlace) return { googleMapsUrl: null, osmDirectionsUrl: null };
    const origin =
      deviceLocation.status === 'granted' && isValidCoordinate(deviceLocation.lat, deviceLocation.lng)
        ? { lat: deviceLocation.lat, lng: deviceLocation.lng }
        : null;
    return buildExternalDirectionsUrls({
      origin,
      destination: { lat: selectedPlace.lat, lng: selectedPlace.lng },
      mode: travelMode,
    });
  }, [selectedPlace, deviceLocation, travelMode]);

  const mapTitle = hasInteractiveRoute
    ? `Route to ${routeState.destinationName}`
    : hasBackendRoute
      ? `Route: ${backendRoute.originName || 'Origin'} ➔ ${backendRoute.destinationName || 'Destination'}`
      : `${places.length} Location Result${places.length === 1 ? '' : 's'} Found`;

  const searchRadiusKm = Number(locationData?.searchRadiusKm);
  const originDetails = locationData?.searchOrigin
    ? [
        locationData.searchOrigin.label,
        locationData.searchOrigin.precision === 'precise' ? 'precise origin' : 'approximate origin',
        Number.isFinite(searchRadiusKm) && searchRadiusKm > 0 ? `${searchRadiusKm} km radius` : null,
      ].filter(Boolean).join(' · ')
    : null;

  const grantedOriginForCards =
    deviceLocation.status === 'granted' && isValidCoordinate(deviceLocation.lat, deviceLocation.lng)
      ? { lat: deviceLocation.lat, lng: deviceLocation.lng }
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
            className={`doera-map-btn ${deviceLocation.status === 'granted' ? 'active-blue' : ''}`}
            onClick={handleRecenterMyLocation}
            title="Center on My Current Location"
            aria-label="Center on My Current Location"
          >
            {deviceLocation.status === 'requesting' ? (
              <Loader2 size={13} className="doera-spin" aria-hidden="true" />
            ) : (
              <LocateFixed size={13} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="doera-map-btn"
            onClick={() => setTileMode((prev) => (prev === 'dark' ? 'standard' : 'dark'))}
            title={tileMode === 'dark' ? 'Switch to Standard OpenStreetMap' : 'Switch to Dark Luxury Map'}
            aria-label="Toggle map theme"
          >
            {tileMode === 'dark' ? <Sun size={13} aria-hidden="true" /> : <Moon size={13} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="doera-map-btn"
            onClick={handleRecenter}
            title="Fit All Results"
            aria-label="Fit All Results"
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
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Expand Fullscreen'}
          >
            {isFullscreen ? <Minimize2 size={13} aria-hidden="true" /> : <Maximize2 size={13} aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* Geolocation Error Notice (non-blocking; markers remain interactive) */}
      {(deviceLocation.status === 'denied' || deviceLocation.status === 'unavailable' || deviceLocation.status === 'timeout') &&
        !selectedPlace && (
        <div className="doera-nav-alert" role="status">
          <AlertCircle size={13} aria-hidden="true" />
          <span>{deviceLocation.error}</span>
        </div>
      )}

      {/* Backend-supplied Route Banner (Trip Planning) */}
      {hasBackendRoute && !selectedPlace && (
        <div className="doera-route-banner">
          <div className="doera-route-stat">
            <Navigation size={14} color="#F12D98" aria-hidden="true" />
            <span>{backendRoute.distanceKm} km</span> Total Road Distance
          </div>
          <div className="doera-route-stat">
            <Clock size={14} color="#9C52E8" aria-hidden="true" />
            <span>{backendRoute.durationFormatted}</span> Driving Time
          </div>
          <div style={{ fontSize: '11px', color: '#A795B1' }}>
            Routing Engine: Open Source Routing Machine (OSRM)
          </div>
        </div>
      )}

      {/* Compact Interactive Navigation Panel */}
      {selectedPlace && !hasBackendRoute && (
        <div className="doera-nav-panel" role="region" aria-label="Route Navigation">
          <div className="doera-nav-row">
            <div className="doera-nav-endpoints">
              <span className="doera-nav-origin">
                <span className="doera-dot-blue" />
                {deviceLocation.status === 'granted' ? 'My Current Location' : 'Current Location (Permission Needed)'}
              </span>
              <span className="doera-nav-arrow">→</span>
              <span className="doera-nav-dest" title={selectedPlace.name}>
                {selectedPlace.name}
              </span>
            </div>

            <div className="doera-nav-actions">
              <div className="doera-mode-pills" role="group" aria-label="Travel mode">
                {TRAVEL_MODES.map((m) => {
                  const IconComp = MODE_ICON_MAP[m.id] || Car;
                  const active = travelMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className={`doera-mode-pill ${active ? 'active' : ''}`}
                      onClick={() => handleSelectMode(m.id)}
                      aria-pressed={active}
                    >
                      <IconComp size={12} aria-hidden="true" />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="doera-clear-route-btn"
                onClick={handleClearRoute}
                title="Clear route"
                aria-label="Clear route"
              >
                <X size={12} aria-hidden="true" />
                <span>Clear</span>
              </button>
            </div>
          </div>

          <div className="doera-nav-status-row">
            <div className="doera-nav-metrics">
              {routeState.status === 'loading' && (
                <span className="doera-nav-status loading">
                  <Loader2 size={13} className="doera-spin" aria-hidden="true" />
                  Calculating {travelMode} route...
                </span>
              )}
              {routeState.status === 'success' && (
                <>
                  <span className="doera-nav-metric">
                    <Navigation size={13} color="#F12D98" aria-hidden="true" />
                    <strong>{routeState.distanceLabel}</strong> road distance
                  </span>
                  <span className="doera-nav-metric">
                    <Clock size={13} color="#9C52E8" aria-hidden="true" />
                    <strong>{routeState.durationFormatted}</strong> est. ({routeState.mode})
                  </span>
                </>
              )}
              {routeState.status === 'error' && (
                <span className="doera-nav-status error">
                  <AlertCircle size={13} aria-hidden="true" />
                  {routeState.errorMessage}
                </span>
              )}
            </div>

            <div className="doera-nav-ext-links">
              {externalDirections.googleMapsUrl && (
                <a
                  href={externalDirections.googleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="doera-nav-directions-btn"
                >
                  <Navigation size={12} aria-hidden="true" />
                  Directions
                </a>
              )}
              {externalDirections.osmDirectionsUrl && (
                <a
                  href={externalDirections.osmDirectionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="doera-nav-osm-link"
                  title="Open in OpenStreetMap Directions"
                >
                  OSM <ExternalLink size={10} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Leaflet Map Viewport */}
      <div ref={mapContainerRef} className="doera-map-viewport" />

      {/* Places Cards Grid beneath map */}
      {places.length > 0 && !hasBackendRoute && locationData?.showBusinessList !== false && (
        <NearbyPlaces
          places={places}
          selectedPlaceId={selectedPlaceId}
          onSelectPlace={handleSelectPlace}
          userOrigin={grantedOriginForCards}
          travelMode={travelMode}
        />
      )}
    </div>
  );
};

export default LocationMap;
