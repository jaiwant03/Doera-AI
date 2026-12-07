import L from 'leaflet';

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

/**
 * Creates custom DOERA luxury neon pink numbered pin icon
 */
export const createPlaceMarkerIcon = (index, isSelected = false) => {
  const label = escapeHtml(typeof index === 'number' ? index : (index || '★'));
  const activeClass = isSelected ? 'highlighted' : '';

  return L.divIcon({
    className: 'doera-custom-div-icon',
    html: `
      <div style="position: relative; width: 34px; height: 34px; display: flex; align-items: center; justify-content: center;">
        <div class="doera-pin-pulse"></div>
        <div class="doera-pin-marker ${activeClass}">
          ${label}
        </div>
      </div>
    `,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -20],
  });
};

/**
 * Creates route waypoint marker icon (Origin 'A' or Destination 'B')
 */
export const createWaypointIcon = (type = 'A') => {
  const isOrigin = type === 'A';
  const bg = isOrigin
    ? 'linear-gradient(135deg, #10B981 0%, #059669 100%)' // Emerald for start
    : 'linear-gradient(135deg, #F12D98 0%, #E11D48 100%)'; // Neon pink for finish

  return L.divIcon({
    className: 'doera-custom-div-icon',
    html: `
      <div style="position: relative; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
        <div style="width: 30px; height: 30px; border-radius: 50%; background: ${bg}; color: #FFF; font-weight: 800; font-size: 13px; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 16px rgba(241, 45, 152, 0.7); border: 2px solid #FFF;">
          ${type}
        </div>
      </div>
    `,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -18],
  });
};

/**
 * Creates user location beacon
 */
export const createUserLocationIcon = () => {
  return L.divIcon({
    className: 'doera-custom-div-icon',
    html: `
      <div style="position: relative; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center;">
        <div style="position: absolute; width: 28px; height: 28px; border-radius: 50%; background: rgba(59, 130, 246, 0.4); animation: doeraPinPulse 2s infinite ease-out;"></div>
        <div class="doera-user-marker"></div>
      </div>
    `,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    popupAnchor: [0, -14],
  });
};

/**
 * Builds HTML string for Leaflet Popup
 */
export const buildPopupContent = (place, userOrigin = null) => {
  const hasValidCoords = Number.isFinite(Number(place.lat)) && Number.isFinite(Number(place.lng));
  const hasOrigin = userOrigin && Number.isFinite(Number(userOrigin.lat)) && Number.isFinite(Number(userOrigin.lng));
  const directionsUrl = hasValidCoords
    ? `https://www.google.com/maps/dir/?api=1&${hasOrigin ? `origin=${encodeURIComponent(`${userOrigin.lat},${userOrigin.lng}`)}&` : ''}destination=${encodeURIComponent(`${place.lat},${place.lng}`)}`
    : null;

  const ratingHtml = place.rating
    ? `<span class="doera-popup-rating">★ ${escapeHtml(place.rating)}${
        place.reviewsCount ? ` (${escapeHtml(place.reviewsCount)})` : ''
      }</span>`
    : !place.hideMissingFields
      ? '<span style="color:#8E7E95; font-size:11px;">Rating not verified</span>'
      : '';

  const distanceHtml = place.distanceKm
    ? `<span style="color:#FF7BD5; font-weight:600;">${escapeHtml(
        typeof place.distanceKm === 'number' ? `${place.distanceKm} km` : place.distanceKm
      )} straight-line</span>`
    : '';

  const phone = place.phone ? String(place.phone) : '';
  const phoneHtml = place.phone
    ? `<div style="font-size:11px; color:#D3C4D6; margin-bottom:6px;">📞 <a href="tel:${encodeURIComponent(phone.replace(/[^\d+*#;]/g, ''))}" style="color:#FF55BD; text-decoration:none;">${escapeHtml(phone)}</a></div>`
    : '';

  const hoursHtml = place.openingHours
    ? `<div style="font-size:11px; color:#D3C4D6; margin-bottom:6px;">${escapeHtml(place.openingHours)}</div>`
    : '';

  const safeWebsite = place.website && /^https?:\/\//i.test(String(place.website).trim())
    ? String(place.website).trim()
    : null;
  const websiteHtml = safeWebsite
    ? `<div style="font-size:11px; margin-bottom:6px;"><a href="${escapeHtml(safeWebsite)}" target="_blank" rel="noopener noreferrer" style="color:#FF55BD; text-decoration:none;">Website</a></div>`
    : '';

  const addressHtml = place.address
    ? `<div class="doera-popup-address">${escapeHtml(place.address)}</div>`
    : '';

  const metaHtml = ratingHtml || distanceHtml
    ? `<div class="doera-popup-meta">${ratingHtml}${distanceHtml}</div>`
    : '';

  const directionsHtml = directionsUrl
    ? `<a href="${directionsUrl}" target="_blank" rel="noopener noreferrer" class="doera-popup-directions-btn">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <polygon points="3 11 22 2 13 21 11 13 3 11"/>
        </svg>
        Get Directions
      </a>`
    : '';

  return `
    <div class="doera-popup-card">
      <div class="doera-popup-title">${escapeHtml(place.name || 'Location')}</div>
      ${addressHtml}
      ${metaHtml}
      ${phoneHtml}
      ${hoursHtml}
      ${websiteHtml}
      ${place.source ? `<div class="doera-popup-address">Source: ${escapeHtml(place.source)}</div>` : ''}
      ${!place.hideMissingFields && place.verificationStatus === 'NOT_INDEPENDENTLY_VERIFIED' ? '<div class="doera-popup-address">Source-listed; not independently verified</div>' : ''}
      ${directionsHtml}
    </div>
  `;
};
