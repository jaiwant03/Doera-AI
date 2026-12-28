/**
 * Strict 8-tier exact concept resolver:
 *   1. Exact canonical concept
 *   2. Exact domain-qualified concept
 *   3. Exact alias
 *   4. Exact multiword phrase
 *   5. Verified normalized variation (spelling / singular)
 *   6. Contextually supported equivalent (domain-scoped alias)
 *   7. Clarification if ambiguous (multiple distinct domains)
 *   8. Honest fallback if unsupported (never guesses unrelated records)
 */

import {
  extractCoreConceptPhrase,
  stripDomainQualifier,
  singularizePhrase,
} from './conceptNormalizer.js';
import { resolveExplicitDomain } from './domainResolver.js';

export function resolveConcept(rawQuery, index, options = {}) {
  const fullPhrase = extractCoreConceptPhrase(rawQuery);
  const stripped = stripDomainQualifier(fullPhrase);
  const singFull = singularizePhrase(fullPhrase);
  const singStripped = singularizePhrase(stripped);
  const explicitDomains = options.domain ? [options.domain] : resolveExplicitDomain(rawQuery);

  const pickFrom = (hits, tier) => {
    if (!hits || hits.length === 0) return null;
    if (hits.length === 1) {
      return { status: 'resolved', matchTier: tier, record: hits[0], candidates: hits };
    }
    if (explicitDomains.length > 0) {
      const domFiltered = hits.filter((r) => explicitDomains.includes(r.domain));
      if (domFiltered.length === 1) {
        return { status: 'resolved', matchTier: `${tier}_domain_filtered`, record: domFiltered[0], candidates: domFiltered };
      }
      if (domFiltered.length > 1) {
        return { status: 'ambiguous', matchTier: 'clarification', record: null, candidates: domFiltered };
      }
    }
    return { status: 'ambiguous', matchTier: 'clarification', record: null, candidates: hits };
  };

  // Tier 1: Exact canonical concept
  const t1 = pickFrom(index.byCanonical.get(fullPhrase), 'exact_canonical');
  if (t1) return t1;

  // Tier 2: Exact domain-qualified concept
  for (const dom of explicitDomains) {
    const t2a = pickFrom(index.byDomainCanonical.get(`${dom}::${stripped}`), 'exact_domain_canonical');
    if (t2a) return t2a;
    const t2b = pickFrom(index.byDomainAlias.get(`${dom}::${stripped}`), 'exact_domain_alias');
    if (t2b) return t2b;
    const t2c = pickFrom(index.byDomainAlias.get(`${dom}::${fullPhrase}`), 'exact_domain_alias');
    if (t2c) return t2c;
  }

  // Tier 3: Exact alias
  const t3 = pickFrom(index.byAlias.get(fullPhrase), 'exact_alias');
  if (t3) return t3;

  // Tier 4: Exact multiword phrase (domain-qualifier stripped)
  if (stripped && stripped !== fullPhrase && stripped.includes(' ')) {
    const t4a = pickFrom(index.byCanonical.get(stripped), 'exact_multiword_canonical');
    if (t4a) return t4a;
    const t4b = pickFrom(index.byAlias.get(stripped), 'exact_multiword_alias');
    if (t4b) return t4b;
  }

  // Tier 5: Verified normalized variation (singular/plural)
  for (const cand of [singFull, singStripped]) {
    if (!cand || cand === fullPhrase) continue;
    const t5a = pickFrom(index.byCanonical.get(cand), 'normalized_canonical');
    if (t5a) return t5a;
    const t5b = pickFrom(index.byAlias.get(cand), 'normalized_alias');
    if (t5b) return t5b;
  }

  // Tier 6: Contextually supported equivalent (bare stripped single-word alias when unambiguous)
  if (stripped && stripped !== fullPhrase) {
    const t6 = pickFrom(index.byAlias.get(stripped), 'contextual_alias');
    if (t6) return t6;
  }

  // Tier 8: Honest fallback (never substitute unrelated records)
  return { status: 'not_found', matchTier: 'honest_fallback', record: null, candidates: [] };
}
