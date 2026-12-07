import L from 'leaflet';

/**
 * Draws luxury neon route polyline on Leaflet map
 */
export const drawRouteOnMap = (map, coordinates = []) => {
  if (!map || !Array.isArray(coordinates) || coordinates.length === 0) {
    return null;
  }

  // 1. Background Halo (soft purple blur glow)
  const glowLine = L.polyline(coordinates, {
    color: '#9C52E8',
    weight: 8,
    opacity: 0.35,
    lineCap: 'round',
    lineJoin: 'round',
  }).addTo(map);

  // 2. Foreground Core Line (vibrant neon pink/magenta)
  const coreLine = L.polyline(coordinates, {
    color: '#F12D98',
    weight: 4,
    opacity: 0.95,
    lineCap: 'round',
    lineJoin: 'round',
  }).addTo(map);

  return {
    glowLine,
    coreLine,
    remove: () => {
      try {
        map.removeLayer(glowLine);
        map.removeLayer(coreLine);
      } catch (_) {}
    },
  };
};

const SECONDARY_ROUTE_COLORS = ['#38BDF8', '#A855F7', '#2DD4BF', '#FB923C', '#818CF8'];

/**
 * Draws multiple origin-to-destination road routes on Leaflet map,
 * keeping each route visually distinct and highlighting the selected route on top.
 */
export const drawMultiRoutesOnMap = (
  map,
  routes = [],
  { selectedId = null, showAllRoutes = true, onSelectRoute } = {}
) => {
  if (!map || !Array.isArray(routes) || routes.length === 0) {
    return null;
  }

  const layers = [];
  const validRoutes = routes.filter(
    (r) => r && r.status === 'success' && Array.isArray(r.coordinates) && r.coordinates.length >= 2
  );
  if (validRoutes.length === 0) return null;

  const secondary = showAllRoutes
    ? validRoutes.filter((r) => r.destinationId !== selectedId)
    : [];
  const selected = validRoutes.find((r) => r.destinationId === selectedId) || null;

  secondary.forEach((route, idx) => {
    const color = SECONDARY_ROUTE_COLORS[idx % SECONDARY_ROUTE_COLORS.length];
    const line = L.polyline(route.coordinates, {
      color,
      weight: 3.5,
      opacity: 0.62,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(map);
    if (typeof onSelectRoute === 'function') {
      line.on('click', () => onSelectRoute(route.destinationId));
    }
    layers.push(line);
  });

  if (selected) {
    const halo = L.polyline(selected.coordinates, {
      color: '#9C52E8',
      weight: 9,
      opacity: 0.36,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(map);
    const core = L.polyline(selected.coordinates, {
      color: '#F12D98',
      weight: 5,
      opacity: 0.96,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(map);
    if (typeof onSelectRoute === 'function') {
      core.on('click', () => onSelectRoute(selected.destinationId));
    }
    layers.push(halo, core);
  }

  return {
    layers,
    remove: () => {
      layers.forEach((layer) => {
        try {
          map.removeLayer(layer);
        } catch (_) {}
      });
    },
  };
};
