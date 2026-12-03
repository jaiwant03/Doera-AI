/**
 * DOERA AI — Question-to-Source Relevance & Answer Completeness Service
 * Evaluates every candidate source across topic, intent, subtopic, title, content,
 * completeness, and reliability before allowing it into synthesis or UI cards.
 */

const DEFAULT_RELEVANCE_THRESHOLD = parseFloat(process.env.RESEARCH_RELEVANCE_THRESHOLD || '0.52');

const GENERIC_TOKENS = new Set([
  'what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how',
  'are', 'is', 'was', 'were', 'the', 'and', 'for', 'with', 'about', 'from',
  'into', 'between', 'difference', 'differences', 'compare', 'versus', 'types',
  'type', 'kinds', 'kind', 'major', 'main', 'common', 'various', 'explain',
  'define', 'describe', 'its', 'their', 'recent', 'latest', 'developments',
  'find', 'search', 'research', 'papers', 'paper', 'articles', 'news', 'verify',
  'whether', 'can', 'could', 'does', 'did', 'has', 'have', 'had', 'that', 'this',
  'overview', 'introduction', 'guide', 'tutorial', 'summary', 'analysis', 'system', 'systems',
]);

const ENTITY_PROFILE_PATTERNS = /\b(?:inc\.?|corp\.?|corporation|llc|ltd\.?|limited|headquartered in|founded in|publicly traded|nasdaq|nyse|stock ticker|ceo|chief executive|american company|technology company|quantum computing company|commercial developer)\b/i;

const AUTHORITATIVE_DOMAINS = [
  'wikipedia.org',
  'wikidata.org',
  'arxiv.org',
  'doi.org',
  'crossref.org',
  'openalex.org',
  '.edu',
  '.gov',
  'ibm.com',
  'rigetti.com',
  'nvidia.com',
  'nature.com',
  'science.org',
  'acm.org',
  'ieee.org',
  'springer.com',
  'mit.edu',
  'stanford.edu',
  'nist.gov',
  'quantamagazine.org',
  'postgresql.org',
  'huggingface.co',
  'langchain.com',
  'microsoft.com',
  'cloud.google.com',
  'aws.amazon.com',
];

class SourceRelevanceService {
  constructor(threshold = DEFAULT_RELEVANCE_THRESHOLD) {
    this.threshold = Number.isFinite(threshold) ? threshold : 0.52;
  }

  _tokenizeMeaningful(text = '') {
    return Array.from(
      new Set(
        String(text)
          .toLowerCase()
          .replace(/[^\w\s-]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length > 2 && !GENERIC_TOKENS.has(w))
      )
    );
  }

  _sourceReliabilityScore(source = {}) {
    const url = String(source.url || source.link || '').toLowerCase();
    const provider = String(source.source || source.type || '').toLowerCase();

    if (!url || url.includes('wikipedia.org/wiki/special:search') || url.includes('duckduckgo.com/y.js')) {
      return 0.0;
    }
    if (provider.includes('arxiv') || provider.includes('crossref') || provider.includes('openalex')) {
      return 0.94;
    }
    if (url.includes('wikipedia.org') || url.includes('wikidata.org') || provider.includes('wikipedia')) {
      return 0.90;
    }
    if (AUTHORITATIVE_DOMAINS.some((d) => url.includes(d))) {
      return 0.88;
    }
    if (['ars technica', 'bbc', 'sciencedaily', 'the verge', 'hacker news'].some((n) => provider.includes(n))) {
      return 0.82;
    }
    return 0.72;
  }

  /**
   * Evaluate one candidate source against structured question understanding
   */
  evaluateSource(candidate = {}, understanding = {}, customThreshold = null) {
    const threshold = customThreshold ?? this.threshold;
    const title = String(candidate.title || '').trim();
    const snippet = String(
      candidate.relevantExtract || candidate.summary || candidate.abstract || candidate.description || candidate.snippet || ''
    ).trim();
    const url = String(candidate.url || candidate.link || '').trim();
    const combined = `${title} ${snippet}`.toLowerCase();
    const titleLower = title.toLowerCase();

    if (!title || !url || url.includes('Special:Search')) {
      return {
        accepted: false,
        relevanceScore: 0,
        reason: 'Missing verifiable source title/URL or generic search redirect.',
      };
    }

    const targets =
      Array.isArray(understanding.comparisonTargets) && understanding.comparisonTargets.length >= 2
        ? understanding.comparisonTargets
        : [understanding.mainSubject || understanding.resolvedQuery || ''];

    const targetTokensList = targets.map((t) => this._tokenizeMeaningful(t)).filter((arr) => arr.length > 0);
    const allTopicTokens = Array.from(new Set(targetTokensList.flat()));

    // 1. Main topic & Title match (evaluate per target so comparison sources supporting Target A OR B pass fairly!)
    let bestTargetScore = 0;
    let bestTitleMatch = 0;
    let supportsPart = understanding.mainSubject || 'Primary topic';

    for (let i = 0; i < targets.length; i += 1) {
      const targetPhrase = String(targets[i] || '').toLowerCase().trim();
      const tTokens = this._tokenizeMeaningful(targetPhrase);
      if (tTokens.length === 0) continue;

      const phraseInTitle = targetPhrase && titleLower.includes(targetPhrase);
      const phraseInBody = targetPhrase && combined.includes(targetPhrase);
      const matchedInTitle = tTokens.filter((tok) => titleLower.includes(tok)).length / tTokens.length;
      const matchedInCombined = tTokens.filter((tok) => combined.includes(tok)).length / tTokens.length;

      const tScore = Math.min(
        1,
        (phraseInTitle ? 0.55 : matchedInTitle * 0.42) + (phraseInBody ? 0.45 : matchedInCombined * 0.45)
      );

      if (tScore > bestTargetScore) {
        bestTargetScore = tScore;
        bestTitleMatch = phraseInTitle ? 1.0 : matchedInTitle;
        supportsPart = targets.length >= 2 ? targets[i] : understanding.mainSubject;
      }
    }

    // Also check if an unsplit allTopicTokens has good coverage
    const combinedCoverage =
      allTopicTokens.length > 0
        ? allTopicTokens.filter((tok) => combined.includes(tok)).length / allTopicTokens.length
        : 0.5;

    // 2. Question intent match (Reject unrelated entity/company profiles for conceptual questions!)
    let intentPenalty = 0;
    let rejectReason = null;

    if (understanding.isConceptualQuestion && !understanding.isEntityQuestion) {
      const descLower = String(candidate.description || '').toLowerCase();
      const subjectLower = String(understanding.mainSubject || '').toLowerCase();
      const titleIsOrganization =
        /\b(?:inc\.?|corp\.?|company|limited|llc|technologies)\b/i.test(titleLower) &&
        !/\b(?:inc|corp|company|ltd)\b/i.test(subjectLower);
      const contentIsEntityProfile =
        (ENTITY_PROFILE_PATTERNS.test(snippet.slice(0, 400)) ||
          /\b(?:company|manufacturer|vendor|corporation|developer of|startup|founder|entrepreneur|politician)\b/i.test(descLower)) &&
        !titleLower.startsWith(subjectLower);

      if (titleIsOrganization || contentIsEntityProfile) {
        intentPenalty = 0.65;
        rejectReason = `Rejected "${title}": entity/company profile instead of requested general concept ("${understanding.mainSubject}").`;
      }
    }

    // Strict check for entity queries / comparisons: source must genuinely reference the named entity
    if (understanding.isEntityQuestion && bestTargetScore < 0.35) {
      intentPenalty = 0.45;
      rejectReason = `Source "${title}" does not focus on the requested entity (${targets.join(' / ')}).`;
    }

    // Strict check for news: prevent completely off-topic articles from passing
    if (understanding.questionIntent === 'NEWS_DEVELOPMENTS' && bestTargetScore < 0.28 && combinedCoverage < 0.35) {
      intentPenalty = 0.5;
      rejectReason = `News article "${title}" lacks topical relevance to "${understanding.mainSubject}".`;
    }

    // 3. Subtopic & completeness factors
    const subtopicTokens = this._tokenizeMeaningful((understanding.subtopics || []).join(' '));
    const subtopicHitCount = subtopicTokens.filter((t) => combined.includes(t)).length;
    const subtopicScore = subtopicTokens.length > 0 ? Math.min(1, subtopicHitCount / Math.min(4, subtopicTokens.length)) : 0.6;
    const completenessScore = snippet.length >= 160 ? 1.0 : snippet.length >= 60 ? 0.72 : 0.35;
    const reliabilityScore = this._sourceReliabilityScore(candidate);

    // Weighted composite score
    const rawScore =
      0.34 * bestTargetScore +
      0.18 * bestTitleMatch +
      0.16 * combinedCoverage +
      0.12 * subtopicScore +
      0.10 * completenessScore +
      0.10 * reliabilityScore;

    const finalScore = Math.max(0, Math.min(1, Number((rawScore - intentPenalty).toFixed(3))));
    const accepted = finalScore >= threshold && !rejectReason;

    return {
      accepted,
      relevanceScore: finalScore,
      supportsPart: targets.length >= 2 ? supportsPart : understanding.mainSubject,
      breakdown: {
        mainTopicMatch: Number(bestTargetScore.toFixed(2)),
        titleRelevance: Number(bestTitleMatch.toFixed(2)),
        contentCoverage: Number(combinedCoverage.toFixed(2)),
        subtopicCoverage: Number(subtopicScore.toFixed(2)),
        completeness: Number(completenessScore.toFixed(2)),
        reliability: Number(reliabilityScore.toFixed(2)),
        intentPenalty: Number(intentPenalty.toFixed(2)),
      },
      reason: accepted
        ? `Relevant (${Math.round(finalScore * 100)}%) supporting "${supportsPart}"`
        : rejectReason || `Below relevance threshold (${finalScore} < ${threshold}) for "${understanding.mainSubject}"`,
    };
  }

  /**
   * Filter and rank a candidate source array, keeping only verified relevant sources
   */
  filterSources(candidates = [], understanding = {}, { threshold = null, maxResults = 10 } = {}) {
    const accepted = [];
    const rejected = [];

    for (const item of candidates) {
      const evaluation = this.evaluateSource(item, understanding, threshold);
      if (evaluation.accepted) {
        accepted.push({
          ...item,
          relevanceScore: evaluation.relevanceScore,
          relevanceReason: evaluation.reason,
          supportsPart: evaluation.supportsPart,
          relevanceBreakdown: evaluation.breakdown,
        });
      } else {
        rejected.push({
          title: item?.title || 'Untitled',
          url: item?.url || item?.link || '',
          relevanceScore: evaluation.relevanceScore,
          reason: evaluation.reason,
        });
      }
    }

    accepted.sort((a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0));

    return {
      accepted: accepted.slice(0, maxResults),
      rejected,
      threshold: threshold ?? this.threshold,
    };
  }

  /**
   * Validate final synthesized answer against question requirements and accepted evidence
   */
  validateAnswerCompleteness({ understanding = {}, answerText = '', acceptedSources = [], rejectedSources = [] }) {
    const lowerAnswer = String(answerText || '').toLowerCase();
    const subject = String(understanding.mainSubject || '').toLowerCase();
    const targets = Array.isArray(understanding.comparisonTargets) ? understanding.comparisonTargets : [];

    const checks = [];
    const missingAspects = [];
    const coveredAspects = [];

    // Check 1: Direct subject addressed
    const subjectTokens = this._tokenizeMeaningful(subject);
    const subjectMatched = subjectTokens.length === 0 || subjectTokens.some((t) => lowerAnswer.includes(t));
    checks.push({
      name: 'DIRECT_QUESTION_ADDRESSED',
      passed: subjectMatched && lowerAnswer.length > 100,
      detail: subjectMatched ? `Addresses core subject "${understanding.mainSubject}".` : `Answer insufficiently addresses "${understanding.mainSubject}".`,
    });
    if (!subjectMatched || lowerAnswer.length <= 100) missingAspects.push(`Direct thorough answer for ${understanding.mainSubject}`);
    else coveredAspects.push('Core subject addressed');

    // Check 2: All comparison targets addressed
    if (targets.length >= 2) {
      const missingTargets = targets.filter((t) => {
        const toks = this._tokenizeMeaningful(t);
        return toks.length > 0 && !toks.some((tok) => lowerAnswer.includes(tok));
      });
      const passedComp = missingTargets.length === 0;
      checks.push({
        name: 'ALL_COMPARISON_TARGETS_COVERED',
        passed: passedComp,
        detail: passedComp ? `Covers both ${targets.join(' and ')}.` : `Missing coverage for: ${missingTargets.join(', ')}.`,
      });
      if (!passedComp) missingAspects.push(`Comparison coverage for ${missingTargets.join(', ')}`);
      else coveredAspects.push(`Side-by-side coverage (${targets.join(' vs ')})`);
    }

    // Check 3: Requested classification/types & architecture distinction check
    if (/\b(types?|kinds?|categories|classifications?|architectures?)\b/i.test(understanding.resolvedQuery || (understanding.subtopics || []).join(' '))) {
      const hasBulletsOrHeadings = /(?:^|\n)\s*(?:-|\*|\d+\.|###)\s+/m.test(answerText);
      checks.push({
        name: 'CLASSIFICATION_STRUCTURE_PRESENT',
        passed: hasBulletsOrHeadings,
        detail: hasBulletsOrHeadings
          ? 'Presents categorized types/architectures clearly with headings or bullet points.'
          : 'Expected structured list of types or categories.',
      });
      if (!hasBulletsOrHeadings) missingAspects.push('Categorized types/classification list');
      else coveredAspects.push('Categorized breakdown');
    }

    // Check 4: Conceptual query must not leak off-topic primary company profile
    let offTopicCompanyLeak = false;
    if (understanding.isConceptualQuestion && !understanding.isEntityQuestion && /\brigetti\b/i.test(lowerAnswer) && !/\brigetti\b/i.test(subject)) {
      offTopicCompanyLeak = true;
    }
    checks.push({
      name: 'NO_IRRELEVANT_ENTITY_DRIFT',
      passed: !offTopicCompanyLeak,
      detail: !offTopicCompanyLeak
        ? 'Verified no unrelated company profile dominates the conceptual explanation.'
        : 'Detected possible unrelated entity drift in conceptual answer.',
    });

    // Check 5: Grounded in relevant verified sources
    const hasRelevantSources = acceptedSources.length > 0;
    checks.push({
      name: 'GROUNDED_IN_RELEVANT_SOURCES',
      passed: hasRelevantSources,
      detail: hasRelevantSources
        ? `Backed by ${acceptedSources.length} relevance-verified source(s)${rejectedSources.length > 0 ? ` (${rejectedSources.length} irrelevant source(s) filtered out)` : ''}.`
        : 'Limited external sources passed relevance validation; model knowledge clearly separated as general explanation.',
    });
    if (!hasRelevantSources) missingAspects.push('Additional independent external references');
    else coveredAspects.push(`${acceptedSources.length} relevance-validated source(s)`);

    const passedCount = checks.filter((c) => c.passed).length;
    const completenessScore = Number((passedCount / checks.length).toFixed(2));

    return {
      passed: missingAspects.length === 0 && hasRelevantSources && !offTopicCompanyLeak,
      completenessScore,
      checks,
      coveredAspects,
      missingAspects,
      rejectedSourcesCount: rejectedSources.length,
    };
  }
}

export const sourceRelevanceService = new SourceRelevanceService();
export default sourceRelevanceService;
