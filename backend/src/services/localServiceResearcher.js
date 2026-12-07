import axios from 'axios';
import { logger } from '../utils/logger.js';
import locationService from './locationService.js';
import { classifyLocalRequest } from './nlp/requestUnderstanding.js';
import {
  validateCoordinates,
  haversineDistance as calculateHaversineDistance,
  formatDistance,
} from './nlp/geoUtils.js';
import BusinessPlace from '../models/BusinessPlace.js';
import LocationSearchCache from '../models/LocationSearchCache.js';

export const VERIFICATION_STATUSES = {
  CONFIRMED: 'CONFIRMED',
  REPORTED_BY_THIRD_PARTY: 'REPORTED_BY_THIRD_PARTY',
  NOT_INDEPENDENTLY_VERIFIED: 'NOT_INDEPENDENTLY_VERIFIED',
  NOT_AVAILABLE: 'NOT_AVAILABLE',
};

const formatDistanceLabel = (distanceKm) => formatDistance(distanceKm)?.label || null;

function normalizeBusinessName(name = '') {
  return String(name)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(?:the|shop|store|salon|parlour|parlor|centre|center)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isExactBusinessNameMatch(candidateName, requestedName) {
  if (!candidateName || !requestedName) return false;
  const candidate = normalizeBusinessName(candidateName);
  const requested = normalizeBusinessName(requestedName);
  if (!candidate || !requested) return false;
  if (candidate === requested) return true;
  return candidate.includes(requested) || requested.includes(candidate);
}

function getOsmTagPairs(expressions = []) {
  return expressions.flatMap((expression) => {
    const match = String(expression).match(/^\[([a-z0-9_:-]+)=([a-z0-9_:-]+|\*)\]$/i);
    return match ? [{ key: match[1], value: match[2] }] : [];
  });
}

function matchesOsmTags(tags, expressions) {
  return getOsmTagPairs(expressions).some(({ key, value }) => (
    typeof tags?.[key] === 'string' && (value === '*' || tags[key] === value)
  ));
}

function hasMatchingOsmCategory(candidate, params) {
  if (params.rejectNamePattern?.test(candidate.businessName || '')) return false;
  if (matchesOsmTags(candidate.sourceTags, params.rejectOsmTags)) return false;

  const allowedTags = getOsmTagPairs(params.osmTags);
  if (!allowedTags.length) return false;

  const sourceTags = candidate.sourceTags;
  if (sourceTags && typeof sourceTags === 'object') {
    return matchesOsmTags(sourceTags, params.osmTags);
  }

  const osmClass = String(candidate.osmClass || '').toLowerCase();
  const osmType = String(candidate.osmType || '').toLowerCase();
  return allowedTags.some(({ key, value }) => key === osmClass && value === osmType);
}

export const LOCAL_CATEGORY_CATALOG = [
  {
    key: 'beauty_salon',
    serviceCategory: 'Beauty Salon',
    categoryTitle: 'Beauty Salons & Parlours',
    searchTerms: ['beauty salon', 'beauty parlour', 'hairdresser'],
    osmTags: ['[shop=beauty]', '[shop=hairdresser]'],
    allowedOsmTypes: ['beauty', 'hairdresser', 'spa'],
    rejectOsmTypes: ['greengrocer', 'supermarket', 'butcher', 'copyshop', 'fast_food', 'restaurant', 'hospital', 'fuel'],
    positiveNamePattern: /\b(beauty|parlou?r|salon|saloon|spa|makeover|bridal|naturals|green\s+trends)\b/i,
    matchPattern: /\b(beauty\s*parlou?rs?|beauty\s*salons?|ladies\s*salons?)\b/i,
    rejectPattern: /\b(vegetable|biryani|briyani|photocopy|butcher|body\s*shop|grocery|hardware|laptop|mobile|petrol|hospital)\b/i,
  },
  {
    key: 'barber_shop',
    serviceCategory: 'Barber / Hairdresser',
    categoryTitle: 'Barber Shops & Hair Salons',
    searchTerms: ['hairdresser', 'barber', 'barber shop', 'hair salon', 'men salon'],
    osmTags: ['[shop=hairdresser]', '[amenity=barber]', '[shop=barber]'],
    allowedOsmTypes: ['hairdresser', 'barber', 'hair_salon'],
    rejectOsmTypes: [
      'greengrocer', 'supermarket', 'convenience', 'butcher', 'copyshop', 'cosmetics',
      'perfumery', 'chemist', 'bakery', 'clothes', 'department_store', 'electronics',
      'mobile_phone', 'computer', 'fast_food', 'restaurant', 'cafe', 'hospital',
      'clinic', 'pharmacy', 'fuel', 'mall', 'park', 'cinema', 'theatre',
    ],
    positiveNamePattern: /\b(barber|hair|salon|saloon|haircut|grooming|unisex|cuts|trims|shave|gents|men'?s\s+parlou?r|hairdresser|naturals|green\s+trends|toni|jawed)\b/i,
    matchPattern: /\b(barber\s*shops?|barbershops?|barbers?|hair\s*cuts?|haircuts?|hair\s*salons?|hairdressers?|men'?s\s*(?:grooming|salons?|parlou?rs?)|grooming\s+salons?|salons?|saloons?)\b/i,
    rejectPattern: /\b(vegetable|veg\b|biryani|briyani|photocopy|xerox|butcher|meat|mutton|chicken|body\s*shop|cosmetic|grocery|kirana|supermarket|provision|bakery|sweet|hotel|restaurant|cafe|hospital|clinic|medical|pharma|laptop|computer|mobile|phone|petrol|fuel|park|garden|cinema|theatre)\b/i,
  },
  {
    key: 'parks',
    serviceCategory: 'Parks',
    categoryTitle: 'Parks',
    searchTerms: ['park', 'public park', 'garden'],
    osmTags: ['[leisure=park]', '[leisure=garden]'],
    allowedOsmTypes: ['park', 'garden', 'recreation_ground', 'playground', 'nature_reserve'],
    rejectOsmTypes: ['laptop', 'computer', 'mobile_phone', 'hospital', 'clinic', 'restaurant', 'cafe', 'fuel', 'mall', 'hairdresser', 'supermarket'],
    positiveNamePattern: /\b(park|garden|botanical|playground|grounds|arboretum|ecological|zoo)\b/i,
    matchPattern: /\b(parks?|gardens?|botanical\s+gardens?|playgrounds?)\b/i,
    rejectPattern: /\b(laptop|computer|mobile|phone|repair|hospital|clinic|cinema|theatre|theater|multiplex|restaurant|cafe|petrol|fuel|mall|barber|salon|vegetable|butcher|photocopy)\b/i,
  },
  {
    key: 'shopping_malls',
    serviceCategory: 'Shopping Malls',
    categoryTitle: 'Shopping Malls',
    searchTerms: ['shopping mall', 'mall', 'shopping center'],
    osmTags: ['[shop=mall]', '[shop=department_store]'],
    allowedOsmTypes: ['mall', 'department_store', 'shopping_centre'],
    rejectOsmTypes: ['park', 'hospital', 'clinic', 'fuel', 'hairdresser', 'butcher', 'greengrocer'],
    positiveNamePattern: /\b(mall|plaza|galleria|arcade|marketcity|city\s*cent(?:re|er)|shopping|forum|vr\s+|nexus|brookefields|prozone|lulu)\b/i,
    matchPattern: /\b(shopping\s*malls?|malls?|shopping\s*cent(?:re|er)s?)\b/i,
    rejectPattern: /\b(park|garden|hospital|clinic|laptop\s*repair|mobile\s*repair|petrol|fuel|barber|butcher|vegetable)\b/i,
  },
  {
    key: 'petrol_pumps',
    serviceCategory: 'Petrol Pumps',
    categoryTitle: 'Petrol Pumps',
    searchTerms: ['petrol pump', 'fuel station', 'gas station'],
    osmTags: ['[amenity=fuel]'],
    allowedOsmTypes: ['fuel', 'charging_station'],
    rejectOsmTypes: ['park', 'hospital', 'clinic', 'restaurant', 'mall', 'hairdresser', 'supermarket'],
    positiveNamePattern: /\b(petrol|fuel|gas|diesel|bunk|indian\s*oil|bharat\s*petroleum|hpcl|bpcl|iocl|shell|nayara|essar|reliance\s*petro)\b/i,
    matchPattern: /\b(petrol\s*pumps?|petrol\s*stations?|gas\s*stations?|fuel\s*stations?|petrol\s*bunks?)\b/i,
    rejectPattern: /\b(park|garden|laptop|computer|mobile|hospital|clinic|cinema|theatre|restaurant|mall|barber|salon)\b/i,
  },
  {
    key: 'cinemas',
    serviceCategory: 'Cinema Theatres',
    categoryTitle: 'Cinema Theatres',
    searchTerms: ['cinema', 'theatre', 'multiplex'],
    osmTags: ['[amenity=cinema]'],
    allowedOsmTypes: ['cinema', 'theatre'],
    rejectOsmTypes: ['hospital', 'clinic', 'pharmacy', 'fuel', 'park', 'hairdresser'],
    positiveNamePattern: /\b(cinema|cinemas|theatre|theater|multiplex|inox|pvr|imax|talkies|movieland|miraj)\b/i,
    matchPattern: /\b(cinemas?|theatres?|theaters?|multiplex(?:es)?|movies?|films?)\b/i,
    rejectPattern: /\b(hospital|clinic|dispensary|doctor|pharma|medical|health|laptop|computer|park|petrol|barber)\b/i,
  },
  {
    key: 'hospitals',
    serviceCategory: 'Hospitals',
    categoryTitle: 'Hospitals',
    searchTerms: ['hospital', 'clinic'],
    osmTags: ['[amenity=hospital]', '[amenity=clinic]'],
    allowedOsmTypes: ['hospital', 'clinic', 'doctors'],
    rejectOsmTypes: ['cinema', 'theatre', 'restaurant', 'cafe', 'park', 'mall', 'fuel', 'hairdresser'],
    positiveNamePattern: /\b(hospital|clinic|medical|healthcare|nursing\s*home|polyclinic|infirmary|kmch|psg|ganga|apollo)\b/i,
    matchPattern: /\b(hospitals?|clinics?|doctors?|cardiolog\w*|dermatolog\w*|medical\s*cent(?:re|er)s?|healthcare|dentists?)\b/i,
    rejectPattern: /\b(cinema|theatre|theater|multiplex|phone|laptop|computer|restaurant|park|mall|petrol|barber|salon)\b/i,
  },
  {
    key: 'restaurants',
    serviceCategory: 'Restaurants',
    categoryTitle: 'Restaurants',
    searchTerms: ['restaurant', 'cafe'],
    osmTags: ['[amenity=restaurant]', '[amenity=cafe]', '[amenity=fast_food]'],
    allowedOsmTypes: ['restaurant', 'cafe', 'fast_food', 'food_court'],
    rejectOsmTypes: ['hospital', 'clinic', 'pharmacy', 'fuel', 'park', 'hairdresser', 'butcher', 'copyshop'],
    positiveNamePattern: /\b(restaurant|cafe|kitchen|bistro|dhaba|mess|bhavan|annapoorna|anandhaas|haribhavanam|biryani|briyani|dining|eatery|foods?|bakery|grill)\b/i,
    matchPattern: /\b(restaurants?|din(?:e|ing)|cafes?|food\s*courts?|bistros?|dhabas?|eater(?:y|ies))\b/i,
    rejectPattern: /\b(hospital|clinic|dispensary|theatre|cinema|laptop|mobile|park|petrol|barber|salon)\b/i,
  },
  {
    key: 'hotels',
    serviceCategory: 'Hotels',
    categoryTitle: 'Hotels',
    searchTerms: ['hotel', 'lodge', 'resort'],
    osmTags: ['[tourism=hotel]', '[tourism=guest_house]'],
    allowedOsmTypes: ['hotel', 'guest_house', 'resort', 'motel', 'hostel'],
    rejectOsmTypes: ['hospital', 'clinic', 'fuel', 'park', 'hairdresser'],
    positiveNamePattern: /\b(hotel|residency|inn|lodge|resort|suites|palace|grand|taj|radisson|marriott)\b/i,
    matchPattern: /\b(hotels?|lodges?|resorts?)\b/i,
    rejectPattern: /\b(hospital|clinic|laptop|mobile|repair|park|petrol|barber)\b/i,
  },
  {
    key: 'laptop_repair',
    serviceCategory: 'Laptop Repair Centres',
    categoryTitle: 'Laptop Repair Centres',
    searchTerms: ['laptop repair', 'computer repair', 'computer shop', 'computer service', 'laptop store'],
    osmTags: ['[shop=computer]', '[craft=electronics_repair]'],
    allowedOsmTypes: ['computer', 'electronics', 'electronics_repair', 'it', 'laptop'],
    rejectOsmTypes: ['hospital', 'clinic', 'park', 'restaurant', 'cafe', 'cinema', 'mall', 'fuel', 'hairdresser', 'greengrocer', 'butcher'],
    positiveNamePattern: /\b(laptop|computer|pc|dell|hp|lenovo|asus|acer|macbook|apple|tech|systems|infotech|solutions|service|repair)\b/i,
    matchPattern: /\b(laptop|computer|dell\s*repair|pc\s*repair)\b/i,
    rejectPattern: /\b(hospital|clinic|dispensary|doctor|pharma|medical|health|park|garden|cinema|theatre|restaurant|mall|petrol|barber|salon|vegetable|butcher)\b/i,
  },
  {
    key: 'mobile_repair',
    serviceCategory: 'Mobile Phone Service Centres',
    categoryTitle: 'Mobile Phone Service Centres',
    searchTerms: ['mobile repair', 'mobile service', 'phone repair', 'mobiles', 'electronics repair'],
    osmTags: ['[shop=mobile_phone]', '[craft=electronics_repair]'],
    allowedOsmTypes: ['mobile_phone', 'electronics', 'electronics_repair'],
    rejectOsmTypes: ['hospital', 'clinic', 'park', 'restaurant', 'cafe', 'cinema', 'mall', 'fuel', 'hairdresser', 'greengrocer', 'butcher'],
    positiveNamePattern: /\b(mobile|phone|smartphone|cell|telecom|communications|apple|samsung|vivo|oppo|realme|oneplus|xiaomi|mi|service|repair)\b/i,
    matchPattern: /\b(mobile|phone(?!\s*numbers?\b)|smartphone|iphone|android|cell\s*phone)\b/i,
    rejectPattern: /\b(hospital|clinic|dispensary|doctor|pharma|medical|health|park|garden|cinema|theatre|restaurant|mall|petrol|barber|salon)\b/i,
  },
  {
    key: 'pharmacies',
    serviceCategory: 'Pharmacies',
    categoryTitle: 'Pharmacies',
    searchTerms: ['pharmacy', 'medical shop', 'chemist'],
    osmTags: ['[amenity=pharmacy]', '[shop=chemist]'],
    allowedOsmTypes: ['pharmacy', 'chemist'],
    rejectOsmTypes: ['cinema', 'theatre', 'restaurant', 'park', 'mall', 'fuel', 'hairdresser'],
    positiveNamePattern: /\b(pharmacy|medicals?|chemist|apollo\s*pharmacy|medplus|drug\s*store|pharma)\b/i,
    matchPattern: /\b(pharmac(?:y|ies)|medical\s*shops?|chemists?)\b/i,
    rejectPattern: /\b(cinema|theatre|laptop|mobile|park|mall|petrol|barber)\b/i,
  },
  {
    key: 'banks_atms',
    serviceCategory: 'Banks & ATMs',
    categoryTitle: 'Banks & ATMs',
    searchTerms: ['bank', 'atm'],
    osmTags: ['[amenity=bank]', '[amenity=atm]'],
    allowedOsmTypes: ['bank', 'atm'],
    rejectOsmTypes: ['cinema', 'restaurant', 'park', 'hospital', 'hairdresser'],
    positiveNamePattern: /\b(bank|atm|sbi|hdfc|icici|axis|canara|indian\s*bank|kotak|union\s*bank)\b/i,
    matchPattern: /\b(atms?|banks?)\b/i,
    rejectPattern: /\b(cinema|theatre|laptop|mobile|park|restaurant|hospital|barber)\b/i,
  },
  {
    key: 'gyms',
    serviceCategory: 'Gyms & Fitness Centres',
    categoryTitle: 'Gyms & Fitness Centres',
    searchTerms: ['gym', 'fitness center'],
    osmTags: ['[leisure=fitness_centre]'],
    allowedOsmTypes: ['fitness_centre', 'sports_centre'],
    rejectOsmTypes: ['cinema', 'hospital', 'restaurant', 'fuel', 'hairdresser'],
    positiveNamePattern: /\b(gym|fitness|crossfit|workout|barbell|gold'?s\s*gym|cult\.?fit)\b/i,
    matchPattern: /\b(gyms?|fitness\s*(?:cent(?:re|er)s?|clubs?))\b/i,
    rejectPattern: /\b(cinema|theatre|laptop|mobile|hospital|petrol|barber)\b/i,
  },
  {
    key: 'supermarkets',
    serviceCategory: 'Supermarkets',
    categoryTitle: 'Supermarkets',
    searchTerms: ['supermarket', 'grocery store'],
    osmTags: ['[shop=supermarket]', '[shop=convenience]'],
    allowedOsmTypes: ['supermarket', 'convenience', 'department_store'],
    rejectOsmTypes: ['hospital', 'clinic', 'cinema', 'fuel', 'hairdresser'],
    positiveNamePattern: /\b(supermarket|mart|hypermarket|grocery|dmart|reliance\s*smart|more\s*supermarket|nilgiris|kannan)\b/i,
    matchPattern: /\b(supermarkets?|grocery\s*stores?|grocer(?:y|ies)|hypermarkets?)\b/i,
    rejectPattern: /\b(hospital|clinic|laptop|mobile|cinema|petrol|barber)\b/i,
  },
  {
    key: 'electricians',
    serviceCategory: 'Electricians',
    categoryTitle: 'Electricians',
    searchTerms: ['electrician'],
    osmTags: ['[craft=electrician]'],
    allowedOsmTypes: ['electrician'],
    matchPattern: /\b(electricians?|electrical)\b/i,
    rejectPattern: /\b(hospital|clinic|park|cinema|restaurant|barber)\b/i,
  },
  {
    key: 'plumbers',
    serviceCategory: 'Plumbers',
    categoryTitle: 'Plumbers',
    searchTerms: ['plumber'],
    osmTags: ['[craft=plumber]'],
    allowedOsmTypes: ['plumber'],
    matchPattern: /\b(plumbers?|plumbing)\b/i,
    rejectPattern: /\b(hospital|clinic|park|cinema|restaurant|barber)\b/i,
  },
  {
    key: 'automobile_service',
    serviceCategory: 'Automobile Service & Repair',
    categoryTitle: 'Automobile Service Centres',
    searchTerms: ['car repair', 'auto repair', 'car service center', 'automobile workshop'],
    osmTags: ['[shop=car_repair]', '[craft=car_repair]'],
    allowedOsmTypes: ['car_repair', 'tyres', 'car'],
    matchPattern: /\b(automobile\s*service|car\s*(?:repair|service|garage|mechanic)|auto\s*repair|vehicle\s*service)\b/i,
    rejectPattern: /\b(hospital|clinic|park|cinema|restaurant|barber)\b/i,
  },
  {
    key: 'ac_repair',
    serviceCategory: 'AC & Appliance Repair',
    categoryTitle: 'AC & Appliance Repair Services',
    searchTerms: ['ac repair', 'air conditioner repair', 'appliance repair'],
    osmTags: ['[shop=appliance]', '[craft=hvac]', '[shop=electronics]'],
    allowedOsmTypes: ['appliance', 'hvac', 'electronics'],
    matchPattern: /\b(ac\s*repair|air\s*conditioner\s*repair|appliance\s*repair)\b/i,
    rejectPattern: /\b(hospital|clinic|park|cinema|restaurant|barber)\b/i,
  },
  {
    key: 'service_centres',
    serviceCategory: 'Service Centres',
    categoryTitle: 'Service Centres',
    searchTerms: ['service center', 'repair shop'],
    matchPattern: /\b(service\s*cent(?:re|er)s?|repair\s*(?:cent(?:re|er)s?|shops?))\b/i,
    rejectPattern: /\b(hospital|clinic|park|cinema|restaurant|barber)\b/i,
  },
  // STEP 1 — New categories added for tourist places, healthcare, education, and ATMs
  {
    key: 'tourist_attractions',
    serviceCategory: 'Tourist Attractions',
    categoryTitle: 'Tourist Attractions',
    searchTerms: ['tourist attraction', 'tourist place', 'attraction', 'place of interest', 'places to visit'],
    osmTags: ['[tourism=attraction]', '[tourism=museum]', '[tourism=viewpoint]', '[tourism=zoo]', '[tourism=gallery]', '[tourism=theme_park]', '[historic=monument]', '[historic=memorial]', '[historic=castle]', '[historic=archaeological_site]', '[historic=fort]'],
    allowedOsmTypes: ['attraction', 'museum', 'viewpoint', 'zoo', 'gallery', 'theme_park', 'monument', 'memorial', 'castle', 'archaeological_site', 'fort'],
    rejectOsmTypes: ['hospital', 'clinic', 'fuel', 'hairdresser', 'restaurant', 'fast_food', 'supermarket', 'mall'],
    positiveNamePattern: /\b(monument|memorial|museum|fort|palace|temple|shrine|archaeological|heritage|viewpoint|observatory|waterfall|lake|beach|garden|botanical|zoo|gallery|art\s*gallery|nature\s*reserve|wildlife|national\s*park|attraction|landmark|historic|ruins|castle)\b/i,
    matchPattern: /\b(tourist\s*(?:attraction|place|spot|site|destination)s?|places?\s*(?:of\s*interest|to\s*visit)|attractions?|(?:heritage|historic)\s*sites?|sightseeing|landmarks?)\b/i,
    rejectPattern: /\b(hospital|clinic|pharmacy|laptop|computer|mobile|repair|petrol|fuel|barber|salon|supermarket|grocery|restaurant|cafe|fast\s*food|mall|office|administrative|police)\b/i,
    rejectOsmTags: [
      '[office=*]',
      '[amenity=police]',
      '[amenity=school]',
      '[amenity=college]',
      '[amenity=university]',
      '[place=city]',
      '[place=town]',
      '[place=village]',
      '[place=suburb]',
    ],
    rejectNamePattern: /\b(?:placement\s+cell|police(?:\s+(?:check\s*post|station))?|check\s*post|office|administrative|school|college|university|institute)\b/i,
  },
  {
    key: 'museums',
    serviceCategory: 'Museums',
    categoryTitle: 'Museums',
    searchTerms: ['museum'],
    osmTags: ['[tourism=museum]'],
    allowedOsmTypes: ['museum'],
    rejectOsmTypes: ['hospital', 'clinic', 'fuel', 'hairdresser', 'restaurant', 'fast_food'],
    positiveNamePattern: /\b(museum|gallery|exhibition|archive|heritage|artefact)\b/i,
    matchPattern: /\b(museums?)\b/i,
    rejectPattern: /\b(hospital|clinic|pharmacy|laptop|mobile|repair|petrol|barber|salon|restaurant|office)\b/i,
  },
  {
    key: 'historical_monuments',
    serviceCategory: 'Historical Monuments',
    categoryTitle: 'Historical Monuments',
    searchTerms: ['historical monument', 'monument', 'historic site', 'heritage site'],
    osmTags: ['[historic=monument]', '[historic=memorial]', '[historic=castle]', '[historic=fort]', '[historic=archaeological_site]', '[historic=ruins]'],
    allowedOsmTypes: ['monument', 'memorial', 'castle', 'fort', 'archaeological_site', 'ruins'],
    rejectOsmTypes: ['hospital', 'clinic', 'fuel', 'hairdresser', 'restaurant', 'fast_food', 'supermarket'],
    positiveNamePattern: /\b(monument|memorial|fort|castle|ruins|archaeological|heritage|historic|war\s*memorial|pillar|arch|stupa|cenotaph)\b/i,
    matchPattern: /\b(historical?\s*monuments?|monuments?|(?:heritage|historic)\s*sites?|(?:historic|heritage)\s*monuments?)\b/i,
    rejectPattern: /\b(hospital|clinic|pharmacy|laptop|mobile|repair|petrol|barber|salon|restaurant|office|administrative|police)\b/i,
  },
  {
    key: 'viewpoints',
    serviceCategory: 'Viewpoints',
    categoryTitle: 'Viewpoints',
    searchTerms: ['viewpoint', 'scenic spot', 'lookout point'],
    osmTags: ['[tourism=viewpoint]'],
    allowedOsmTypes: ['viewpoint'],
    rejectOsmTypes: ['hospital', 'clinic', 'fuel', 'hairdresser', 'restaurant', 'fast_food'],
    positiveNamePattern: /\b(viewpoint|view\s*point|scenic|lookout|overlook|hilltop|summit|peak|vista)\b/i,
    matchPattern: /\b(viewpoints?|view\s*points?|scenic\s*spots?|lookout\s*points?|scenic\s*views?)\b/i,
    rejectPattern: /\b(hospital|clinic|pharmacy|laptop|mobile|repair|petrol|barber|salon|restaurant|office)\b/i,
  },
  {
    key: 'zoos',
    serviceCategory: 'Zoos',
    categoryTitle: 'Zoos & Wildlife Parks',
    searchTerms: ['zoo', 'wildlife park', 'animal park'],
    osmTags: ['[tourism=zoo]'],
    allowedOsmTypes: ['zoo'],
    rejectOsmTypes: ['hospital', 'clinic', 'fuel', 'hairdresser', 'restaurant', 'fast_food'],
    positiveNamePattern: /\b(zoo|zoological|wildlife|safari|animal\s*park|aviaries?|aquarium)\b/i,
    matchPattern: /\b(zoos?|zoological\s*(?:gardens?|parks?)|wildlife\s*(?:parks?|reserves?)|animal\s*parks?)\b/i,
    rejectPattern: /\b(hospital|clinic|pharmacy|laptop|mobile|repair|petrol|barber|salon|restaurant|office)\b/i,
  },
  {
    key: 'nature_reserves',
    serviceCategory: 'Nature Reserves',
    categoryTitle: 'Nature Reserves & Sanctuaries',
    searchTerms: ['nature reserve', 'wildlife reserve', 'sanctuary', 'national park'],
    osmTags: ['[leisure=nature_reserve]'],
    allowedOsmTypes: ['nature_reserve'],
    rejectOsmTypes: ['hospital', 'clinic', 'fuel', 'hairdresser', 'restaurant', 'fast_food'],
    positiveNamePattern: /\b(nature\s*reserve|wildlife\s*sanctuary|national\s*park|bird\s*sanctuary|tiger\s*reserve|biosphere|protected\s*area|reserve\s*forest)\b/i,
    matchPattern: /\b(nature\s*reserves?|wildlife\s*(?:reserves?|sanctuaries?)|sanctuaries?|national\s*parks?|biosphere\s*reserves?)\b/i,
    rejectPattern: /\b(hospital|clinic|pharmacy|laptop|mobile|repair|petrol|barber|salon|restaurant|office)\b/i,
  },
  {
    key: 'galleries',
    serviceCategory: 'Art Galleries',
    categoryTitle: 'Art Galleries',
    searchTerms: ['gallery', 'art gallery'],
    osmTags: ['[tourism=gallery]'],
    allowedOsmTypes: ['gallery'],
    rejectOsmTypes: ['hospital', 'clinic', 'fuel', 'hairdresser', 'restaurant', 'fast_food'],
    positiveNamePattern: /\b(gallery|art\s*gallery|exhibition|studio|artspace|arts?\s*centre)\b/i,
    matchPattern: /\b(gallerys?|galleries|art\s*gallerys?|art\s*galleries)\b/i,
    rejectPattern: /\b(hospital|clinic|pharmacy|laptop|mobile|repair|petrol|barber|salon|restaurant|office)\b/i,
  },
  {
    key: 'theme_parks',
    serviceCategory: 'Theme Parks',
    categoryTitle: 'Theme Parks & Amusement Parks',
    searchTerms: ['theme park', 'amusement park'],
    osmTags: ['[leisure=theme_park]'],
    allowedOsmTypes: ['theme_park'],
    rejectOsmTypes: ['hospital', 'clinic', 'fuel', 'hairdresser', 'restaurant', 'fast_food'],
    positiveNamePattern: /\b(theme\s*park|amusement\s*park|fun\s*park|water\s*park|adventure\s*park|entertainment\s*park|funland|wonderland)\b/i,
    matchPattern: /\b(theme\s*parks?|amusement\s*parks?|fun\s*parks?|water\s*parks?|adventure\s*parks?)\b/i,
    rejectPattern: /\b(hospital|clinic|pharmacy|laptop|mobile|repair|petrol|barber|salon|restaurant|office)\b/i,
  },
  {
    key: 'dental_clinics',
    serviceCategory: 'Dental Clinics',
    categoryTitle: 'Dental Clinics',
    searchTerms: ['dental clinic', 'dentist', 'dental hospital'],
    osmTags: ['[healthcare=dentist]', '[amenity=dentist]'],
    allowedOsmTypes: ['dentist'],
    rejectOsmTypes: ['cinema', 'theatre', 'restaurant', 'park', 'mall', 'fuel', 'hairdresser'],
    positiveNamePattern: /\b(dental|dentist|orthodontic|oral|teeth|tooth|smile|maxillofacial)\b/i,
    matchPattern: /\b(dental\s*clinics?|dentists?|dental\s*hospitals?|orthodontists?|oral\s*clinics?)\b/i,
    rejectPattern: /\b(cinema|theatre|laptop|mobile|park|mall|petrol|barber|restaurant|salon)\b/i,
  },
  {
    key: 'atms',
    serviceCategory: 'ATMs',
    categoryTitle: 'ATMs',
    searchTerms: ['atm', 'cash machine'],
    osmTags: ['[amenity=atm]'],
    allowedOsmTypes: ['atm'],
    rejectOsmTypes: ['cinema', 'theatre', 'restaurant', 'park', 'mall', 'fuel', 'hairdresser'],
    positiveNamePattern: /\b(atm|cash\s*machine|automated\s*teller|sbi|hdfc|icici|axis|canara)\b/i,
    matchPattern: /\b(atms?|cash\s*machines?|automated\s*tellers?)\b/i,
    rejectPattern: /\b(cinema|theatre|laptop|mobile|park|restaurant|hospital|barber)\b/i,
  },
  {
    key: 'libraries',
    serviceCategory: 'Libraries',
    categoryTitle: 'Libraries',
    searchTerms: ['library', 'public library'],
    osmTags: ['[amenity=library]'],
    allowedOsmTypes: ['library'],
    rejectOsmTypes: ['cinema', 'theatre', 'restaurant', 'park', 'mall', 'fuel', 'hairdresser'],
    positiveNamePattern: /\b(library|libraries|public\s*library|reading\s*room|book\s*centre|bibliotheca)\b/i,
    matchPattern: /\b(librar(?:y|ies)|public\s*librar(?:y|ies))\b/i,
    rejectPattern: /\b(cinema|theatre|laptop|mobile|park|restaurant|hospital|barber)\b/i,
  },
  {
    key: 'schools',
    serviceCategory: 'Schools',
    categoryTitle: 'Schools',
    searchTerms: ['school', 'primary school', 'secondary school'],
    osmTags: ['[amenity=school]'],
    allowedOsmTypes: ['school'],
    rejectOsmTypes: ['cinema', 'theatre', 'restaurant', 'park', 'mall', 'fuel', 'hairdresser', 'hospital'],
    positiveNamePattern: /\b(school|primary|secondary|high\s*school|cbse|matriculation|convent|vidyalaya)\b/i,
    matchPattern: /\b(schools?|primary\s*schools?|secondary\s*schools?|high\s*schools?|matriculation\s*schools?)\b/i,
    rejectPattern: /\b(cinema|theatre|laptop|mobile|park|restaurant|hospital|barber|university|college)\b/i,
  },
  {
    key: 'colleges',
    serviceCategory: 'Colleges',
    categoryTitle: 'Colleges',
    searchTerms: ['college'],
    osmTags: ['[amenity=college]'],
    allowedOsmTypes: ['college'],
    rejectOsmTypes: ['cinema', 'theatre', 'restaurant', 'park', 'mall', 'fuel', 'hairdresser', 'hospital'],
    positiveNamePattern: /\b(college|polytechnic|arts\s*college|science\s*college|engineering\s*college)\b/i,
    matchPattern: /\b(colleges?|polytechnics?)\b/i,
    rejectPattern: /\b(cinema|theatre|laptop|mobile|park|restaurant|hospital|barber|university|school)\b/i,
  },
  {
    key: 'universities',
    serviceCategory: 'Universities',
    categoryTitle: 'Universities',
    searchTerms: ['university', 'higher education'],
    osmTags: ['[amenity=university]'],
    allowedOsmTypes: ['university'],
    rejectOsmTypes: ['cinema', 'theatre', 'restaurant', 'park', 'mall', 'fuel', 'hairdresser', 'hospital'],
    positiveNamePattern: /\b(university|deemed\s*university|institute\s*of\s*technology|iit|nit|iim|autonomous\s*college)\b/i,
    matchPattern: /\b(universities?|(?:deemed\s*)?universities?|(?:institutes?\s+of\s+technology)|iits?|nits?)\b/i,
    rejectPattern: /\b(cinema|theatre|laptop|mobile|park|restaurant|hospital|barber|school|college)\b/i,
  },
  {
    key: 'resorts',
    serviceCategory: 'Resorts',
    categoryTitle: 'Resorts',
    searchTerms: ['resort', 'resort hotel'],
    osmTags: ['[tourism=resort]'],
    allowedOsmTypes: ['resort'],
    rejectOsmTypes: ['hospital', 'clinic', 'fuel', 'park', 'hairdresser'],
    positiveNamePattern: /\b(resort|eco\s*resort|beach\s*resort|hill\s*resort|spa\s*resort|wildlife\s*resort|luxury\s*resort)\b/i,
    matchPattern: /\b(resorts?)\b/i,
    rejectPattern: /\b(hospital|clinic|laptop|mobile|repair|park|petrol|barber|hotel)\b/i,
  },
  {
    key: 'guest_houses',
    serviceCategory: 'Guest Houses',
    categoryTitle: 'Guest Houses',
    searchTerms: ['guest house', 'guesthouse', 'homestay'],
    osmTags: ['[tourism=guest_house]'],
    allowedOsmTypes: ['guest_house'],
    rejectOsmTypes: ['hospital', 'clinic', 'fuel', 'park', 'hairdresser'],
    positiveNamePattern: /\b(guest\s*house|guesthouse|home\s*stay|homestay|b\s*&\s*b|bed\s*and\s*breakfast|inn|lodge)\b/i,
    matchPattern: /\b(guest\s*houses?|guesthouses?|home\s*stays?|homestays?)\b/i,
    rejectPattern: /\b(hospital|clinic|laptop|mobile|repair|park|petrol|barber|hotel)\b/i,
  },
];

/**
 * Extracts the explicit local place/service category from user text.
 * Returns null if no category is mentioned (e.g., pure follow-up like "Show the closest three").
 */
export function extractLocalCategory(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return null;

  const servicePrefix = lower
    .replace(/[?.!,;]+/g, ' ')
    .replace(/\s+(?:near|around|beside|opposite|in|at)\s+(?!me\b|here\b|my\b).+$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (servicePrefix && servicePrefix !== lower) {
    for (const cat of LOCAL_CATEGORY_CATALOG) {
      if (cat.matchPattern.test(servicePrefix)) {
        return { ...cat };
      }
    }
  }

  for (const cat of LOCAL_CATEGORY_CATALOG) {
    if (cat.matchPattern.test(lower)) {
      return { ...cat };
    }
  }

  // Generic noun-phrase extraction for any other explicit place search (e.g. "5 bookstores near me")
  const genericMatch = lower.match(
    /\b(?:find|search(?:\s+for)?|look\s+for|locate|show(?:\s+me)?|tell\s+me(?:\s+the)?|give\s+me(?:\s+the)?|list)\s+(?:the\s+)?(?:nearest\s+|closest\s+|top\s+|best\s+)?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)?\s*([a-z][a-z\s]{2,28}?)\s+(?:near\s+me|nearby|around\s+me|in\s+[a-z]|at\s+[a-z])/i
  );
  if (genericMatch && genericMatch[1]) {
    const rawNoun = genericMatch[1].trim();
    const stopWords = new Set(['more', 'other', 'another', 'ones', 'results', 'options', 'places', 'centres', 'centers', 'locations', 'closest', 'nearest', 'first', 'second', 'third']);
    if (!stopWords.has(rawNoun) && rawNoun.length >= 3) {
      const titled = rawNoun
        .split(/\s+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
      return {
        key: `custom:${rawNoun}`,
        serviceCategory: titled,
        categoryTitle: titled,
        searchTerms: [rawNoun],
        rejectPattern: null,
      };
    }
  }

  return null;
}

class LocalServiceResearcher {
  constructor() {
    this.name = 'LocalServiceResearcher';
    this.nominatimBase = 'https://nominatim.openstreetmap.org';
    this.photonBase = 'https://photon.komoot.io';
    this.overpassBase = 'https://overpass-api.de/api/interpreter';
    this.userAgent = 'DOERA-AI-Local-Research/3.0 (contact@doera.ai)';
    this.conversationResultsCache = new Map();
    this.inFlightSearches = new Map();
  }

  /**
   * Step 9: Compute a stable deduplication key for a parsed provider.
   * Uses osmId when available, falls back to coordinate+name hash.
   */
  getProviderDedupeKey(parsed) {
    if (!parsed) return null;
    if (parsed.osmId) return String(parsed.osmId);
    if (parsed.location?.lat != null && parsed.location?.lng != null) {
      const coordKey = `${Math.round(parsed.location.lat * 10000)},${Math.round(parsed.location.lng * 10000)}`;
      const nameKey = (parsed.businessName || '').slice(0, 15).toLowerCase().replace(/\s+/g, '');
      return `${coordKey}_${nameKey}`;
    }
    return (parsed.businessName || '').toLowerCase();
  }

  buildSearchCacheKey(params, userRequest = '') {
    const origin = params?.center
      ? `${Number(params.center.lat).toFixed(5)},${Number(params.center.lng).toFixed(5)}`
      : 'NO_COORDINATES';
    return JSON.stringify({
      version: 2,
      category: params?.categoryKey || 'local_services',
      exactName: params?.exactBusinessName || params?.brandQuery || null,
      locality: params?.targetLocation || 'NO_LOCATION',
      origin,
      radiusKm: params?.radiusKm ?? null,
      explicitRadius: Boolean(params?.hasExplicitRadius),
      count: params?.targetCount ?? null,
      locationSource: params?.locationSource || 'unknown',
      locationPrecision: params?.locationPrecision || 'unknown',
      locationAccuracyMeters: params?.locationAccuracyMeters ?? null,
      serviceRequirement: params?.serviceRequirement || null,
    });
  }

  async getMongoSearchCache(cacheKey) {
    if (LocationSearchCache.db?.readyState !== 1) return null;
    try {
      const record = await LocationSearchCache.findOne({
        key: cacheKey,
        expiresAt: { $gt: new Date() },
      }).lean();
      return record?.payload || null;
    } catch (error) {
      logger.warn('[Local Service Researcher] Mongo search-cache read failed:', error.message);
      return null;
    }
  }

  async setMongoSearchCache(cacheKey, payload, ttlSeconds = 21600) {
    if (LocationSearchCache.db?.readyState !== 1) return;
    try {
      await LocationSearchCache.findOneAndUpdate(
        { key: cacheKey },
        { $set: { payload, expiresAt: new Date(Date.now() + ttlSeconds * 1000) } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } catch (error) {
      logger.warn('[Local Service Researcher] Mongo search-cache write failed:', error.message);
    }
  }

  async searchBusinessCatalog(params) {
    if (BusinessPlace.db?.readyState !== 1 || !params?.categoryKey || params.categoryKey === 'local_services') {
      return [];
    }

    const categoryQuery = { categoryKey: params.categoryKey };
    const center = validateCoordinates(params.center?.lat, params.center?.lng);
    if (center.valid) {
      categoryQuery.location = {
        $near: {
          $geometry: {
            type: 'Point',
            coordinates: [center.lng, center.lat],
          },
          $maxDistance: Math.max(0, Number(params.radiusKm) || 0) * 1000,
        },
      };
    } else if (params.targetCity) {
      categoryQuery.city = new RegExp(
        `^${String(params.targetCity).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
        'i'
      );
    } else {
      return [];
    }

    const requestedCount = Math.max(1, Math.min(Number(params.targetCount) || 5, 20));
    const exactName = normalizeBusinessName(params.exactBusinessName || params.brandQuery || '');
    const exactPlaces = exactName
      ? await BusinessPlace.find({ ...categoryQuery, nameNormalized: exactName }).limit(requestedCount).lean()
      : [];
    const categoryPlaces = await BusinessPlace.find(categoryQuery).limit(requestedCount * 10).lean();
    const places = [
      ...new Map([...exactPlaces, ...categoryPlaces].map((place) => [place.sourceId, place])).values(),
    ];

    return places.flatMap((place) => {
      const coordinates = place.location?.coordinates;
      if (!Array.isArray(coordinates) || coordinates.length !== 2) return [];
      const [lng, lat] = coordinates;
      if (!validateCoordinates(lat, lng).valid) return [];
      const distanceKmNum = center.valid ? calculateHaversineDistance(center.lat, center.lng, lat, lng) : null;
      return [{
        businessName: place.name,
        category: params.categoryTitle,
        address: place.address || [place.locality, place.city].filter(Boolean).join(', ') || place.name,
        city: place.city || params.targetCity || '',
        location: { lat, lng },
        osmClass: place.osmType ? 'OSM' : null,
        osmType: place.osmType,
        sourceTags: place.tags || {},
        distanceKmNum,
        distanceKm: formatDistanceLabel(distanceKmNum),
        distance: distanceKmNum === null ? 'Distance unavailable' : `${formatDistanceLabel(distanceKmNum)} away`,
        phone: place.phone || null,
        website: place.website || null,
        rating: null,
        reviewsCount: null,
        source: place.source,
        sourceUrl: place.sourceUrl,
        dataSource: 'OPENSTREETMAP',
        retrievedAt: place.sourceUpdatedAt || place.updatedAt || place.importedAt,
        verificationStatus: VERIFICATION_STATUSES.NOT_INDEPENDENTLY_VERIFIED,
        isBrandMatch: isExactBusinessNameMatch(
          place.name,
          params.exactBusinessName || params.brandQuery
        ),
      }];
    });
  }

  /**
   * Main entry point: Performs comprehensive local service research
   * STRICT ANTI-TRANSACTION POLICY:
   * - Zero bookings, zero appointments, zero purchases, zero automatic calls/emails.
   * - Never creates fictional businesses to meet requested count.
   * - Retains actual provider coordinates, calculates real Haversine distances, sorts by nearest.
   */
  async researchLocalServices(taskContext) {
    const userRequest = taskContext.userRequest || '';
    const userLocation = taskContext.userLocation || null;
    const requestId = taskContext.requestId || `req-${Date.now().toString(36)}`;
    const conversationId = taskContext.conversationId || taskContext.conversation?._id?.toString() || 'default-conv';
    const startedAt = new Date();

    // Diagnostics Point 5 & Point 6
    logger.info(`[DIAGNOSTICS][Point 5] Local Service Research location object [${requestId}]: ${JSON.stringify(userLocation || null)}`);
    logger.info(`[DIAGNOSTICS][Point 6] n8n input [${requestId}]: N/A (Local Service Research operates under strict zero-transaction guarantee; no external automation dispatch).`);

    // 0. Intelligent Conversation Memory & Follow-up Routing
    const lastResearchResults =
      taskContext.lastResearchResults ||
      taskContext.previousResults ||
      this.conversationResultsCache.get(conversationId) ||
      null;

    // Explicit new category or explicit new city ALWAYS overrides stale follow-up flags
    const explicitCategory = extractLocalCategory(userRequest);
    const prevCategoryKey =
      lastResearchResults?.categoryKey ||
      extractLocalCategory(lastResearchResults?.serviceCategory || lastResearchResults?.categoryTitle || '')?.key ||
      null;
    const categoryChanged = Boolean(explicitCategory && prevCategoryKey && explicitCategory.key !== prevCategoryKey);
    const hasExplicitNewPlace =
      /\b(?:in|at)\s+(?!me\b|here\b)[a-z]{3,}/i.test(userRequest) &&
      !/\b(?:within|less than)\s+\d+/i.test(userRequest);

    const isFollowUp =
      !categoryChanged &&
      !hasExplicitNewPlace &&
      Boolean(
        taskContext.isFollowUp ||
        taskContext.followUpType === 'LOCAL_RESEARCH_FOLLOW_UP' ||
        this.isFollowUpQuery(userRequest, lastResearchResults)
      );

    if (isFollowUp) {
      logger.info(`[Local Service Researcher] Follow-up detected for "${userRequest}". Answering from conversation memory without external API call.`);
      return this.processFollowUp({
        ...taskContext,
        requestId,
        conversationId,
        userRequest,
        lastResearchResults,
      });
    }

    // Preserve valid userLocation across "near me" category switches if caller didn't re-attach it
    const effectiveLocation =
      userLocation ||
      (/\bnear\s+me\b|\bnearby\b|\baround\s+me\b/i.test(userRequest) && lastResearchResults?.center
        ? {
            lat: lastResearchResults.center.lat,
            lng: lastResearchResults.center.lng,
            name: lastResearchResults.searchLocation,
            source: lastResearchResults.locationSource || 'browser_geolocation',
          }
        : null);

    logger.info(`[Local Service Researcher] Initiating verified research for: "${userRequest}"`);

    // 1. Understand request entities, location, requirements, and target count
    const effectiveUserRequest =
      hasExplicitNewPlace && !explicitCategory && lastResearchResults?.categoryTitle
        ? `${lastResearchResults.categoryTitle} ${userRequest}`
        : userRequest;
    const params = await this.extractResearchParameters(effectiveUserRequest, effectiveLocation);

    // If location is required ("near me") or relative/landmark reference cannot be resolved
    if (params.isLocationRequired) {
      const completedAt = new Date();
      const locationPrompt =
        params.locationReason === 'LANDMARK_NOT_RESOLVED'
          ? `I could not verify the landmark "${params.unresolvedLocation || 'that location'}" on the map. Please provide a city or a more specific area name so I can search nearby ${params.categoryTitle.toLowerCase()}.`
          : params.locationReason === 'LOCATION_NOT_RESOLVED'
            ? `I could not resolve the location "${params.unresolvedLocation || 'that area'}". Please specify a valid city, district, or locality name.`
            : params.locationReason === 'RELATIVE_LOCATION_UNRESOLVED'
              ? `I need a specific street, neighbourhood, or landmark address for "${params.relativeReference || 'your location'}" (or device location permission) so I can find genuinely nearby ${params.categoryTitle.toLowerCase()}.`
              : `I couldn't determine your current location. Please enter your area or city so I can find nearby ${params.categoryTitle.toLowerCase()}.`;
      logger.info(
        `[Local Service Researcher] Location required for "${userRequest}" but not available (${params.locationReason}). Prompting user.`
      );

      // Section 6 Diagnostic Logging
      logger.info(`[Local Service Researcher] Diagnostics:`, {
        requestId,
        originalQuery: userRequest,
        parsedCategory: params.serviceCategory,
        requestedCount: params.targetCount,
        locationSource: params.locationSource || 'none',
        hasValidCoordinates: false,
        searchRadius: `${params.radiusKm} km`,
        searchProviderName: 'OpenStreetMap Nominatim',
        providerRequestStatus: 'SKIPPED_LOCATION_REQUIRED',
        providerHttpStatus: null,
        rawResultsCount: 0,
        filteredResultsCount: 0,
        normalizedResultsCount: 0,
        finalApiStatus: 'LOCATION_REQUIRED',
      });

      return {
        status: 'LOCATION_REQUIRED',
        searchState: 'LOCATION_REQUIRED',
        userRequest,
        params,
        locationRequired: true,
        locationReason: params.locationReason,
        message: locationPrompt,
        providers: [],
        providersFound: 0,
        requestedCount: params.targetCount,
        startedAt,
        completedAt,
      };
    }

    // 2. Discover authentic providers with Mongo-backed cache and in-process deduplication
    const searchCacheKey = this.buildSearchCacheKey(params, userRequest);
    let cachedDiscovery = await this.getMongoSearchCache(searchCacheKey);
    let discoveryResult = null;
    if (cachedDiscovery?.providers) {
      discoveryResult = cachedDiscovery;
    } else if (this.inFlightSearches.has(searchCacheKey)) {
      discoveryResult = await this.inFlightSearches.get(searchCacheKey);
    } else {
      const searchPromise = this.discoverProviders(params, taskContext);
      this.inFlightSearches.set(searchCacheKey, searchPromise);
      try {
        discoveryResult = await searchPromise;
        if (discoveryResult && discoveryResult.searchState !== 'SEARCH_FAILED') {
          await this.setMongoSearchCache(searchCacheKey, discoveryResult);
        }
      } finally {
        this.inFlightSearches.delete(searchCacheKey);
      }
    }
    const rawProviders = discoveryResult.providers || [];
    const searchState = discoveryResult.searchState;
    const providerError = discoveryResult.error || null;
    const providerHttpStatus = discoveryResult.httpStatus || 200;

    // 3. Evaluate service suitability and evidence (Step 10: returns { confirmed, unverifiedCandidates })
    const evaluationResult = await this.evaluateProviders(rawProviders, params);
    const evaluatedProviders = evaluationResult.confirmed;
    const unverifiedCandidates = evaluationResult.unverifiedCandidates;

    // 4. Generate structured recommendation & summary
    const recommendation = this.buildRecommendation(evaluatedProviders, params);

    // 5. Assemble verified geographic map payload
    const locationData = this.buildLocationMapData(evaluatedProviders, params);

    // 6. Explicit anti-transaction guarantee
    const noContactGuarantee = 'Research completed. No business was contacted and no booking or transaction was made.';
    const limitations = this.buildResearchLimitations(params);

    const completedAt = new Date();

    if (conversationId && searchState !== 'SEARCH_FAILED' && evaluatedProviders.length > 0) {
      this.conversationResultsCache.set(conversationId, {
        conversationId,
        searchCacheKey: this.buildSearchCacheKey(params, userRequest),
        missionId: taskContext.taskId || taskContext.missionId || requestId,
        originalQuery: userRequest,
        categoryKey: params.categoryKey,
        serviceCategory: params.serviceCategory,
        categoryTitle: params.categoryTitle,
        searchLocation: params.targetLocation,
        locationSource: params.locationSource,
        searchRadius: params.radiusKm,
        center: params.center,
        providers: evaluatedProviders,
        recommendation,
        locationData,
        searchCompletionStatus: searchState,
        lastFocusedBusiness: evaluatedProviders[0] || null,
        updatedAt: completedAt,
      });
    }

    // Section 10 Diagnostic Logging
    logger.info(`[Local Service Researcher] Diagnostics:`, {
      requestId,
      conversationId,
      previousMissionId: null,
      executionType: 'NEW_LOCAL_SEARCH',
      responseType: 'NEW_LOCAL_SEARCH',
      showMap: true,
      showBusinessList: true,
      detectedIntent: 'NEW_SEARCH',
      followUpReferenceResolution: null,
      previousBusinessResultsCount: 0,
      newProviderApiCallMade: true,
      apiCallReason: 'User initiated a new business search or requested a different category/location',
      originalQuery: userRequest,
      parsedCategory: params.serviceCategory,
      requestedCount: params.targetCount,
      locationSource: params.locationSource,
      hasValidCoordinates: Boolean(params.center?.lat && params.center?.lng),
      searchRadius: `${params.radiusKm} km`,
      searchProviderName: 'OpenStreetMap Nominatim',
      providerRequestStatus: searchState === 'SEARCH_FAILED' ? 'ERROR' : 'SUCCESS',
      providerHttpStatus,
      rawResultsCount: rawProviders.length,
      filteredResultsCount: evaluatedProviders.length,
      normalizedResultsCount: evaluatedProviders.length,
      finalApiStatus: searchState,
      finalResponseStatus: searchState,
    });

    return {
      status: searchState === 'SEARCH_FAILED' ? 'SEARCH_FAILED' : 'completed',
      searchState,
      error: providerError,
      userRequest,
      params,
      responseType: 'NEW_LOCAL_SEARCH',
      presentationMode: {
        showBusinessList: true,
        showMap: true,
        mode: 'FULL_SEARCH',
      },
      showMap: true,
      showBusinessList: true,
      providers: evaluatedProviders,
      businesses: evaluatedProviders,
      unverifiedCandidates,
      providersFound: evaluatedProviders.length,
      requestedCount: params.targetCount,
      recommendation,
      locationData,
      limitations,
      noContactGuarantee,
      evidence: evaluatedProviders.map((p) => ({
        title: p.businessName,
        url: p.sourceUrl || p.website || (p.location?.lat ? `https://www.openstreetmap.org/?mlat=${p.location.lat}&mlon=${p.location.lng}` : null),
        source: p.source || 'OpenStreetMap Nominatim',
        verificationStatus: p.verificationStatus,
        retrievedAt: completedAt,
      })),
      startedAt,
      completedAt,
    };
  }

  /**
   * Extract business category, location, specific service requirements, and target count
   */
  async extractResearchParameters(text, userLocation) {
    const lower = text.toLowerCase();
    const understanding = classifyLocalRequest(text);

    // Check if user requested "near me" (excluding phrases like "near Gandhipuram")
    const isNearMe =
      /\b(near me|nearby|close to me|closest|nearest|around me|within \d+\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)|near here)\b/i.test(lower) &&
      !/\bnear\s+(?!me\b|here\b|my\b)[a-zA-Z]/i.test(lower);

    // Parse requested result count
    let targetCount = null;
    let hasExplicitCount = false;
    const countMatch = text.match(
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:top|best|nearby|verified|different|closest|nearest)?\s*[a-z]{3,}/i
    );
    if (understanding.count) {
      targetCount = understanding.count;
      hasExplicitCount = true;
    }
    if (countMatch && countMatch[1]) {
      const wordMap = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
      const parsed = parseInt(countMatch[1], 10);
      const val = isNaN(parsed) ? (wordMap[countMatch[1].toLowerCase()] || 5) : parsed;
      if (val >= 1 && val <= 20) targetCount = val;
      hasExplicitCount = true;
    }

    // Parse search radius in km or metres (e.g. "within 500 metres", "within 2 km")
    let radiusKm = 15;
    let hasExplicitRadius = false;
    let radiusLabel = null;
    const radiusKmMatch = text.match(/\bwithin\s+(\d+(?:\.\d+)?)\s*(?:km|kilometers?|kilometres?)\b/i);
    const radiusMeterMatch = text.match(/\bwithin\s+(\d+)\s*(?:m|meters?|metres?)\b/i);
    if (radiusKmMatch) {
      radiusKm = parseFloat(radiusKmMatch[1]) || 15;
      hasExplicitRadius = true;
      radiusLabel = `${radiusKm} km`;
    } else if (radiusMeterMatch) {
      const meters = parseInt(radiusMeterMatch[1], 10) || 500;
      radiusKm = Math.max(0.1, Math.round((meters / 1000) * 100) / 100);
      hasExplicitRadius = true;
      radiusLabel = meters >= 1000 ? `${radiusKm} km` : `${meters} m`;
    }
    if (understanding.radius) {
      radiusKm = understanding.radius.valueKm;
      hasExplicitRadius = true;
      radiusLabel = understanding.radius.label;
    }

    // Determine category and search keywords dynamically before extracting an exact business name.
    const extractedCat = extractLocalCategory(text);

    // Identify specific brand or service requirement (e.g., "KG Cinemas", "Dell display replacement")
    let brandQuery = null;
    let exactBusinessName = null;
    const kgMatch = text.match(/\b(KG\s*Cinemas?|KG\s*Big\s*Cinema)\b/i);
    if (kgMatch) brandQuery = 'KG Cinemas';
    const dellMatch = text.match(/\b(Dell(?:\s+(?:laptop|service|repair|centre|center))?)\b/i);
    if (dellMatch) brandQuery = 'Dell';

    // Extract a specific business name only when the rest of the query is not
    // merely a category phrase (for example "find some salons near me").
    const locationPhrase = text.match(/\b(?:near\s+me|nearby|around\s+me|in\s+[^.,;]+|at\s+[^.,;]+|within\s+\d+(?:\.\d+)?\s*(?:km|m|meters?|metres?)\b[^.,;]*)/i);
    let nameCandidate = text
      .replace(/^\s*(?:please\s+)?(?:find|search(?:\s+for)?|locate|show(?:\s+me)?|tell\s+me(?:\s+where)?|where\s+is|give\s+me)\s*/i, '')
      .replace(/^\s*(?:now\s+)?(?:please\s+)?(?:tell\s+me\s+(?:about\s+)?|show\s+(?:me\s+)?|find\s+|search\s+(?:for\s+)?)\s*/i, '')
      .replace(/^\s*(?:now|also|again)\s+/i, '')
      .replace(/\b(?:find|search|locate|show|tell|me|please)\b/gi, '')
      .replace(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b/gi, '')
      .replace(/\b(?:near\s+me|nearby|around\s+me|near|around)\b/gi, '')
      .replace(locationPhrase?.[0] || '$^', '')
      .replace(/[?.!,;]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    nameCandidate = nameCandidate
      .replace(/\b(?:the|a|an|some|any|best|top)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (nameCandidate) {
      const genericCategoryText = extractedCat
        ? `${extractedCat.searchTerms.join(' ')} ${extractedCat.categoryTitle} ${extractedCat.serviceCategory}`.toLowerCase()
        : '';
      const candidateLower = nameCandidate.toLowerCase();
      const categoryAliases = new Set([
        'park', 'parks', 'garden', 'gardens', 'restaurant', 'restaurants', 'cafe', 'cafes',
        'hospital', 'hospitals', 'clinic', 'clinics', 'pharmacy', 'pharmacies', 'salon',
        'salons', 'beauty salon', 'hairdresser', 'hairdressers', 'barber', 'barbers',
        'barber shop', 'barber shops', 'laptop repair', 'laptop repair shops',
        'laptop repair centres', 'mobile repair', 'mobile repair centres',
      ]);
      const isGenericCategory =
        /\b(?:nearby|nearest|closest|shops?|stores?|centres?|centers?|places?|locations?|options?|results?|some|any)\b/i.test(candidateLower) ||
        categoryAliases.has(candidateLower) ||
        (extractedCat?.searchTerms?.some((term) => candidateLower === term.toLowerCase())) ||
        genericCategoryText.includes(candidateLower);
      if (!isGenericCategory && nameCandidate.split(/\s+/).length >= 1 && nameCandidate.length <= 80) {
        exactBusinessName = nameCandidate
          .replace(/\b(?:the|a|an|some|any|best|top)\b/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        brandQuery = brandQuery || exactBusinessName;
        if (!hasExplicitCount) targetCount = 1;
      }
    }
    if (understanding.businessName) {
      exactBusinessName = understanding.businessName;
      brandQuery = understanding.businessName;
      if (!hasExplicitCount) targetCount = 1;
    } else if (!kgMatch && !dellMatch) {
      exactBusinessName = null;
      brandQuery = null;
      if (!hasExplicitCount) targetCount = understanding.count || 5;
    }
    let serviceRequirement = null;
    const reqMatch = text.match(/\b(?:that\s+(?:replace|support|provide|offer|do|have|fix|repair|service|specialize\s+in)|providing|supporting|for|with)\s+([A-Za-z0-9\s-]{4,50})(?:[.,;]|$)/i);
    if (reqMatch && reqMatch[1] && !/^(?:me|near me|you|all)$/i.test(reqMatch[1].trim())) {
      serviceRequirement = reqMatch[1].trim();
    }
    if (targetCount === null) targetCount = 5;

    // Determine category and search keywords dynamically (never hardcode Cinema Theatres as fallback)
    const categoryKey = extractedCat?.key || 'local_services';
    const serviceCategory = extractedCat?.serviceCategory || 'Local Services';
    const categoryTitle = extractedCat?.categoryTitle || 'Local Services';
    const searchTerms = extractedCat?.searchTerms || ['services'];
    const osmTags = extractedCat?.osmTags || [];
    const allowedOsmTypes = extractedCat?.allowedOsmTypes || [];
    const rejectOsmTypes = extractedCat?.rejectOsmTypes || [];
    const positiveNamePattern = extractedCat?.positiveNamePattern || null;
    const rejectPattern = extractedCat?.rejectPattern || null;

    // Check for unresolved relative locations ("opposite my house", "around my college", "beside the bus stand")
    const relativeLocationMatch = text.match(
      /\b(?:opposite|beside|next\s+to|behind|in\s+front\s+of|near|around)\s+(my\s+(?:house|home|place|college|school|university|office|workplace|hostel|apartment|flat)|the\s+(?:bus\s+stand|railway\s+station|train\s+station|metro\s+station|airport|junction))\b/i
    );

    // Location Resolution
    let center = null;
    let targetLocation = '';
    let targetCity = '';
    let locationSource = 'unknown';
    let locationSourceLabel = 'Device Location';
    let locationPrecision = 'approximate';
    let targetLocationLabel = '';

    // Check for explicit city / area / landmark in text (e.g. "in Idayarpalayam, Coimbatore", "within 2 km of Idayarpalayam")
    const placeMatch =
      text.match(/\bwithin\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\s+(?:of|from)\s+([A-Za-z0-9\s,-]+?)(?:[.,;]|\s+that|\s+which|\s+providing|\s+with|\s+and|\s+for|\s*$)/i) ||
      text.match(/\b(?:in|at|near|around)\s+(?!me\b|here\b|my\b)([A-Za-z0-9\s,-]+?)(?:[.,;]|\s+that|\s+which|\s+providing|\s+with|\s+and|\s+for|\s*$)/i);
    const blacklist = ['me', 'here', 'a', 'the', 'specified location', 'specified city', 'my location', 'current location', 'my current location', 'verified', 'google'];

    let extractedPlace = null;
    if (placeMatch && placeMatch[1]) {
      const candidate = placeMatch[1].trim();
      if (!blacklist.includes(candidate.toLowerCase()) && !/^my\s+/i.test(candidate) && candidate.length > 2) {
        extractedPlace = candidate;
      }
    }
    if (understanding.location.mode === 'USER_SPECIFIED' && understanding.location.text) {
      extractedPlace = understanding.location.text;
    }

    if (relativeLocationMatch && !extractedPlace) {
      const relativeCoordinates = validateCoordinates(userLocation?.lat, userLocation?.lng);
      if (!relativeCoordinates.valid) {
        return {
          isLocationRequired: true,
          searchState: 'LOCATION_REQUIRED',
          locationReason: 'RELATIVE_LOCATION_UNRESOLVED',
          relativeReference: relativeLocationMatch[1],
          locationSource: 'unresolved_relative',
          categoryKey,
          serviceCategory,
          categoryTitle,
          targetCount,
          radiusKm,
          hasExplicitRadius,
          radiusLabel,
          brandQuery,
          exactBusinessName,
          hasExplicitCount,
          searchTerms,
        };
      }
    }

    // 1. If explicit user-entered location or landmark in text
    if (extractedPlace) {
      targetCity = extractedPlace;
      locationSource = 'user_specified';
      locationSourceLabel = 'Approximate locality';
      const isLandmarkAnchor = /\b(?:near|around|beside|opposite)\s+/i.test(text);
      try {
        const geo = await locationService.geocode(extractedPlace);
        if (geo && typeof geo.lat === 'number' && typeof geo.lng === 'number') {
          center = { lat: geo.lat, lng: geo.lng };
          locationPrecision = geo.precision === 'precise' ? 'precise' : 'approximate';
          locationSourceLabel = locationPrecision === 'precise' ? 'User-specified address' : 'Approximate locality';
          targetLocation = geo.displayName ? geo.displayName.split(',').slice(0, 3).join(',').trim() : extractedPlace;
          if (geo.city) targetCity = geo.city;
          if (geo.boundingBox) {
            // Store for Overpass bounding box and Nominatim viewbox usage (Step 6)
            // Will be attached to params after return
            center._boundingBox = geo.boundingBox;
          }
        } else {
          return {
            isLocationRequired: true,
            searchState: 'LOCATION_REQUIRED',
            locationReason: isLandmarkAnchor ? 'LANDMARK_NOT_RESOLVED' : 'LOCATION_NOT_RESOLVED',
            locationSource: 'unresolved_location',
            unresolvedLocation: extractedPlace,
            categoryKey,
            serviceCategory,
            categoryTitle,
            targetCount,
            radiusKm,
            hasExplicitRadius,
            radiusLabel,
            brandQuery,
            exactBusinessName,
            hasExplicitCount,
            serviceRequirement,
            searchTerms,
          };
        }
      } catch (_) {
        targetLocation = extractedPlace;
      }
      targetLocationLabel = `${targetLocation} (${locationSourceLabel})`;
    } else if (isNearMe || (userLocation && !userLocation.denied && (validateCoordinates(userLocation?.lat, userLocation?.lng).valid || (userLocation?.name && !/detected location|current location|your location|live gps position|unknown/i.test(userLocation.name))))) {
      // 2. "near me" requested
      if (userLocation?.denied || userLocation?.source === 'denied') {
        return {
          isLocationRequired: true,
          searchState: 'LOCATION_REQUIRED',
          locationReason: 'DENIED',
          locationSource: 'denied',
          serviceCategory,
          categoryTitle,
          targetCount,
          radiusKm,
          brandQuery,
          searchTerms,
        };
      }

      const preciseCoordinates = validateCoordinates(userLocation?.lat, userLocation?.lng);
      const hasLocName = userLocation?.name && !/detected location|current location|your location|live gps position|unknown/i.test(userLocation.name);

      if (preciseCoordinates.valid) {
        center = { lat: preciseCoordinates.lat, lng: preciseCoordinates.lng };
        locationSource = userLocation.source || 'browser_geolocation';
        const accuracy = Number(userLocation.accuracy);
        locationPrecision = locationSource === 'browser_geolocation' && Number.isFinite(accuracy) && accuracy <= 100
          ? 'precise'
          : 'approximate';
        locationSourceLabel = userLocation.source === 'manual_entry' || userLocation.source === 'user_selected' || userLocation.source === 'manual'
          ? (userLocation.precision === 'precise' ? 'User-specified address' : 'Approximate locality')
          : (locationPrecision === 'precise' ? 'Device location' : 'Approximate device location');

        if (hasLocName) {
          targetLocation = userLocation.name;
          if (userLocation.city) targetCity = userLocation.city;
        } else {
          try {
            const rev = await locationService.reverseGeocode(center.lat, center.lng);
            if (rev?.city) targetCity = rev.city;
            targetLocation = rev?.displayName ? rev.displayName.split(',').slice(0, 3).join(',').trim() : (rev?.city || `${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`);
          } catch (_) {
            targetLocation = `${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`;
          }
        }
        targetLocationLabel = `${targetLocation} (${locationSourceLabel})`;
      } else if (hasLocName) {
        // Section 5: Support city/area location even if GPS coordinates are missing
        targetLocation = userLocation.name;
        locationSource = userLocation.source || 'user_selected';
        locationSourceLabel = 'Approximate locality';
        locationPrecision = 'approximate';
        try {
          const geo = await locationService.geocode(userLocation.name);
          if (geo && typeof geo.lat === 'number' && typeof geo.lng === 'number') {
            center = { lat: geo.lat, lng: geo.lng };
            locationPrecision = geo.precision === 'precise' ? 'precise' : 'approximate';
            locationSourceLabel = locationPrecision === 'precise' ? 'Selected address' : 'Approximate locality';
            targetLocation = geo.displayName ? geo.displayName.split(',').slice(0, 3).join(',').trim() : userLocation.name;
            if (geo.city) targetCity = geo.city;
          }
        } catch (_) {}
        targetLocationLabel = `${targetLocation} (${locationSourceLabel})`;
      } else {
        return {
          isLocationRequired: true,
          searchState: 'LOCATION_REQUIRED',
          locationReason: 'UNAVAILABLE',
          locationSource: 'unavailable',
          serviceCategory,
          categoryTitle,
          targetCount,
          radiusKm,
          brandQuery,
          searchTerms,
        };
      }
    } else {
      // 3 & 4. No explicit location and no near-me intent — location is unspecified; never default to any city
      return {
        isLocationRequired: true,
        searchState: 'LOCATION_REQUIRED',
        locationReason: 'UNSPECIFIED',
        locationSource: 'none',
        serviceCategory,
        categoryTitle,
        targetCount,
        radiusKm,
        brandQuery,
        searchTerms,
      };
    }

    return {
      isLocationRequired: false,
      searchState: 'LOCATION_RESOLVED',
      isNearMe,
      categoryKey,
      serviceCategory,
      categoryTitle,
      serviceRequirement,
      osmTags,
      allowedOsmTypes,
      rejectOsmTypes,
      positiveNamePattern,
      rejectPattern,
      targetCount,
      radiusKm,
      hasExplicitRadius,
      radiusLabel,
      brandQuery,
      exactBusinessName,
      hasExplicitCount,
      searchTerms,
      center,
      targetLocation,
      targetCity,
      locationSource,
      locationSourceLabel,
      locationPrecision,
      locationAccuracyMeters: typeof userLocation?.accuracy === 'number' && Number.isFinite(userLocation.accuracy)
        ? userLocation.accuracy
        : null,
      targetLocationLabel,
      // Step 6: boundingBox from geocode for geographic boundary enforcement
      boundingBox: center?._boundingBox || null,
    };
  }

  /**
   * Discover real-world providers using Nominatim with viewbox bounding and Haversine distance
   */
  async discoverProviders(params, taskContext = {}) {
    const { center, targetLocation, targetCity, searchTerms, brandQuery, radiusKm, targetCount } = params;
    const candidates = [];
    const seenIds = new Set();
    let brandNotFoundNotice = null;
    let providerError = null;
    let providerHttpStatus = 200;

    // Simulation hooks for deterministic verification of error and edge conditions
    if (taskContext.simulateProviderError) {
      return {
        providers: [],
        searchState: 'SEARCH_FAILED',
        error: 'Business search service unavailable',
        httpStatus: 503,
      };
    }

    if (taskContext.simulateZeroResults) {
      return {
        providers: [],
        searchState: 'NO_RESULTS',
        error: null,
        httpStatus: 200,
      };
    }

    if (taskContext.simulatePartialResults) {
      const partialList = (taskContext.mockProviders || []).slice(0, 3);
      return {
        providers: partialList,
        searchState: 'PARTIAL_RESULTS',
        error: null,
        httpStatus: 200,
      };
    }

    // Calculate viewbox bounding box around center coordinates
    // Step 6: use Nominatim boundingBox when available; fall back to center±delta
    let viewboxStr = null;
    if (center && typeof center.lat === 'number' && typeof center.lng === 'number') {
      if (params.boundingBox) {
        const { minLng, maxLat, maxLng, minLat } = params.boundingBox;
        viewboxStr = `${minLng},${maxLat},${maxLng},${minLat}`;
      } else {
        const delta = radiusKm / 111.0; // Approx 111 km per latitude degree
        const minLng = center.lng - delta;
        const maxLat = center.lat + delta;
        const maxLng = center.lng + delta;
        const minLat = center.lat - delta;
        viewboxStr = `${minLng},${maxLat},${maxLng},${minLat}`;
      }
    }

    // Diagnostics Point 7: Business search request parameters
    logger.info(`[DIAGNOSTICS][Point 7] Business search request parameters: center=${JSON.stringify(center || null)}, targetLocation="${targetLocation}", searchTerms=${JSON.stringify(searchTerms)}, radiusKm=${radiusKm}`);

    let networkSuccess = false;

    try {
      const catalogPlaces = await this.searchBusinessCatalog(params);
      for (const place of catalogPlaces) {
        const key = this.getProviderDedupeKey(place);
        if (key && !seenIds.has(key)) {
          seenIds.add(key);
          candidates.push(place);
        }
      }
      if (catalogPlaces.length > 0) {
        logger.info(`[Local Service Researcher] Loaded ${catalogPlaces.length} imported OpenStreetMap catalog records.`);
      }
    } catch (error) {
      logger.warn('[Local Service Researcher] Mongo business catalog query failed:', error.message);
    }

    const relevantCatalogCandidates = candidates.filter((candidate) =>
      this.isProviderRelevantToCategory(candidate, params)
    );
    const catalogHasRequestedMatch = relevantCatalogCandidates.some((candidate) => candidate.isBrandMatch);
    const catalogSufficient =
      relevantCatalogCandidates.length >= targetCount &&
      (!(params.exactBusinessName || brandQuery) || catalogHasRequestedMatch);

    // 1. If user requested a specific brand (e.g. "KG Cinemas", "Dell")
    if (!catalogSufficient && brandQuery && !candidates.some((c) => c.isBrandMatch)) {
      const brandVariants = [
        brandQuery,
        `${brandQuery} ${targetCity || ''}`.trim(),
        `${brandQuery.replace(/s\b/gi, '')} ${targetCity || ''}`.trim(),
        brandQuery.replace(/s\b/gi, ''),
        `${brandQuery} ${targetLocation}`.trim(),
      ];

      for (const bQuery of brandVariants) {
        if (candidates.some((c) => c.isBrandMatch)) break;
        try {
          const brandUrl = viewboxStr
            ? `${this.nominatimBase}/search?format=json&q=${encodeURIComponent(bQuery)}&viewbox=${viewboxStr}&bounded=1&addressdetails=1&extratags=1&limit=5`
            : `${this.nominatimBase}/search?format=json&q=${encodeURIComponent(bQuery)}&addressdetails=1&extratags=1&limit=5`;

          const res = await axios.get(brandUrl, {
            headers: { 'User-Agent': this.userAgent, Accept: 'application/json' },
            timeout: 5000,
          });

          networkSuccess = true;
          providerHttpStatus = res.status;

          if (Array.isArray(res.data) && res.data.length > 0) {
            for (const p of res.data) {
              const parsed = this.parseNominatimPlace(p, center, params.categoryTitle);
              if (parsed) {
                const dedupeKey = this.getProviderDedupeKey(parsed);
                if (dedupeKey && !seenIds.has(dedupeKey)) {
                  seenIds.add(dedupeKey);
                  parsed.isBrandMatch = isExactBusinessNameMatch(
                    parsed.businessName,
                    params.exactBusinessName || brandQuery
                  );
                  candidates.push(parsed);
                }
              }
            }
          }
        } catch (err) {
          logger.warn(`[Local Service Researcher] Brand search for "${bQuery}" notice:`, err.message);
          providerError = err.message;
          if (err.response?.status) providerHttpStatus = err.response.status;
        }
      }

      // If Nominatim couldn't find brand, fallback to Photon for brand
      if (!candidates.some((c) => c.isBrandMatch)) {
        try {
          const photonBrandUrl = center
            ? `${this.photonBase}/api/?q=${encodeURIComponent(brandQuery + (targetCity ? ' ' + targetCity : ''))}&lat=${center.lat}&lon=${center.lng}&limit=10`
            : `${this.photonBase}/api/?q=${encodeURIComponent(brandQuery + ' ' + (targetLocation || ''))}&limit=10`;
          const res = await axios.get(photonBrandUrl, { timeout: 6000 });
          networkSuccess = true;
          providerHttpStatus = 200;
          const feats = res.data?.features || [];
          for (const f of feats) {
            const parsed = this.parsePhotonPlace(f, center, params.categoryTitle);
            if (parsed) {
              const dedupeKey = this.getProviderDedupeKey(parsed);
              if (dedupeKey && !seenIds.has(dedupeKey)) {
                seenIds.add(dedupeKey);
                parsed.isBrandMatch = isExactBusinessNameMatch(
                  parsed.businessName,
                  params.exactBusinessName || brandQuery
                );
                candidates.push(parsed);
                break;
              }
            }
          }
        } catch (pErr) {
          logger.warn(`[Local Service Researcher] Photon brand search notice:`, pErr.message);
        }
      }

    }

    // 2.5 Spatial Nearby POI Discovery via OpenStreetMap Overpass API (Progressive 500m -> 1km -> 2km -> 5km -> 10km)
    if (!catalogSufficient && center && typeof center.lat === 'number' && typeof center.lng === 'number' && Array.isArray(params.osmTags) && params.osmTags.length > 0) {
      try {
        const overpassResults = await this.searchOverpassProgressive(params);
        if (overpassResults.length > 0) {
          networkSuccess = true;
          providerHttpStatus = 200;
          for (const op of overpassResults) {
            const dedupeKey = this.getProviderDedupeKey(op);
            if (dedupeKey && !seenIds.has(dedupeKey)) {
              seenIds.add(dedupeKey);
              op.isBrandMatch = isExactBusinessNameMatch(
                op.businessName,
                params.exactBusinessName || brandQuery
              );
              candidates.push(op);
            }
          }
        }
      } catch (opErr) {
        logger.warn(`[Local Service Researcher] Overpass spatial search notice:`, opErr.message);
      }
    }

    // 3. Discover category businesses via Nominatim text search (plain searchTerms only —
    //    OSM tag expressions like '[amenity=hospital]' must NOT be sent to Nominatim's text endpoint)
    const nominatimQueries = [...searchTerms];
    for (const term of (catalogSufficient ? [] : nominatimQueries)) {
      if (candidates.length >= targetCount + 5) break;

      try {
        const categoryQuery = targetCity
          ? `${term} in ${targetCity}`
          : term;
        const url = viewboxStr
          ? `${this.nominatimBase}/search?format=json&q=${encodeURIComponent(categoryQuery)}&viewbox=${viewboxStr}&bounded=1&addressdetails=1&extratags=1&limit=15`
          : `${this.nominatimBase}/search?format=json&q=${encodeURIComponent(categoryQuery)}&addressdetails=1&extratags=1&limit=15`;

        const res = await axios.get(url, {
          headers: { 'User-Agent': this.userAgent, Accept: 'application/json' },
          timeout: 5000,
        });

        networkSuccess = true;
        providerHttpStatus = res.status;

        if (Array.isArray(res.data) && res.data.length > 0) {
          for (const p of res.data) {
            const parsed = this.parseNominatimPlace(p, center, params.categoryTitle);
            if (parsed) {
              const dedupeKey = this.getProviderDedupeKey(parsed);
              if (dedupeKey && !seenIds.has(dedupeKey)) {
                seenIds.add(dedupeKey);
                candidates.push(parsed);
              }
            }
          }
        }
      } catch (err) {
        logger.warn(`[Local Service Researcher] Search for "${term}" notice:`, err.message);
        providerError = err.message;
        if (err.response?.status) providerHttpStatus = err.response.status;
      }
    }

    // 4. Fallback: If viewbox bounded search was too strict, search with locality via Nominatim
    if (!catalogSufficient && candidates.length < targetCount && targetLocation) {
      try {
        const fallbackTerm = searchTerms[0] || 'service';
        const url = `${this.nominatimBase}/search?format=json&q=${encodeURIComponent(fallbackTerm + ' in ' + targetLocation)}&addressdetails=1&extratags=1&limit=15`;
        const res = await axios.get(url, {
          headers: { 'User-Agent': this.userAgent, Accept: 'application/json' },
          timeout: 5000,
        });
        networkSuccess = true;
        if (Array.isArray(res.data)) {
          for (const p of res.data) {
            const parsed = this.parseNominatimPlace(p, center, params.categoryTitle);
            if (parsed) {
              const dedupeKey = this.getProviderDedupeKey(parsed);
              if (dedupeKey && !seenIds.has(dedupeKey)) {
                seenIds.add(dedupeKey);
                candidates.push(parsed);
              }
            }
          }
        }
      } catch (err) {
        if (!networkSuccess) providerError = err.message;
      }
    }

    // 5. Resilient Fallback: Photon OpenStreetMap Geocoding & POI API (handles rate limits & Varnish 629 blocks)
    if (!catalogSufficient && candidates.length < targetCount) {
      // STEP 4: When hasExplicitRadius is true, use radiusKm exactly; otherwise allow 20% buffer only
      const maxAllowedDist = center
        ? (params.hasExplicitRadius ? radiusKm : radiusKm * 1.2)
        : null;
      for (const term of searchTerms) {
        if (candidates.length >= targetCount + 5) break;
        try {
          const photonQuery = targetCity ? `${term} ${targetCity}` : (targetLocation ? `${term} ${targetLocation}` : term);
          const photonUrl = center
            ? `${this.photonBase}/api/?q=${encodeURIComponent(photonQuery)}&lat=${center.lat}&lon=${center.lng}&limit=15`
            : `${this.photonBase}/api/?q=${encodeURIComponent(photonQuery)}&limit=15`;

          const res = await axios.get(photonUrl, { timeout: 2500 });
          networkSuccess = true;
          providerHttpStatus = 200;
          const feats = res.data?.features || [];
          for (const f of feats) {
            const parsed = this.parsePhotonPlace(f, center, params.categoryTitle, maxAllowedDist);
            if (parsed) {
              const dedupeKey = this.getProviderDedupeKey(parsed);
              if (dedupeKey && !seenIds.has(dedupeKey)) {
                seenIds.add(dedupeKey);
                candidates.push(parsed);
              }
            }
          }
        } catch (pErr) {
          logger.warn(`[Local Service Researcher] Photon search for "${term}" notice:`, pErr.message);
          if (!networkSuccess) providerError = pErr.message;
        }
      }

      // 5b. Broader coordinate-centered search if still needed
      if (candidates.length < targetCount && center) {
        for (const term of searchTerms.slice(0, 2)) {
          if (candidates.length >= targetCount + 5) break;
          try {
            const photonUrl = `${this.photonBase}/api/?q=${encodeURIComponent(term)}&lat=${center.lat}&lon=${center.lng}&limit=15`;
            const res = await axios.get(photonUrl, { timeout: 2500 });
            networkSuccess = true;
            providerHttpStatus = 200;
            const feats = res.data?.features || [];
            for (const f of feats) {
              const parsed = this.parsePhotonPlace(f, center, params.categoryTitle, maxAllowedDist);
              if (parsed) {
                const dedupeKey = this.getProviderDedupeKey(parsed);
                if (dedupeKey && !seenIds.has(dedupeKey)) {
                  seenIds.add(dedupeKey);
                  candidates.push(parsed);
                }
              }
            }
          } catch (_) {}
        }
      }
    }

    // If all network queries failed and zero candidates were obtained
    if (!networkSuccess && candidates.length === 0) {
      return {
        providers: [],
        searchState: 'SEARCH_FAILED',
        error: providerError || 'Search provider network unreachable',
        httpStatus: providerHttpStatus !== 200 ? providerHttpStatus : 503,
      };
    }

    // Category relevance filtering: reject results that belong to an unrelated category
    const relevantCandidates = candidates
      .filter((c) => this.isProviderRelevantToCategory(c, params))
      .map((c) => this.annotateVerificationLabels(c, params));

    // Geographic and distance filtering. Explicit city/country boundaries are
    // respected independently of a nearby-radius search.
    let finalPool = relevantCandidates;
    if (params.boundingBox) {
      const { minLat, maxLat, minLng, maxLng } = params.boundingBox;
      finalPool = finalPool.filter((c) => {
        const lat = c.location?.lat;
        const lng = c.location?.lng;
        return Number.isFinite(lat) &&
          Number.isFinite(lng) &&
          lat >= minLat &&
          lat <= maxLat &&
          lng >= minLng &&
          lng <= maxLng;
      });
    }

    if (center) {
      const withDistance = finalPool.filter((c) => Number.isFinite(c.distanceKmNum));
      const hasBoundaryOnlySearch = Boolean(params.boundingBox && !params.hasExplicitRadius);
      if (params.hasExplicitRadius) {
        finalPool = withDistance.filter((c) => c.distanceKmNum <= radiusKm);
      } else if (!hasBoundaryOnlySearch) {
        finalPool = withDistance.filter((c) => c.distanceKmNum <= radiusKm);
      } else {
        finalPool = withDistance;
      }
    }

    // Sort by distance ascending when distance is available (brand matches prioritized)
    finalPool.sort((a, b) => {
      if (a.isBrandMatch && !b.isBrandMatch) return -1;
      if (!a.isBrandMatch && b.isBrandMatch) return 1;
      if (a.distanceKmNum !== null && b.distanceKmNum !== null) {
        return a.distanceKmNum - b.distanceKmNum;
      }
      return 0;
    });

    if (params.exactBusinessName || brandQuery) {
      const exactName = params.exactBusinessName || brandQuery;
      if (!finalPool.some((c) => c.isBrandMatch)) {
        brandNotFoundNotice =
          `I couldn't verify an exact **${exactName}** location within the selected search radius. ` +
          `The results below are clearly labelled alternatives only; they are not presented as ${exactName}.`;
      }
    }
    params.brandNotFoundNotice = brandNotFoundNotice;

    // Slice to requested count (never backfill with unrelated places)
    const retained = finalPool.slice(0, targetCount);

    // Diagnostics Point 8: Business search result count
    logger.info(`[DIAGNOSTICS][Point 8] Business search result count: ${retained.length} providers found (candidates: ${finalPool.length}, requested: ${targetCount})`);

    let searchState = 'RESULTS_FOUND';
    if (retained.length === 0) {
      searchState = 'NO_RESULTS';
    } else if (retained.length < targetCount) {
      searchState = 'PARTIAL_RESULTS';
    }

    return {
      providers: retained,
      searchState,
      error: null,
      httpStatus: 200,
    };
  }

  /**
   * Validates that a candidate business/place matches the requested category
   * using OSM tags, business description, and positive/negative name rules.
   * Never accepts unrelated shops merely because they contain "shop" or "store".
   */
  isProviderRelevantToCategory(candidate, params = {}) {
    if (!candidate) return false;
    const osmType = String(candidate.osmType || '').toLowerCase();
    const rejectedOsm = Array.isArray(params.rejectOsmTypes) ? params.rejectOsmTypes : [];

    if (osmType && rejectedOsm.includes(osmType)) {
      return false;
    }

    return hasMatchingOsmCategory(candidate, params);
  }

  /**
   * Step 10: Three-state category verification.
   * Sets categoryVerificationStatus: 'verified_match' | 'unverified_candidate' | 'rejected'
   */
  annotateVerificationLabels(candidate, params = {}) {
    const osmTagMatch = hasMatchingOsmCategory(candidate, params);
    const hasCoords = Boolean(candidate.location && typeof candidate.location.lat === 'number' && typeof candidate.location.lng === 'number');

    // Determine three-state category verification status
    let categoryVerificationStatus;
    if (osmTagMatch) {
      categoryVerificationStatus = 'verified_match';
    } else if (params.positiveNamePattern && params.positiveNamePattern.test(`${candidate.businessName || ''} ${candidate.description || ''}`)) {
      categoryVerificationStatus = 'unverified_candidate';
    } else if (params.rejectPattern && params.rejectPattern.test(`${candidate.businessName || ''} ${candidate.description || ''}`)) {
      categoryVerificationStatus = 'rejected';
    } else {
      // No positive pattern or no match — treat as unverified candidate if passed relevance filter
      categoryVerificationStatus = 'unverified_candidate';
    }

    return {
      ...candidate,
      locationVerified: hasCoords || Boolean(candidate.address),
      locationVerificationLabel: hasCoords || candidate.address ? 'Location source available' : 'Location unconfirmed',
      categoryVerified: osmTagMatch,
      categoryVerificationStatus,
      categoryVerificationLabel: osmTagMatch
        ? 'Category confirmed by source'
        : 'Category unverified by source tags',
      contactVerificationLabel: candidate.phone ? 'Contact verified by source' : 'Contact information unavailable',
      ratingVerificationLabel: candidate.rating ? 'Rating available from source' : 'Rating unavailable',
    };
  }

  /**
   * Progressive spatial POI search using OpenStreetMap Overpass API:
   * 500m -> 1km -> 2km -> 5km -> 10km (strictly capped at user-specified radius when provided).
   */
  async searchOverpassProgressive(params) {
    const { center, osmTags = [], targetCount = 5, radiusKm = 10, hasExplicitRadius = false } = params;
    if (!center || !osmTags.length) return [];

    const maxMeters = Math.round(radiusKm * 1000);
    const baseSteps = [500, 1000, 2000, 5000, 10000];
    const radiusSteps = hasExplicitRadius
      ? Array.from(new Set([...baseSteps.filter((m) => m <= maxMeters), maxMeters])).sort((a, b) => a - b)
      : baseSteps.filter((m) => m <= Math.max(maxMeters, 10000));

    const collected = [];
    const seen = new Set();

    for (const meters of radiusSteps) {
      const clauses = osmTags
        .map((tagExpr) => {
          const m = String(tagExpr).match(/^\[([a-z0-9_:-]+)=([a-z0-9_:-]+)\]$/i);
          if (!m) return null;
          return `nwr(around:${meters},${center.lat},${center.lng})["${m[1]}"="${m[2]}"];`;
        })
        .filter(Boolean)
        .join('\n');

      if (!clauses) break;
      const ql = `[out:json][timeout:6];\n(\n${clauses}\n);\nout center tags 30;`;

      try {
        const res = await axios.post(this.overpassBase, ql, {
          headers: { 'Content-Type': 'text/plain', 'User-Agent': this.userAgent },
          timeout: 6500,
        });
        const elements = Array.isArray(res.data?.elements) ? res.data.elements : [];
        for (const el of elements) {
          const parsed = this.parseOverpassElement(el, center, params);
          if (parsed && this.isProviderRelevantToCategory(parsed, params)) {
            // Step 9: use osmId-based deduplication
            const dedupeKey = this.getProviderDedupeKey(parsed);
            if (dedupeKey && !seen.has(dedupeKey)) {
              seen.add(dedupeKey);
              collected.push(parsed);
            }
          }
        }
        if (collected.length >= targetCount) {
          break;
        }
      } catch (err) {
        logger.warn(`[Local Service Researcher] Overpass ${meters}m query notice:`, err.message);
        break;
      }
    }

    return collected.sort((a, b) => (a.distanceKmNum ?? 9999) - (b.distanceKmNum ?? 9999));
  }

  /**
   * Parses an OpenStreetMap Overpass element (node/way/relation) into a normalized provider record.
   */
  parseOverpassElement(el, center, params = {}) {
    if (!el || !el.tags) return null;
    const tags = el.tags;
    const businessName = tags.name || tags['name:en'] || tags.brand || null;
    if (!businessName) return null;

    const lat = el.lat !== undefined ? parseFloat(el.lat) : parseFloat(el.center?.lat);
    const lng = el.lon !== undefined ? parseFloat(el.lon) : parseFloat(el.center?.lon);
    if (isNaN(lat) || isNaN(lng)) return null;

    const distanceKmNum = center ? calculateHaversineDistance(center.lat, center.lng, lat, lng) : null;
    const distanceKm = formatDistanceLabel(distanceKmNum);

    const addrParts = [
      tags['addr:housename'],
      tags['addr:housenumber'],
      tags['addr:street'],
      tags['addr:suburb'] || tags['addr:neighbourhood'],
      tags['addr:city'] || params.targetCity,
      tags['addr:postcode'],
    ].filter(Boolean);
    const address = addrParts.length > 0 ? `${businessName}, ${addrParts.join(', ')}` : `${businessName}, ${params.targetLocation || ''}`.trim();

    const osmType = tags.shop || tags.amenity || tags.leisure || tags.tourism || tags.craft || null;
    const osmClass = tags.shop ? 'shop' : tags.amenity ? 'amenity' : tags.leisure ? 'leisure' : tags.tourism ? 'tourism' : tags.craft ? 'craft' : null;
    const facilityList = [
      tags.playground ? 'Playground' : null,
      tags.sport ? `Sports (${tags.sport})` : null,
      tags.wheelchair === 'yes' ? 'Wheelchair accessible' : null,
      tags.lit === 'yes' ? 'Evening lighting' : null,
    ].filter(Boolean);

    return {
      businessName,
      address,
      location: { lat, lng },
      osmClass,
      osmType,
      sourceTags: tags,
      osmId: String(el.id),
      openingHours: tags.opening_hours || null,
      cuisine: tags.cuisine || null,
      facilities: facilityList.length > 0 ? facilityList.join(', ') : null,
      distanceKmNum,
      distanceKm,
      phone: tags.phone || tags['contact:phone'] || null,
      website: tags.website || tags['contact:website'] || null,
      rating: null,
      reviewsCount: null,
      directionsUrl: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`,
      source: 'OpenStreetMap Overpass',
      sourceUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}`,
      verificationStatus: VERIFICATION_STATUSES.CONFIRMED,
      dataSource: 'Location source available',
      retrievedAt: new Date().toISOString(),
    };
  }

  /**
   * Parse Photon OpenStreetMap JSON feature into clean provider object with Haversine distance
   */
  parsePhotonPlace(feature, center, categoryTitle = null, maxDistanceKm = null) {
    if (!feature || !feature.geometry?.coordinates) return null;
    const [lng, lat] = feature.geometry.coordinates;
    if (isNaN(lat) || isNaN(lng)) return null;

    const props = feature.properties || {};
    const businessName = props.name;
    if (!businessName || businessName.toLowerCase() === 'undefined') return null;

    // Discard non-commercial public utilities or generic administrative boundaries
    if (props.osm_key === 'boundary' || props.osm_value === 'administrative' || props.type === 'administrative') return null;

    const bLower = businessName.toLowerCase();
    if (
      bLower.includes('department of') ||
      bLower.includes('substation') ||
      bLower.includes('sub-station') ||
      bLower.includes('ministry of')
    ) {
      return null;
    }

    // Category relevance guard
    if (categoryTitle) {
      if (/cinema|theatre/i.test(categoryTitle)) {
        if (/hospital|clinic|dispensary|doctor|pharma|medical|health/i.test(bLower)) return null;
      } else if (/mobile|phone|repair|service cent/i.test(categoryTitle)) {
        if (/hospital|clinic|dispensary|doctor|pharma|medical|health/i.test(bLower)) return null;
      } else if (/hospital|clinic/i.test(categoryTitle)) {
        if (/cinema|theatre|theater|multiplex|phone|laptop|restaurant/i.test(bLower)) return null;
      } else if (/restaurant/i.test(categoryTitle)) {
        if (/hospital|clinic|dispensary|theatre|cinema/i.test(bLower)) return null;
      }
    }

    let distanceKmNum = null;
    let distanceKm = null;
    if (center && typeof center.lat === 'number' && typeof center.lng === 'number') {
      distanceKmNum = calculateHaversineDistance(center.lat, center.lng, lat, lng);
      if (maxDistanceKm !== null && distanceKmNum !== null && distanceKmNum > maxDistanceKm) {
        return null;
      }
      distanceKm = formatDistanceLabel(distanceKmNum);
    }

    const addressParts = [
      businessName,
      props.street,
      props.district,
      props.city,
      props.state,
      props.postcode,
      props.country,
    ].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);

    const address = addressParts.join(', ');
    const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
    const sourceUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}`;

    return {
      businessName,
      address: address || businessName,
      location: { lat, lng },
      osmClass: props.osm_key || null,
      osmType: props.osm_value || props.type || null,
      osmId: props.osm_type && props.osm_id ? `${props.osm_type}${props.osm_id}` : null,
      openingHours: null,
      distanceKmNum,
      distanceKm,
      phone: null,
      website: null,
      rating: null,
      reviewsCount: null,
      directionsUrl,
      source: 'OpenStreetMap Nominatim', // Consistent source attribution format
      sourceUrl,
      verificationStatus: VERIFICATION_STATUSES.CONFIRMED,
      dataSource: 'Location source available',
      retrievedAt: new Date().toISOString(),
    };
  }

  /**
   * Parse Nominatim JSON record into clean provider object with Haversine distance
   */
  parseNominatimPlace(place, center, categoryTitle = null) {
    if (!place) return null;
    // Discard non-commercial public utilities or generic administrative boundaries
    if (place.class === 'boundary' || place.type === 'administrative') return null;

    const businessName =
      place.namedetails?.name ||
      place.name ||
      (place.display_name ? place.display_name.split(',')[0].trim() : null);

    if (!businessName) return null;

    const bLower = businessName.toLowerCase();
    if (
      bLower.includes('department of') ||
      bLower.includes('substation') ||
      bLower.includes('sub-station') ||
      bLower.includes('ministry of')
    ) {
      return null;
    }

    // Category relevance guard
    if (categoryTitle) {
      if (/cinema|theatre/i.test(categoryTitle)) {
        if (/hospital|clinic|dispensary|doctor|pharma|medical|health/i.test(bLower)) return null;
      } else if (/mobile|phone|repair|service cent/i.test(categoryTitle)) {
        if (/hospital|clinic|dispensary|doctor|pharma|medical|health/i.test(bLower)) return null;
      } else if (/hospital|clinic/i.test(categoryTitle)) {
        if (/cinema|theatre|theater|multiplex|phone|laptop|restaurant/i.test(bLower)) return null;
      } else if (/restaurant/i.test(categoryTitle)) {
        if (/hospital|clinic|dispensary|theatre|cinema/i.test(bLower)) return null;
      }
    }

    const lat = parseFloat(place.lat);
    const lng = parseFloat(place.lon);

    let distanceKmNum = null;
    let distanceKm = null;
    if (center && typeof center.lat === 'number' && typeof center.lng === 'number' && !isNaN(lat) && !isNaN(lng)) {
      distanceKmNum = calculateHaversineDistance(center.lat, center.lng, lat, lng);
      distanceKm = formatDistanceLabel(distanceKmNum);
    }

    const phone = place.extratags?.phone || place.extratags?.['contact:phone'] || null;
    const website = place.extratags?.website || place.extratags?.['contact:website'] || null;
    const openingHours = place.extratags?.opening_hours || null;
    const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

    return {
      businessName,
      address: place.display_name || `${businessName}, ${place.address?.city || ''}`,
      location: { lat, lng },
      osmClass: place.class || null,
      osmType: place.type || null,
      sourceTags: {
        ...(place.extratags || {}),
        ...(place.class && place.type ? { [place.class]: place.type } : {}),
      },
      osmId: place.place_id ? String(place.place_id) : (place.osm_id ? String(place.osm_id) : null),
      openingHours,
      distanceKmNum,
      distanceKm,
      phone,
      website,
      rating: null, // OSM does not have verified customer review ratings; never fabricate
      reviewsCount: null,
      directionsUrl,
      source: 'OpenStreetMap Nominatim',
      sourceUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}`,
      verificationStatus: VERIFICATION_STATUSES.CONFIRMED,
      dataSource: 'Location source available',
      retrievedAt: new Date().toISOString(),
    };
  }

  /**
   * Step 10: Evaluates service suitability and splits into confirmed vs unverifiedCandidates.
   * Only 'verified_match' results enter the confirmed list.
   */
  async evaluateProviders(providers, params) {
    const confirmed = [];
    const unverifiedCandidates = [];
    const reqStop = new Set(['that', 'with', 'for', 'and', 'the', 'services', 'service', 'replace', 'support', 'provide', 'offer', 'have']);
    const specTokens = params.serviceRequirement
      ? String(params.serviceRequirement).toLowerCase().split(/\s+/).filter((t) => t.length >= 3 && !reqStop.has(t))
      : [];

    providers.forEach((p, idx) => {
      let specializationVerified = null;
      let suitabilityAnalysis = `Verified establishment matching "${params.serviceCategory}" in ${params.targetLocation}.`;
      if (specTokens.length > 0) {
        const tagBlob = [
          p.businessName,
          p.address,
          p.sourceTags?.brand,
          p.sourceTags?.service,
          p.sourceTags?.specialty,
          p.sourceTags?.['healthcare:speciality'],
          p.sourceTags?.description,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        specializationVerified = specTokens.some((tok) => tagBlob.includes(tok));
        suitabilityAnalysis = specializationVerified
          ? `Verified "${params.serviceCategory}" listing with source evidence matching "${params.serviceRequirement}".`
          : `General "${params.serviceCategory}" listing in ${params.targetLocation}; "${params.serviceRequirement}" capability is not independently verified in source data.`;
      }

      const annotated = {
        ...p,
        id: `prov-${idx + 1}`,
        index: idx + 1,
        suitability: 'CONFIRMED',
        ...(specializationVerified !== null ? { specializationVerified } : {}),
        suitabilityAnalysis,
        verificationStatus: p.verificationStatus || VERIFICATION_STATUSES.CONFIRMED,
      };

      if (annotated.categoryVerificationStatus === 'verified_match') {
        confirmed.push(annotated);
      } else if (annotated.categoryVerificationStatus === 'unverified_candidate') {
        unverifiedCandidates.push(annotated);
      }
      // 'rejected' status is discarded
    });

    return { confirmed, unverifiedCandidates };
  }

  /**
   * Build recommended shortlist with clear justifications
   */
  buildRecommendation(providers, params) {
    if (providers.length === 0) {
      return {
        topPick: null,
        rationale: `No listed establishments were found matching "${params.serviceCategory}" within ${params.radiusKm} km of ${params.targetLocation}.`,
      };
    }

    const closest = providers[0];
    let rationale = '';
    if (closest.distanceKm) {
      rationale = `**${closest.businessName}** is the closest source-listed option (${closest.distanceKm} straight-line) based on the displayed search origin.`;
    } else {
      rationale = `**${closest.businessName}** is listed in public directory data for ${params.targetLocation}; its current operation was not independently verified.`;
    }

    return {
      topPick: closest.businessName,
      rationale,
    };
  }

  /**
   * Structure LocationMap data for Leaflet frontend
   */
  buildLocationMapData(providers, params) {
    const validPlaces = providers
      .filter((p) => p.location && validateCoordinates(p.location.lat, p.location.lng).valid)
      .map((p, idx) => ({
        id: p.id || `place-${idx + 1}`,
        index: idx + 1,
        name: p.businessName,
        address: p.address,
        lat: Number(p.location.lat),
        lng: Number(p.location.lng),
        category: p.category || params.categoryTitle,
        phone: p.phone,
        rating: p.rating,
        reviewsCount: p.reviewsCount,
        distanceKm: p.distanceKm,
        directionsUrl: p.directionsUrl,
        source: p.source,
        sourceUrl: p.sourceUrl,
        dataSource: p.dataSource,
        verificationStatus: p.verificationStatus,
      }));

    let center = params.center && validateCoordinates(params.center.lat, params.center.lng).valid
      ? params.center
      : null;
    if (!center && validPlaces.length > 0) {
      const avgLat = validPlaces.reduce((sum, p) => sum + p.lat, 0) / validPlaces.length;
      const avgLng = validPlaces.reduce((sum, p) => sum + p.lng, 0) / validPlaces.length;
      const average = validateCoordinates(avgLat, avgLng);
      if (average.valid) center = { lat: average.lat, lng: average.lng };
    }

    return {
      type: 'places',
      places: validPlaces,
      center,
      searchOrigin: params.center
        ? {
            lat: params.center.lat,
            lng: params.center.lng,
            label: params.targetLocationLabel || params.targetLocation || 'Search origin',
            precision: params.locationPrecision || 'approximate',
            accuracyMeters: params.locationAccuracyMeters,
          }
        : null,
      searchRadiusKm: params.center &&
        (params.locationSource === 'near_me' ||
          params.locationSource === 'browser_geolocation' ||
          params.locationSource === 'device_location' ||
          params.hasExplicitRadius)
        ? params.radiusKm
        : null,
      category: params.categoryTitle,
      locationSource: params.locationSource,
      locationPrecision: params.locationPrecision || 'approximate',
      zoom: validPlaces.length > 1 ? 13 : 14,
    };
  }

  /**
   * Builds explicit research limitations ensuring 100% honesty
   */
  buildResearchLimitations(params) {
    return [
      'Research-only mandate: DOERA AI did not contact, call, message, book, or execute any transaction with any provider.',
      'Distance & location: Distances are straight-line Haversine estimates, not road distances. Device accuracy or approximate locality is identified on the map when available.',
      'Public directory data: Listings and contact details are from public source records and are not a guarantee that a business is currently operating; unlisted attributes are marked as "Not publicly listed".',
      'Independent decision: Contact information and directions are presented strictly for your evaluation; users decide independently whether to contact or visit any business.',
    ];
  }

  /**
   * Dynamically classify the current user query into a designated Local Service response type (Section 2)
   */
  classifyLocalServiceQuery(userRequest, lastResearchResults = null) {
    if (!userRequest || typeof userRequest !== 'string') return 'NEW_LOCAL_SEARCH';
    const lower = userRequest.toLowerCase().trim();

    // Check if user requests a new search explicitly
    if (
      /^(?:find|search|look for|locate)\s+(?:\d+|more|other|another|new)\s+/i.test(lower) ||
      /\b(?:find|search\s+for|show\s+me)\s+(?:5|five|10|ten|\d+)\s+more\b/i.test(lower) ||
      /\b(?:in|at)\s+(?:chennai|bangalore|bengaluru|mumbai|delhi|hyderabad|kolkata|pune|ooty|tirupur|salem|madurai|calicut|kochi)\b/i.test(lower)
    ) {
      return 'NEW_LOCAL_SEARCH';
    }

    // Check category change
    if (lastResearchResults) {
      const prevCategory = (lastResearchResults.serviceCategory || lastResearchResults.categoryTitle || '').toLowerCase();
      if (this.detectCategoryChange(lower, prevCategory)) {
        return 'NEW_LOCAL_SEARCH';
      }
    }

    // MAP_REQUEST: User specifically asks for map view / geographic representation
    if (
      /(?:(?:show|display|view|render|put)\s+(?:me\s+)?(?:all\s+)?(?:these|the|those|\d+|one|two|three|four|five)?\s*(?:locations?|places?|centres?|centers?|theatres?|cinemas?|shops?|spots?|results?)?\s*(?:on\s+(?:the\s+)?map|on\s+map)|(?:show|display|view)\s+(?:the\s+)?map|where\s+(?:are\s+)?(?:these|those|all\s+(?:the|these))\s+(?:businesses|centres|locations)\s+located|map\s+(?:the\s+)?(?:closest|all|\d+|these|those)|can\s+you\s+show\s+(?:those|these|the|all)?\s*locations\s+on\s+(?:the\s+)?map|show\s+(?:those\s+|these\s+)?locations\s+on\s+map)/i.test(lower)
    ) {
      return 'MAP_REQUEST';
    }

    // NEAREST_BUSINESS_ANSWER: Closest / second closest / nearest / closely near
    if (
      /(?:among\s+(?:all\s+)?(?:the\s+centres?|these\s+centres?|those\s+centres?|the\s+options?|these\s+options?|the|these|those)|which\s+(?:is|one\s+is)\s+(?:closely\s*near|closest|closer|nearest|second\s*closest|third\s*closest)|which\s+(?:centre|center|theatre|theater|cinema|hospital|restaurant|one)\s+is\s+(?:closely\s*near|closest|closer|nearest)|closest\s+(?:one|centre|center|theatre|theater|to\s+me)|nearest\s+(?:one|centre|center|theatre|theater|to\s+me)|second\s+closest|third\s+closest)/i.test(lower)
    ) {
      return 'NEAREST_BUSINESS_ANSWER';
    }

    // DISTANCE_FILTER_ANSWER: Distance criteria
    if (/(?:within\s+\d+|less\s+than\s+\d+|under\s+\d+|centres?\s+within\s+\d+|theatres?\s+within\s+\d+|locations?\s+within\s+\d+)/i.test(lower)) {
      return 'DISTANCE_FILTER_ANSWER';
    }

    // BUSINESS_COMPARISON: Comparative assessment
    if (/(?:compare\s+(?:the\s+)?(?:first|second|third|1st|2nd|3rd|these|all|both)|compare\s+.*and\s+.*|difference\s+between|versus|vs\b)/i.test(lower)) {
      return 'BUSINESS_COMPARISON';
    }

    // DIRECTIONS_REQUEST: Routing or directions
    if (/(?:(?:give\s+me\s+|show\s+me\s+)?directions?\s+to\s+(?:that|the\s+closest|the\s+first|the\s+second|the\s+third|the\s+centre|[a-z0-9\s]+)|how\s+to\s+get\s+to|navigation\s+to|route\s+to)/i.test(lower)) {
      return 'DIRECTIONS_REQUEST';
    }

    // SINGLE_BUSINESS_DETAILS: Specific business details (Address, contact number, details)
    if (
      /(?:(?:address|phone|contact|number|call|details|info)\s+of\s+(?:the\s+)?(?:first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th|that|closest|[a-z0-9\s]+)|show\s+me\s+its\s+address|give\s+me\s+its\s+address|its\s+address|its\s+contact|its\s+phone)/i.test(lower)
    ) {
      return 'SINGLE_BUSINESS_DETAILS';
    }

    // RATING_INQUIRY: Rating inspection
    if (/(?:highest\s*rating|best\s*rating|which\s+has\s+the\s+highest\s*rating|top\s*rating|rating\s+of|reviews?)/i.test(lower)) {
      return 'RATING_INQUIRY';
    }

    // PRICE_INQUIRY: Cost / pricing
    if (/(?:cheapest|lowest\s*cost|pricing|fees?|affordable|cost)/i.test(lower)) {
      return 'PRICE_INQUIRY';
    }

    // GENERAL_INFORMATION_FOLLOW_UP: Opening hours, best available option
    if (/(?:open\s+now|operating\s+hours|best\s*option|best\s*based\s*on|which\s+is\s+best)/i.test(lower)) {
      return 'GENERAL_INFORMATION_FOLLOW_UP';
    }

    // Default for any other follow-up
    if (lastResearchResults && Array.isArray(lastResearchResults.providers) && lastResearchResults.providers.length > 0) {
      return 'LOCAL_SEARCH_FOLLOW_UP';
    }

    return 'NEW_LOCAL_SEARCH';
  }

  /**
   * Determine presentation contract instructions (showBusinessList, showMap) based on responseType
   */
  getPresentationMode(responseType, userRequest = '') {
    switch (responseType) {
      case 'NEW_LOCAL_SEARCH':
        return {
          showBusinessList: true,
          showMap: true,
          mode: 'FULL_SEARCH',
        };
      case 'MAP_REQUEST':
        return {
          showBusinessList: false, // Map is the primary requested visual; avoid repeating 5 full cards
          showMap: true,
          mode: 'MAP_ONLY',
        };
      case 'DISTANCE_FILTER_ANSWER':
        return {
          showBusinessList: false, // Filtered list presented directly in markdown
          showMap: false,          // Map hidden unless explicitly requested
          mode: 'FILTERED_ANSWER',
        };
      case 'NEAREST_BUSINESS_ANSWER':
      case 'SINGLE_BUSINESS_DETAILS':
      case 'BUSINESS_COMPARISON':
      case 'DIRECTIONS_REQUEST':
      case 'RATING_INQUIRY':
      case 'PRICE_INQUIRY':
      case 'GENERAL_INFORMATION_FOLLOW_UP':
      case 'LOCAL_SEARCH_FOLLOW_UP':
      default:
        return {
          showBusinessList: false, // Hide 5-business list
          showMap: false,          // Hide map
          mode: 'CONCISE_ANSWER',
        };
    }
  }

  /**
   * Determine if a user query is a follow-up referring to previously retrieved local search results
   */
  isFollowUpQuery(userRequest, lastResearchResults = null) {
    if (!userRequest || typeof userRequest !== 'string') return false;
    const lower = userRequest.toLowerCase().trim();

    // Named business from previous results (e.g., "Give me directions to The Mobile Junction.") is ALWAYS a follow-up
    if (lastResearchResults) {
      const prevProviders = lastResearchResults.providers || (Array.isArray(lastResearchResults) ? lastResearchResults : []);
      if (Array.isArray(prevProviders) && prevProviders.some((p) => p.businessName && lower.includes(p.businessName.toLowerCase()))) {
        return true;
      }
    }

    // Check if user requests a new search or explicitly names a business/place category (without referencing prior results)
    if (
      /^(?:now\s+)?(?:find|search(?:\s+for)?|look\s+for|locate|tell\s+me(?:\s+the)?|show\s+me(?:\s+the)?|give\s+me(?:\s+the)?|list)\s+(?:the\s+)?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|more|other|another|new)\s+(?!more\b|closest\b|nearest\b)/i.test(lower) ||
      /\b(?:find|search\s+for|show\s+me)\s+(?:5|five|10|ten|\d+)\s+more\b/i.test(lower) ||
      (/\b(?:in|at)\s+(?!me\b|here\b)[a-z]{3,}/i.test(lower) && !/\b(?:within|less than)\s+\d+/i.test(lower)) ||
      (extractLocalCategory(lower) && !/\b(?:these|those|among\s+(?:all\s+)?(?:these|the|those)|which\s+of\s+these|compare)\b/i.test(lower))
    ) {
      return false;
    }

    // Check if category changed (e.g. laptop repair -> parks, hospitals -> restaurants) when previous results exist
    if (lastResearchResults) {
      if (this.detectCategoryChange(lower, lastResearchResults)) {
        return false;
      }

      // If the user explicitly names a category + "near me" / "nearby", treat as a new search
      if (extractLocalCategory(lower) && /\b(near\s+me|nearby|around\s+me)\b/i.test(lower)) {
        return false;
      }

      // Check if query mentions a business from previous results
      const providers = lastResearchResults.providers || (Array.isArray(lastResearchResults) ? lastResearchResults : []);
      if (Array.isArray(providers) && providers.some((p) => p.businessName && lower.includes(p.businessName.toLowerCase()))) {
        return true;
      }
    }

    // Check for follow-up inquiry patterns
    const followUpPatterns = [
      /\b(?:among\s+(?:all\s+)?(?:these|the|those)|which\s+(?:one|centre|center|theatre|theater|cinema|hospital|restaurant|park|mall|shop|place)\s+is)\b/i,
      /\b(?:which\s+(?:is|one\s+is)\s+(?:closely\s*near|closest|closer|nearest|second\s*closest|third\s*closest|cheapest|best|highest|top))\b/i,
      /\b(?:(?:show|give|tell)(?:\s+me)?(?:\s+only)?\s+(?:the\s+)?(?:closest|nearest|top)\s+(?:\d+|one|two|three|four|five))\b/i,
      /\b(?:which\s+of\s+these\s+is|closest\s+(?:one|to\s+me)|nearest\s+(?:one|to\s+me)|second\s+closest|third\s+closest)\b/i,
      /\b(?:(?:address|phone|contact|directions?|details)\s+of\s+(?:the\s+)?(?:first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th|that|closest))\b/i,
      /\b(?:show\s+me\s+its\s+address|give\s+me\s+its\s+address|give\s+me\s+directions\s+to\s+that|directions\s+to\s+that\s+centre)\b/i,
      /\b(?:highest\s*rating|best\s*rating|which\s+has\s+the\s+highest\s*rating|cheapest|lowest\s*cost)\b/i,
      /\b(?:within\s+\d+\s*(?:km|kilometers?)|less\s+than\s+\d+\s*(?:km|kilometers?)|centres?\s+within\s+\d+)\b/i,
      /\b(?:compare\s+(?:the\s+)?(?:first|second|third|1st|2nd|3rd|these|all|both)|compare\s+.*and\s+.*)\b/i,
      /\b(?:give\s+me\s+directions\s+to\s+(?:that|the\s+closest|the\s+first|the\s+second|the\s+third)|show\s+me\s+directions\s+to\s+the\s+closest)\b/i,
      /(?:(?:show|display|view|render|put)\s+(?:me\s+)?(?:all\s+)?(?:these|the|those|\d+|one|two|three|four|five)?\s*(?:locations?|places?|centres?|centers?|theatres?|cinemas?|shops?|spots?|results?)?\s*(?:on\s+(?:the\s+)?map|on\s+map)|(?:show|display|view)\s+(?:the\s+)?map|where\s+(?:are\s+)?(?:these|those|all\s+(?:the|these))\s+(?:businesses|centres|locations)\s+located|map\s+(?:the\s+)?(?:closest|all|\d+|these|those)|can\s+you\s+show\s+(?:those|these|the|all)?\s*locations\s+on\s+(?:the\s+)?map|show\s+(?:those\s+|these\s+)?locations\s+on\s+map)/i,
      /\b(?:which\s+(?:one\s+)?is\s+best\s+based\s+on\s+(?:the\s+)?available\s+information|which\s+is\s+the\s+best\s+option)\b/i,
      /\b(?:which\s+of\s+these\s+are\s+open\s+now|opening\s+hours|what\s+are\s+their\s+(?:opening\s+)?hours|show\s+their\s+phone\s+numbers?)\b/i,
      /^(?:please\s+)?(?:only\s+(?:show\s+)?verified(?:\s+providers?)?|show\s+(?:only\s+)?verified(?:\s+providers?)?)[?.!]*$/i,
      /^(?:please\s+)?(?:show|give|list)\s+(?:me\s+)?(?:their\s+)?(?:phone\s+numbers?|contact\s+(?:details|info|information|numbers?))[?.!]*$/i,
      /^(?:please\s+)?(?:show|find|give)\s+(?:me\s+)?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)?\s*more(?:\s+providers?)?[?.!]*$/i,
    ];

    return followUpPatterns.some((pattern) => pattern.test(lower));
  }

  /**
   * Detect if the query switches to a different business or place category
   */
  detectCategoryChange(lower, prevContextOrCategory) {
    if (!prevContextOrCategory) return false;
    const prevKey = typeof prevContextOrCategory === 'string'
      ? extractLocalCategory(prevContextOrCategory)?.key || null
      : (prevContextOrCategory.categoryKey ||
          extractLocalCategory(prevContextOrCategory.serviceCategory || prevContextOrCategory.categoryTitle || '')?.key ||
          null);

    const newCat = extractLocalCategory(lower);
    if (!newCat || !prevKey) return false;
    return newCat.key !== prevKey;
  }

  /**
   * Process a follow-up inquiry purely against previously retrieved structured business records
   * ZERO external API calls, ZERO network timeouts, ZERO transactions
   */
  async processFollowUp(taskContext) {
    const userRequest = taskContext.userRequest || '';
    const conversationId = taskContext.conversationId || taskContext.conversation?._id?.toString() || 'default-conv';
    const requestId = taskContext.requestId || `req-${Date.now().toString(36)}`;
    const lower = userRequest.toLowerCase().trim();

    const lastResearchResults =
      taskContext.lastResearchResults ||
      taskContext.previousResults ||
      this.conversationResultsCache.get(conversationId) ||
      null;

    const completedAt = new Date();

    // If no previous research results exist for this conversation
    if (!lastResearchResults || !Array.isArray(lastResearchResults.providers) || lastResearchResults.providers.length === 0) {
      logger.info(`[Local Service Researcher] Diagnostics:`, {
        requestId,
        conversationId,
        previousMissionId: null,
        executionType: 'LOCAL_RESEARCH_FOLLOW_UP',
        detectedIntent: 'NO_PREVIOUS_RESULTS',
        followUpReferenceResolution: null,
        previousBusinessResultsCount: 0,
        newProviderApiCallMade: false,
        apiCallReason: 'No previous business research results found in this conversation',
        finalResponseStatus: 'NO_RESULTS',
      });

      const fallbackMsg = "I don't have any previous business search results in this conversation to refer to. Please specify what you'd like to search for (e.g., \"Find 5 mobile service centres near me\").";
      return {
        status: 'completed',
        isFollowUp: true,
        executionType: 'LOCAL_RESEARCH_FOLLOW_UP',
        followUpAnswer: fallbackMsg,
        providers: [],
        providersFound: 0,
        recommendation: null,
        locationData: null,
        noContactGuarantee: 'Research completed. No business was contacted and no booking or transaction was made.',
      };
    }

    const providers = [...lastResearchResults.providers];
    const categoryTitle = lastResearchResults.categoryTitle || 'Local Services';
    const countWords = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten' };
    const countText = countWords[providers.length] || `${providers.length}`;

    // Dynamic Response Type Classification & Presentation Mode (Sections 2 & 5)
    const responseType = this.classifyLocalServiceQuery(userRequest, lastResearchResults);
    const presentationMode = this.getPresentationMode(responseType, userRequest);

    // Sort providers by distance ascending for distance-based queries
    const sortedByDist = [...providers].sort((a, b) => {
      const dA = a.distanceKmNum ?? (parseFloat(a.distance) || 9999);
      const dB = b.distanceKmNum ?? (parseFloat(b.distance) || 9999);
      return dA - dB;
    });

    const closest = sortedByDist[0];
    let resolvedIntent = responseType;
    let resolvedReferenceText = closest ? closest.businessName : 'closest';
    let answer = '';
    let targetFocused = closest;

    // 1. Check if user mentioned a specific business name from previous results
    const namedBusiness = providers.find((p) => p.businessName && lower.includes(p.businessName.toLowerCase()));

    // 2. Specific question handling
    if (namedBusiness && /(directions?|address|where|details|phone|contact)/i.test(lower)) {
      resolvedIntent = 'NAMED_BUSINESS_LOOKUP';
      resolvedReferenceText = namedBusiness.businessName;
      targetFocused = namedBusiness;

      if (/(directions?|how\s+to\s+get|navigation|route)/i.test(lower)) {
        answer = `Here are the directions to **${namedBusiness.businessName}**:\n\n- **Address**: ${namedBusiness.address}\n- **Distance**: ${namedBusiness.distanceKm || namedBusiness.distance || 'Distance unavailable from source'}\n- **Directions**: [Get Directions](${namedBusiness.directionsUrl})`;
      } else if (/(address)/i.test(lower)) {
        answer = `The address of **${namedBusiness.businessName}** is:\n\n**${namedBusiness.address}**\n\n- **Distance**: ${namedBusiness.distanceKm || namedBusiness.distance || 'Distance unavailable from source'}\n- **Directions**: [Get Directions](${namedBusiness.directionsUrl})`;
      } else if (/(phone|contact|number|call)/i.test(lower)) {
        const phoneStr = namedBusiness.phone ? `**${namedBusiness.phone}**` : 'not publicly listed in the open directory';
        answer = `The contact number for **${namedBusiness.businessName}** is: ${phoneStr}.\n\n- **Address**: ${namedBusiness.address}\n- **Distance**: ${namedBusiness.distanceKm || namedBusiness.distance || 'Distance unavailable from source'}\n- **Directions**: [Get Directions](${namedBusiness.directionsUrl})`;
      } else {
        answer = `### ${namedBusiness.businessName}\n\n- **Address**: ${namedBusiness.address}\n- **Distance**: ${namedBusiness.distanceKm || namedBusiness.distance || 'Distance unavailable from source'}\n- **Directions**: [Get Directions](${namedBusiness.directionsUrl})\n- **Contact**: ${namedBusiness.phone || 'Not publicly listed in open directory'}\n- **Rating**: ${namedBusiness.rating ? `★ ${namedBusiness.rating}` : 'Not publicly listed in open directory'}`;
      }
    } else if (/(second|2nd)\s+closest/i.test(lower)) {
      resolvedIntent = 'SECOND_CLOSEST';
      const second = sortedByDist[1] || sortedByDist[0];
      resolvedReferenceText = second.businessName;
      targetFocused = second;

      answer = `**${second.businessName} is the second closest among the ${countText} ${categoryTitle.toLowerCase()} found.**\n\n- **Distance**: ${second.distanceKm || second.distance || 'Distance unavailable from source'}\n- **Address**: ${second.address}\n- **Directions**: [Get Directions](${second.directionsUrl})`;
      if (second.phone) answer += `\n- **Contact**: ${second.phone}`;
    } else if (/(third|3rd)\s+closest/i.test(lower)) {
      resolvedIntent = 'THIRD_CLOSEST';
      const third = sortedByDist[2] || sortedByDist[sortedByDist.length - 1];
      resolvedReferenceText = third.businessName;
      targetFocused = third;

      answer = `**${third.businessName} is the third closest among the ${countText} ${categoryTitle.toLowerCase()} found.**\n\n- **Distance**: ${third.distanceKm || third.distance || 'Distance unavailable from source'}\n- **Address**: ${third.address}\n- **Directions**: [Get Directions](${third.directionsUrl})`;
    } else if (/\b(?:closest|nearest|top)\s+(one|two|three|four|five|\d+)\b/i.test(lower)) {
      resolvedIntent = 'CLOSEST_N';
      const wordMap = { one: 1, two: 2, three: 3, four: 4, five: 5 };
      const nMatch = lower.match(/\b(?:closest|nearest|top)\s+(one|two|three|four|five|\d+)\b/i);
      const n = nMatch ? (wordMap[nMatch[1].toLowerCase()] || parseInt(nMatch[1], 10) || 3) : 3;
      const sliced = sortedByDist.slice(0, n);
      resolvedReferenceText = `closest ${sliced.length} ${categoryTitle.toLowerCase()}`;
      targetFocused = sliced[0] || closest;

      answer = `### Closest ${sliced.length} ${categoryTitle}\n\nHere are the **${sliced.length}** closest ${categoryTitle.toLowerCase()} from your previous results:\n\n`;
      sliced.forEach((p, idx) => {
        answer += `${idx + 1}. **${p.businessName}** — ${p.distanceKm || p.distance || 'Distance unavailable from source'}\n   - **Address**: ${p.address}\n   - **Directions**: [Get Directions](${p.directionsUrl})\n\n`;
      });
    } else if (/(closely\s*near|closest|nearest|closer\b|which.*near)/i.test(lower)) {
      resolvedIntent = 'CLOSEST';
      resolvedReferenceText = closest.businessName;
      targetFocused = closest;

      answer = `**${closest.businessName} is the closest among the ${countText} ${categoryTitle.toLowerCase()} you found.**\n\n- **Distance**: ${closest.distanceKm || closest.distance || 'Distance unavailable from source'}\n- **Address**: ${closest.address}\n- **Directions**: [Get Directions](${closest.directionsUrl})`;
      if (closest.phone) answer += `\n- **Contact**: ${closest.phone}`;
      if (closest.website) answer += `\n- **Website**: [Visit Website](${closest.website})`;
    } else if (/(highest\s*rating|best\s*rating|top\s*rating|reviews?)/i.test(lower)) {
      resolvedIntent = 'RATING_COMPARISON';
      resolvedReferenceText = 'all providers rating check';
      const withRating = providers.filter((p) => p.rating !== null && typeof p.rating === 'number' && p.rating > 0);
      if (withRating.length > 0) {
        withRating.sort((a, b) => b.rating - a.rating);
        const best = withRating[0];
        targetFocused = best;
        answer = `**${best.businessName}** has the highest rating among the retrieved options with a rating of ★ **${best.rating}** (${best.reviewsCount || 0} reviews).\n\n- **Distance**: ${best.distanceKm || best.distance || 'Distance unavailable from source'}\n- **Address**: ${best.address}\n- **Directions**: [Get Directions](${best.directionsUrl})`;
      } else {
        answer = `The previously retrieved ${categoryTitle.toLowerCase()} from the OpenStreetMap open directory do not contain public customer review ratings. None of the ${countText} options listed has a verified rating record in the public directory.`;
      }
    } else if (/(cheapest|lowest\s*cost|pricing|fees?|affordable|cost)/i.test(lower)) {
      resolvedIntent = 'PRICE_INQUIRY';
      resolvedReferenceText = 'pricing inquiry across providers';
      answer = `The retrieved open directory records for these ${categoryTitle.toLowerCase()} do not contain public pricing or service fee schedules. Service charges vary depending on device model, required replacement parts, and repair scope. Please contact the provider directly to verify pricing.`;
    } else if (/(within\s+\d+|less\s+than\s+\d+|centres?\s+within|under\s+\d+)/i.test(lower)) {
      resolvedIntent = 'DISTANCE_FILTER';
      const distMatch = lower.match(/(?:within|less than|under)\s+(\d+(?:\.\d+)?)\s*(?:km|kilometers?)/i);
      const maxDist = distMatch ? parseFloat(distMatch[1]) : 8;
      resolvedReferenceText = `within ${maxDist} km`;

      const filtered = sortedByDist.filter((p) => p.distanceKmNum !== null && p.distanceKmNum <= maxDist);
      if (filtered.length > 0) {
        answer = `### Verified ${categoryTitle} Within ${maxDist} km\n\nFound **${filtered.length}** centre(s) within ${maxDist} km of your location:\n\n`;
        filtered.forEach((p, idx) => {
          answer += `${idx + 1}. **${p.businessName}** — ${p.distanceKm || p.distance || 'Distance unavailable from source'}\n   - **Address**: ${p.address}\n   - **Directions**: [Get Directions](${p.directionsUrl})\n\n`;
        });
      } else {
        answer = `None of the previously retrieved ${categoryTitle.toLowerCase()} are within ${maxDist} km of your location. The closest verified option is **${sortedByDist[0].businessName}** at ${sortedByDist[0].distance || sortedByDist[0].distanceKm}.`;
      }
    } else if (/(compare|versus|vs\b|difference)/i.test(lower)) {
      resolvedIntent = 'COMPARISON';
      let idx1 = 0;
      let idx2 = 1;
      if (/first.*third|third.*first/i.test(lower)) { idx1 = 0; idx2 = 2; }
      else if (/second.*third|third.*second/i.test(lower)) { idx1 = 1; idx2 = 2; }
      else if (/first.*second|second.*first/i.test(lower)) { idx1 = 0; idx2 = 1; }

      const p1 = providers[idx1] || providers[0];
      const p2 = providers[idx2] || providers[1] || providers[0];
      resolvedReferenceText = `${p1.businessName} vs ${p2.businessName}`;

      answer = `### Comparison: 1. ${p1.businessName} vs 2. ${p2.businessName}\n\n`;
      answer += `| Attribute | ${p1.businessName} | ${p2.businessName} |\n`;
      answer += `| :--- | :--- | :--- |\n`;
      answer += `| **Distance** | ${p1.distanceKm || p1.distance || 'Distance unavailable from source'} | ${p2.distanceKm || p2.distance || 'Distance unavailable from source'} |\n`;
      answer += `| **Address** | ${p1.address} | ${p2.address} |\n`;
      answer += `| **Directions** | [Get Directions](${p1.directionsUrl}) | [Get Directions](${p2.directionsUrl}) |\n`;
      answer += `| **Rating** | ${p1.rating ? `★ ${p1.rating}` : 'Not publicly listed'} | ${p2.rating ? `★ ${p2.rating}` : 'Not publicly listed'} |\n`;
      answer += `| **Contact** | ${p1.phone || 'Not publicly listed'} | ${p2.phone || 'Not publicly listed'} |\n\n`;
      const diff = Math.abs(Math.round(((p2.distanceKmNum || 0) - (p1.distanceKmNum || 0)) * 10) / 10);
      answer += `**Summary:** **${(p1.distanceKmNum || 0) <= (p2.distanceKmNum || 0) ? p1.businessName : p2.businessName}** is closer to your coordinates by ${diff} km.`;
    } else if (/(show\s+me\s+its\s+address|give\s+me\s+its\s+address|its\s+address)/i.test(lower)) {
      resolvedIntent = 'FOCUSED_ADDRESS';
      const ref = lastResearchResults.lastFocusedBusiness || closest;
      resolvedReferenceText = ref.businessName;
      targetFocused = ref;
      answer = `The address of **${ref.businessName}** is:\n\n**${ref.address}**\n\n- **Distance**: ${ref.distanceKm || ref.distance || 'Distance unavailable from source'}\n- **Directions**: [Get Directions](${ref.directionsUrl})`;
    } else if (/(give\s+me\s+directions\s+to\s+that|directions\s+to\s+that\s+centre|directions\s+to\s+that|directions\s+to\s+the\s+closest)/i.test(lower)) {
      resolvedIntent = 'DIRECTIONS';
      const ref = lastResearchResults.lastFocusedBusiness || closest;
      resolvedReferenceText = ref.businessName;
      targetFocused = ref;
      answer = `Here are the directions to **${ref.businessName}**:\n\n- **Address**: ${ref.address}\n- **Distance**: ${ref.distanceKm || ref.distance || 'Distance unavailable from source'}\n- **Navigation Link**: [Open Google Maps Directions](${ref.directionsUrl})`;
    } else if (/(address\s+of\s+the|address\s+of)/i.test(lower) || /(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)/i.test(lower)) {
      resolvedIntent = 'ORDINAL_INSPECTION';
      let targetIndex = 0;
      let ordinalWord = 'first';
      if (/second|2nd/i.test(lower)) { targetIndex = 1; ordinalWord = 'second'; }
      else if (/third|3rd/i.test(lower)) { targetIndex = 2; ordinalWord = 'third'; }
      else if (/fourth|4th/i.test(lower)) { targetIndex = 3; ordinalWord = 'fourth'; }
      else if (/fifth|5th/i.test(lower)) { targetIndex = 4; ordinalWord = 'fifth'; }

      const target = providers[targetIndex];
      if (!target) {
        answer = `You previously found ${providers.length} ${categoryTitle.toLowerCase()}. There is no ${ordinalWord} centre in the result set.`;
      } else {
        resolvedReferenceText = `${ordinalWord} (${target.businessName})`;
        targetFocused = target;

        if (/(address)/i.test(lower)) {
          answer = `The address of **${target.businessName}** (${ordinalWord} centre) is:\n\n**${target.address}**\n\n- **Distance**: ${target.distanceKm || target.distance || 'Distance unavailable from source'}\n- **Directions**: [Get Directions](${target.directionsUrl})`;
        } else if (/(phone|contact|number|call)/i.test(lower)) {
          const phoneStr = target.phone ? `**${target.phone}**` : 'not publicly listed in the OpenStreetMap open directory';
          answer = `The contact number for **${target.businessName}** (${ordinalWord} centre) is: ${phoneStr}.\n\n- **Address**: ${target.address}\n- **Distance**: ${target.distanceKm || target.distance || 'Distance unavailable from source'}\n- **Directions**: [Get Directions](${target.directionsUrl})`;
        } else {
          answer = `### ${target.businessName} (${ordinalWord} result)\n\n- **Address**: ${target.address}\n- **Distance**: ${target.distanceKm || target.distance || 'Distance unavailable from source'}\n- **Directions**: [Get Directions](${target.directionsUrl})\n- **Contact**: ${target.phone || 'Not publicly listed in open directory'}\n- **Rating**: ${target.rating ? `★ ${target.rating}` : 'Not publicly listed in open directory'}`;
        }
      }
    } else if (responseType === 'MAP_REQUEST' || /(map|locations?)/i.test(lower)) {
      resolvedIntent = 'MAP_VIEW';
      resolvedReferenceText = 'all locations on map';
      answer = `### Verified ${categoryTitle} Locations on Map\n\nHere are the locations of the **${providers.length}** verified ${categoryTitle.toLowerCase()} from your search displayed on the interactive map below:\n\n`;
      providers.forEach((p, idx) => {
        answer += `${idx + 1}. **${p.businessName}** — ${p.distanceKm || p.distance || 'Distance unavailable from source'}\n   - **Address**: ${p.address}\n   - **Directions**: [Get Directions](${p.directionsUrl})\n`;
      });
      answer += `\n*Interactive map rendered below with verified coordinate markers.* 📍`;
    } else if (/^(?:please\s+)?(?:only\s+(?:show\s+)?verified|show\s+(?:only\s+)?verified)/i.test(lower)) {
      resolvedIntent = 'VERIFIED_FILTER';
      const verified = providers.filter((p) => p.categoryVerificationStatus === 'verified_match' || p.verificationStatus === VERIFICATION_STATUSES.CONFIRMED);
      resolvedReferenceText = `${verified.length} verified providers`;
      if (verified.length > 0) {
        answer = `### Verified ${categoryTitle} (${verified.length})\n\n`;
        verified.forEach((p, idx) => {
          answer += `${idx + 1}. **${p.businessName}** — ${p.distanceKm || p.distance || 'Distance unavailable from source'}\n   - **Address**: ${p.address}\n`;
        });
      } else {
        answer = `None of the previously listed ${categoryTitle.toLowerCase()} could be independently verified in the source directory.`;
      }
    } else if (/(?:phone\s+numbers?|contact\s+(?:details|info|information|numbers?))/i.test(lower)) {
      resolvedIntent = 'CONTACT_DETAILS';
      resolvedReferenceText = 'verified contact details';
      answer = `### Contact Details for ${categoryTitle}\n\n`;
      providers.forEach((p, idx) => {
        const contactParts = [];
        if (p.phone) contactParts.push(`Phone: **${p.phone}**`);
        if (p.website) contactParts.push(`Website: ${p.website}`);
        answer += `${idx + 1}. **${p.businessName}** — ${contactParts.length ? contactParts.join(' | ') : 'No verified contact information available in source data'}\n`;
      });
    } else if (/\bmore(?:\s+providers?)?[?.!]*$/i.test(lower)) {
      resolvedIntent = 'MORE_RESULTS';
      resolvedReferenceText = 'additional providers check';
      answer = `All **${providers.length}** verified ${categoryTitle.toLowerCase()} found in the current search radius are already displayed above. Try increasing your search radius (e.g., "Search within 10 km") or specifying another area to discover additional providers.`;
    } else if (/(opening\s+hours|what\s+are\s+their\s+(?:opening\s+)?hours|which.*open\s+now|open\s+now)/i.test(lower)) {
      resolvedIntent = 'OPENING_HOURS_CHECK';
      resolvedReferenceText = 'operating hours inspection';
      answer = `### Opening Hours (${categoryTitle})\n\n`;
      providers.forEach((p, idx) => {
        answer += `${idx + 1}. **${p.businessName}** — ${p.openingHours ? p.openingHours : 'Opening hours unavailable in source'}\n`;
      });
    } else if (/\b(?:show|give|list)\s+(?:their|all)\s+(?:phone|contact)\s*(?:numbers?)?\b/i.test(lower)) {
      resolvedIntent = 'PHONE_NUMBERS_LIST';
      resolvedReferenceText = 'contact numbers';
      answer = `### Contact Numbers (${categoryTitle})\n\n`;
      providers.forEach((p, idx) => {
        answer += `${idx + 1}. **${p.businessName}** — ${p.phone ? p.phone : 'Contact information unavailable'}\n`;
      });
    } else if (/(best\s*based\s*on|best\s*option|which\s*is\s*best)/i.test(lower)) {
      resolvedIntent = 'BEST_AVAILABLE';
      resolvedReferenceText = closest.businessName;
      targetFocused = closest;
      answer = `Based on the verified open directory records, **${closest.businessName}** is the recommended option as it is the closest verified centre (${closest.distanceKm || closest.distance || 'Distance unavailable from source'} away) with confirmed address records.`;
    } else {
      // General fall-through: default to closest with full summary
      resolvedIntent = 'GENERAL_FOLLOW_UP';
      resolvedReferenceText = closest.businessName;
      targetFocused = closest;
      answer = `**${closest.businessName}** is the closest verified option (${closest.distanceKm || closest.distance || 'Distance unavailable from source'} away) among your ${countText} results.\n\n- **Address**: ${closest.address}\n- **Directions**: [Get Directions](${closest.directionsUrl})`;
    }

    // Append strict research guarantee
    answer += `\n\n*Research completed. No business was contacted and no booking or transaction was made.*`;

    // Update in-memory lastFocusedBusiness for multi-turn conversational chaining
    lastResearchResults.lastFocusedBusiness = targetFocused;
    if (conversationId) {
      this.conversationResultsCache.set(conversationId, {
        ...lastResearchResults,
        lastFocusedBusiness: targetFocused,
        updatedAt: completedAt,
      });
    }

    // Conditional Map Data: Populated ONLY when current request explicitly requires a map (e.g. MAP_REQUEST)
    const activeLocationData = presentationMode.showMap && lastResearchResults.locationData
      ? {
          ...lastResearchResults.locationData,
          showBusinessList: presentationMode.showBusinessList,
        }
      : null;

    // Section 10 Diagnostic Logging
    logger.info(`[Local Service Researcher] Diagnostics:`, {
      requestId,
      conversationId,
      previousMissionId: lastResearchResults.missionId || null,
      executionType: 'LOCAL_RESEARCH_FOLLOW_UP',
      responseType,
      showMap: presentationMode.showMap,
      showBusinessList: presentationMode.showBusinessList,
      detectedIntent: resolvedIntent,
      followUpReferenceResolution: resolvedReferenceText,
      previousBusinessResultsCount: providers.length,
      newProviderApiCallMade: false,
      apiCallReason: 'Answered directly from conversation memory without external API call',
      finalResponseStatus: 'RESULTS_FOUND',
    });

    return {
      status: 'completed',
      isFollowUp: true,
      executionType: 'LOCAL_RESEARCH_FOLLOW_UP',
      responseType,
      presentationMode,
      showMap: presentationMode.showMap,
      showBusinessList: presentationMode.showBusinessList,
      followUpAnswer: answer,
      answer,
      providers: presentationMode.showBusinessList ? providers : [],
      businesses: presentationMode.showBusinessList ? providers : [],
      providersFound: providers.length,
      locationData: activeLocationData,
      params: lastResearchResults.params || { targetLocation: lastResearchResults.searchLocation, categoryTitle },
      recommendation: {
        primaryChoice: targetFocused?.businessName || closest.businessName,
        rationale: answer,
      },
      lastFocusedBusiness: targetFocused,
      noContactGuarantee: 'Research completed. No business was contacted and no booking or transaction was made.',
    };
  }
}

export const localServiceResearcher = new LocalServiceResearcher();
export default localServiceResearcher;
