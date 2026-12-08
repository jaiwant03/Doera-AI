const CATEGORY_DEFINITIONS = [
  {
    key: 'cinemas',
    label: 'Cinema theatres',
    aliases: [
      'cinema theatres', 'cinema theatre', 'cinema theaters', 'cinema theater',
      'cinema halls', 'cinema hall', 'cinema complexes', 'cinema complex',
      'movie theatres', 'movie theatre', 'movie theaters', 'movie theater',
      'movie halls', 'movie hall', 'movie cinemas', 'movie cinema',
      'film theatres', 'film theatre', 'film theaters', 'film theater',
      'picture halls', 'picture hall', 'cinemas', 'cinema',
      'theatres', 'theatre', 'theaters', 'theater',
      'multiplexes', 'multiplex', 'imax',
    ],
    tags: [['amenity', 'cinema'], ['amenity', 'theatre']],
  },
  {
    key: 'amusement_parks',
    label: 'Amusement parks',
    aliases: [
      'amusement parks', 'amusement park', 'theme parks', 'theme park',
      'water parks', 'water park', 'entertainment centres', 'entertainment centers',
      'entertainment places', 'entertainment place', 'entertainment spots', 'entertainment spot',
      'entertainment venues', 'entertainment venue', 'amusement centres', 'amusement centers',
    ],
    tags: [['leisure', 'theme_park'], ['leisure', 'water_park'], ['tourism', 'theme_park']],
  },
  {
    key: 'supermarkets',
    label: 'Supermarkets and grocery stores',
    aliases: [
      'supermarkets', 'supermarket', 'super markets', 'super market',
      'department stores', 'department store',
      'grocery stores', 'grocery store', 'groceries', 'grocery',
      'hypermarkets', 'hypermarket',
    ],
    tags: [['shop', 'supermarket'], ['shop', 'department_store'], ['shop', 'convenience'], ['shop', 'grocery']],
  },
  {
    key: 'ev_charging',
    label: 'EV charging stations',
    aliases: ['ev charging stations', 'ev charging station', 'charging stations', 'charging station'],
    tags: [['amenity', 'charging_station']],
  },
  {
    key: 'parking',
    label: 'Parking facilities',
    aliases: ['parking facilities', 'parking lots', 'parking lot', 'car parking', 'parking'],
    tags: [['amenity', 'parking']],
  },
  {
    key: 'places_of_worship',
    label: 'Places of worship',
    aliases: ['places of worship', 'temples', 'temple', 'churches', 'church', 'mosques', 'mosque'],
    tags: [['amenity', 'place_of_worship']],
  },
  {
    key: 'stadiums',
    label: 'Stadiums and sports complexes',
    aliases: ['stadiums', 'stadium', 'sports complexes', 'sports complex'],
    tags: [['leisure', 'stadium'], ['leisure', 'sports_centre']],
  },
  {
    key: 'tourist_attractions',
    label: 'Tourist attractions',
    aliases: [
      'tourist attractions', 'tourist attraction', 'tourist places', 'tourist place',
      'tourist spots', 'tourist spot', 'sightseeing places', 'sightseeing spots',
      'places of interest', 'attractions', 'attraction', 'places to visit',
      'landmarks', 'landmark', 'things to do', 'sightseeing',
    ],
    tags: [
      ['tourism', 'attraction'],
      ['tourism', 'gallery'],
      ['tourism', 'viewpoint'],
      ['tourism', 'artwork'],
      ['tourism', 'zoo'],
      ['tourism', 'aquarium'],
      ['historic', 'castle'],
      ['historic', 'monument'],
      ['historic', 'memorial'],
      ['historic', 'archaeological_site'],
      ['historic', 'ruins'],
      ['historic', 'fort'],
      ['natural', 'peak'],
      ['natural', 'cave_entrance'],
      ['natural', 'waterfall'],
      ['natural', 'hot_spring'],
      ['natural', 'beach'],
      ['leisure', 'theme_park'],
      ['leisure', 'water_park'],
    ],
  },
  {
    key: 'historical_monuments',
    label: 'Historical monuments',
    aliases: ['historical monuments', 'historical monument', 'monuments', 'monument', 'historic sites', 'historic site'],
    tags: [['historic', 'monument'], ['historic', 'memorial'], ['historic', 'castle'], ['historic', 'fort'], ['historic', 'archaeological_site']],
  },
  {
    key: 'national_parks',
    label: 'National parks',
    aliases: ['national parks', 'national park'],
    tags: [['boundary', 'national_park'], ['leisure', 'nature_reserve']],
  },
  {
    key: 'beaches',
    label: 'Beaches',
    aliases: ['beaches', 'beach'],
    tags: [['natural', 'beach']],
  },
  {
    key: 'waterfalls',
    label: 'Waterfalls',
    aliases: ['waterfalls', 'waterfall'],
    tags: [['waterway', 'waterfall'], ['natural', 'waterfall']],
  },
  {
    key: 'playgrounds',
    label: 'Playgrounds',
    aliases: ['playgrounds', 'playground'],
    tags: [['leisure', 'playground']],
  },
  {
    key: 'libraries',
    label: 'Libraries',
    aliases: ['libraries', 'library'],
    tags: [['amenity', 'library']],
  },
  {
    key: 'airports',
    label: 'Airports',
    aliases: [
      'international airports', 'international airport',
      'domestic airports', 'domestic airport',
      'airports', 'airport', 'aerodromes', 'aerodrome',
    ],
    tags: [['aeroway', 'aerodrome']],
  },
  {
    key: 'public_transport',
    label: 'Public transport stations',
    aliases: [
      'public transport stations', 'public transport', 'transport stations',
      'transport facilities', 'transport facility', 'transit stations', 'transit station',
      'railway stations', 'railway station', 'train stations', 'train station',
      'metro stations', 'metro station', 'bus stations', 'bus station',
      'bus terminals', 'bus terminal', 'bus stands', 'bus stand', 'bus stops', 'bus stop',
    ],
    tags: [['railway', 'station'], ['amenity', 'bus_station'], ['public_transport', 'station']],
  },
  {
    key: 'museums',
    label: 'Museums',
    aliases: ['museums', 'museum'],
    tags: [['tourism', 'museum']],
  },
  {
    key: 'parks',
    label: 'Parks',
    aliases: [
      'parks', 'park', 'public parks', 'public park', 'city parks', 'city park',
      'gardens', 'garden',
      'nature reserves', 'nature reserve', 'recreation grounds', 'recreation ground',
    ],
    tags: [
      ['leisure', 'park'],
      ['leisure', 'garden'],
      ['leisure', 'nature_reserve'],
      ['leisure', 'recreation_ground'],
      ['leisure', 'common'],
      ['landuse', 'recreation_ground'],
    ],
  },
  {
    key: 'restaurants',
    label: 'Restaurants and cafes',
    aliases: [
      'restaurants', 'restaurant', 'cafes', 'cafe', 'coffee shops', 'coffee shop',
      'coffee spots', 'coffee spot', 'coffee houses', 'coffee house',
      'bakeries', 'bakery', 'food courts', 'food court',
      'food places', 'food spots', 'eateries', 'eatery',
      'dining places', 'dining options', 'dining option', 'dining spots', 'dining spot', 'places to eat',
      'cafeterias', 'cafeteria', 'bistros', 'bistro',
    ],
    tags: [
      ['amenity', 'restaurant'], ['amenity', 'cafe'], ['amenity', 'fast_food'],
      ['amenity', 'food_court'], ['shop', 'bakery'],
    ],
    disallowedTags: [
      ['shop', 'supermarket'], ['shop', 'convenience'], ['shop', 'grocery'],
    ],
  },
  {
    key: 'hotels',
    label: 'Hotels',
    aliases: [
      'hotels', 'hotel', 'hotel rooms', 'hotel room', 'motels', 'motel',
    ],
    tags: [['tourism', 'hotel'], ['tourism', 'motel']],
    disallowedTags: [
      ['tourism', 'hostel'], ['tourism', 'guest_house'], ['tourism', 'apartment'],
      ['building', 'residential'], ['building', 'apartments'],
    ],
    mongoCategoryKey: 'hotels',
  },
  {
    key: 'hostels',
    label: 'Hostels and PG accommodation',
    aliases: [
      'student hostels', 'student hostel', 'paying guest accommodation',
      'paying guest', 'pg accommodation', 'hostels', 'hostel',
    ],
    tags: [['tourism', 'hostel']],
    mongoCategoryKey: 'hotels',
  },
  {
    key: 'resorts',
    label: 'Resorts',
    aliases: ['resorts', 'resort'],
    tags: [['tourism', 'resort'], ['leisure', 'resort']],
    disallowedTags: [
      ['amenity', 'hospital'], ['healthcare', 'hospital'],
      ['tourism', 'hostel'], ['building', 'residential'], ['building', 'apartments'],
    ],
    mongoCategoryKey: 'hotels',
  },
  {
    key: 'guest_houses',
    label: 'Guest houses and lodges',
    aliases: [
      'guest houses', 'guest house', 'guesthouses', 'guesthouse',
      'lodges', 'lodge', 'inns', 'inn',
    ],
    tags: [['tourism', 'guest_house']],
    disallowedTags: [['tourism', 'hostel']],
    mongoCategoryKey: 'hotels',
  },
  {
    key: 'accommodation',
    label: 'Accommodation',
    aliases: ['accommodations', 'accommodation', 'places to stay'],
    tags: [
      ['tourism', 'hotel'], ['tourism', 'guest_house'],
      ['tourism', 'hostel'], ['tourism', 'motel'], ['tourism', 'resort'],
    ],
    mongoCategoryKey: 'hotels',
  },
  {
    key: 'hospitals',
    label: 'Hospitals and healthcare',
    aliases: ['government hospitals', 'government hospital', 'multispeciality hospitals', 'multispecialty hospitals', 'hospitals', 'hospital'],
    tags: [['amenity', 'hospital'], ['healthcare', 'hospital']],
    disallowedTags: [['amenity', 'pharmacy'], ['healthcare', 'pharmacy'], ['shop', 'chemist']],
  },
  {
    key: 'clinics',
    label: 'Clinics and doctors',
    aliases: [
      'medical facilities', 'medical facility', 'health clinics', 'health clinic',
      'health centres', 'health centers', 'polyclinics', 'polyclinic',
      'clinics', 'clinic', 'doctors', 'medical centres', 'medical centers', 'healthcare',
    ],
    tags: [
      ['amenity', 'clinic'], ['amenity', 'doctors'], ['healthcare', 'clinic'],
      ['healthcare', 'doctor'], ['healthcare', 'health_centre'], ['healthcare', 'health_post'],
    ],
  },
  {
    key: 'pharmacies',
    label: 'Pharmacies',
    aliases: ['pharmacies', 'pharmacy', 'chemist', 'chemists', 'drugstores', 'drugstore', 'drug stores', 'drug store', 'medical stores', 'medical store'],
    tags: [['amenity', 'pharmacy'], ['healthcare', 'pharmacy'], ['shop', 'chemist']],
  },
  {
    key: 'banks',
    label: 'Banks',
    aliases: ['bank branches', 'bank branch', 'banks', 'bank'],
    tags: [['amenity', 'bank']],
  },
  {
    key: 'atms',
    label: 'ATMs',
    aliases: ['atms', 'atm', 'cash machines', 'cash machine'],
    tags: [['amenity', 'atm']],
  },
  {
    key: 'fuel_stations',
    label: 'Fuel stations',
    aliases: [
      'fuel stations', 'fuel station', 'petrol pumps', 'petrol pump',
      'petrol bunks', 'petrol bunk', 'petrol stations', 'petrol station',
      'gas stations', 'gas station',
    ],
    tags: [['amenity', 'fuel']],
  },
  {
    key: 'gyms',
    label: 'Gyms and fitness centres',
    aliases: ['gyms', 'gym', 'fitness centres', 'fitness centers', 'fitness centre', 'fitness center'],
    tags: [['leisure', 'fitness_centre'], ['leisure', 'sports_centre']],
  },
  {
    key: 'salons',
    label: 'Salons and barbers',
    aliases: ['salons', 'salon', 'beauty salons', 'barbers', 'barber shops', 'hairdressers'],
    tags: [['shop', 'beauty'], ['shop', 'hairdresser'], ['shop', 'barber'], ['amenity', 'barber']],
  },
  {
    key: 'shopping_malls',
    label: 'Shopping centres and malls',
    aliases: [
      'shopping centres', 'shopping centers', 'shopping centre', 'shopping center',
      'shopping malls', 'shopping mall', 'shopping complexes', 'shopping complex',
      'shopping plazas', 'shopping plaza', 'megamalls', 'megamall', 'malls', 'mall',
    ],
    tags: [['shop', 'mall']],
  },
  {
    key: 'jewellery',
    label: 'Jewellery shops',
    aliases: [
      'jewellery shops', 'jewellery shop', 'jewellery stores', 'jewellery store',
      'jewelry shops', 'jewelry shop', 'jewelry stores', 'jewelry store',
      'jewellers', 'jeweller', 'jewelers', 'jeweler',
    ],
    tags: [['shop', 'jewelry'], ['shop', 'jewellery']],
  },
  {
    key: 'shops',
    label: 'Shops and stores',
    aliases: ['shops', 'shop', 'stores', 'store'],
    tags: [['shop', '*']],
  },
  {
    key: 'laptop_repair',
    label: 'Laptop and computer repair',
    aliases: ['laptop repair centres', 'laptop repair centers', 'laptop repair', 'computer repair', 'computer repair shops', 'computer repair shop'],
    tags: [['craft', 'computer_repair'], ['service:computer', 'repair']],
  },
  {
    key: 'computer_shops',
    label: 'Computer shops',
    aliases: ['computer shops', 'computer shop', 'computer stores', 'computer store', 'laptop stores', 'laptop store'],
    tags: [['shop', 'computer']],
  },
  {
    key: 'mobile_repair',
    label: 'Mobile phone repair',
    aliases: ['mobile repair centres', 'mobile repair centers', 'mobile repair', 'phone repair'],
    tags: [['craft', 'mobile_phone_repair'], ['service:mobile_phone', 'repair']],
  },
  {
    key: 'universities',
    label: 'Universities',
    aliases: ['universities', 'university', 'colleges', 'college'],
    tags: [['amenity', 'university'], ['amenity', 'college']],
  },
  {
    key: 'education',
    label: 'Educational institutions',
    aliases: ['educational institutions', 'educational institution', 'schools', 'school', 'kindergartens', 'kindergarten'],
    tags: [['amenity', 'school'], ['amenity', 'university'], ['amenity', 'college'], ['amenity', 'kindergarten']],
  },
  {
    key: 'public_facilities',
    label: 'Public facilities',
    aliases: ['public facilities', 'public facility', 'public services'],
    tags: [
      ['amenity', 'post_office'], ['amenity', 'police'], ['amenity', 'fire_station'],
      ['amenity', 'library'], ['amenity', 'townhall'], ['amenity', 'community_centre'],
      ['amenity', 'toilets'],
    ],
  },
  {
    key: 'popular_places',
    label: 'Popular places',
    aliases: ['popular places', 'popular attractions', 'best places'],
    tags: [],
    rankingRequired: true,
  },
];

const CLASSIFICATION_PRIORITY = [
  'laptop_repair',
  'mobile_repair',
  'cinemas',
  'clinics',
  'hospitals',
  'restaurants',
  'hotels',
  'hostels',
  'resorts',
  'guest_houses',
  'accommodation',
  'salons',
  'universities',
  'education',
  'libraries',
  'public_facilities',
  'airports',
  'public_transport',
  'tourist_attractions',
  'amusement_parks',
  'historical_monuments',
  'beaches',
  'waterfalls',
  'national_parks',
  'playgrounds',
  'museums',
  'parks',
  'pharmacies',
  'banks',
  'atms',
  'ev_charging',
  'fuel_stations',
  'parking',
  'places_of_worship',
  'stadiums',
  'gyms',
  'shopping_malls',
  'supermarkets',
  'jewellery',
  'shops',
  'computer_shops',
];
const CATEGORY_BY_KEY = new Map(CATEGORY_DEFINITIONS.map((category) => [category.key, category]));
const escapedAlias = (alias) => alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

export function extractGlobalCategory(text = '') {
  const source = String(text).toLowerCase().replace(/\b(?:with|having|has)\s+(?:free\s+|car\s+)?parking\b/gi, ' ');
  const prefix = source
    .replace(/[?.!,;]+/g, ' ')
    .replace(/\s+(?:near|around|beside|opposite|in|at)\s+(?!me\b|here\b|my\b).+$/i, '')
    .trim();

  const findBestIn = (str) => {
    let best = null;
    for (const category of CATEGORY_DEFINITIONS) {
      for (const alias of category.aliases) {
        const regex = new RegExp(`(?:^|\\b)${escapedAlias(alias)}(?:\\b|$)`, 'i');
        if (regex.test(str) && (!best || alias.length > best.alias.length)) {
          best = { category, alias };
        }
      }
    }
    return best;
  };

  const match = (prefix && prefix !== source ? findBestIn(prefix) : null) || findBestIn(source);

  if (!match) return null;
  return {
    key: match.category.key,
    mongoCategoryKey: match.category.mongoCategoryKey || match.category.key,
    label: match.category.label,
    matchedAlias: match.alias,
    tags: match.category.tags,
    disallowedTags: match.category.disallowedTags || [],
    rankingRequired: Boolean(match.category.rankingRequired),
  };
}

const MALL_NAME_PATTERN = /\b(?:mall|shopping\s+(?:cent(?:re|er)|complex|plaza|arcade)|galleria|megamall|city\s+cent(?:re|er))\b/i;
const ALLOWED_MALL_SHOP_VALUES = new Set(['mall', 'shopping_centre', 'department_store']);

export function isValidShoppingMallTags(tags = {}, name = '') {
  if (!tags || typeof tags !== 'object') return false;
  if (
    tags.shop === 'mall' ||
    tags.building === 'mall' ||
    tags.amenity === 'shopping_centre' ||
    tags.shop === 'shopping_centre'
  ) {
    return true;
  }
  if (tags.landuse === 'retail' || tags.building === 'retail') {
    if (typeof tags.shop === 'string' && tags.shop.trim() && !ALLOWED_MALL_SHOP_VALUES.has(tags.shop)) {
      return false;
    }
    const resolvedName = String(name || tags['name:en'] || tags.name || '').trim();
    return MALL_NAME_PATTERN.test(resolvedName);
  }
  return false;
}

export function categoryMatchesTags(category, tags = {}, { name = '' } = {}) {
  if (!category || !Array.isArray(category.tags)) return false;
  if (Array.isArray(category.disallowedTags) && category.disallowedTags.length > 0) {
    const isDisallowed = category.disallowedTags.some(([key, value]) => (
      typeof tags[key] === 'string' && tags[key] === value
    ));
    if (isDisallowed) return false;
  }
  if (category.key === 'shopping_malls') {
    return isValidShoppingMallTags(tags, name);
  }
  return category.tags.some(([key, value]) => (
    typeof tags[key] === 'string' && (value === '*' || tags[key] === value)
  ));
}

export function classifyGlobalCategoryFromTags(tags = {}) {
  for (const key of CLASSIFICATION_PRIORITY) {
    const category = CATEGORY_BY_KEY.get(key);
    if (categoryMatchesTags(category, tags)) return category.key;
  }
  return null;
}

export function isGlobalAttractionTag(tags = {}) {
  return ['tourist_attractions', 'museums'].some((key) =>
    categoryMatchesTags(CATEGORY_BY_KEY.get(key), tags)
  );
}

export default CATEGORY_DEFINITIONS;
