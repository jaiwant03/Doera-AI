import L from 'leaflet';

export const DOERA_ROUTE_COLOR = '#FF2DAD';
export const DOERA_ROUTE_CASING_LIGHT = '#1E0826';
export const DOERA_ROUTE_CASING_DARK = '#FFFFFF';

function createRouteLayerPair(map, coordinates, { isSelected = false, isDark = false, onClick } = {}) {
  const coreWeight = isSelected ? 7 : 6;
  const casingWeight = coreWeight + 4; // 2 px contrasting outer casing on each side

  const casingLine = L.polyline(coordinates, {
    color: isDark ? DOERA_ROUTE_CASING_DARK : DOERA_ROUTE_CASING_LIGHT,
    weight: casingWeight,
    opacity: isDark ? 0.65 : 0.78,
    lineCap: 'round',
    lineJoin: 'round',
  }).addTo(map);

  const coreLine = L.polyline(coordinates, {
    color: DOERA_ROUTE_COLOR,
    weight: coreWeight,
    opacity: 1,
    lineCap: 'round',
    lineJoin: 'round',
  }).addTo(map);

  if (typeof onClick === 'function') {
    casingLine.on('click', onClick);
    coreLine.on('click', onClick);
  }

  return [casingLine, coreLine];
}

/**
 * Draws consistent bright DOERA pink/magenta (#FF2DAD) route polyline with contrasting outer casing
 */
export const drawRouteOnMap = (map, coordinates = [], { isDark = false } = {}) => {
  if (!map || !Array.isArray(coordinates) || coordinates.length === 0) {
    return null;
  }

  const [casingLine, coreLine] = createRouteLayerPair(map, coordinates, {
    isSelected: true,
    isDark,
  });

  return {
    glowLine: casingLine,
    coreLine,
    remove: () => {
      try {
        map.removeLayer(casingLine);
        map.removeLayer(coreLine);
      } catch (_) {}
    },
  };
};

/**
 * Draws multiple origin-to-destination road routes on Leaflet map using one consistent
 * DOERA pink/magenta (#FF2DAD) color, 100% opacity, and contrasting outer casing.
 */
export const drawMultiRoutesOnMap = (
  map,
  routes = [],
  { selectedId = null, showAllRoutes = true, isDark = false, onSelectRoute } = {}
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

  secondary.forEach((route) => {
    const pair = createRouteLayerPair(map, route.coordinates, {
      isSelected: false,
      isDark,
      onClick: typeof onSelectRoute === 'function' ? () => onSelectRoute(route.destinationId) : undefined,
    });
    layers.push(...pair);
  });

  if (selected) {
    const pair = createRouteLayerPair(map, selected.coordinates, {
      isSelected: true,
      isDark,
      onClick: typeof onSelectRoute === 'function' ? () => onSelectRoute(selected.destinationId) : undefined,
    });
    layers.push(...pair);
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
