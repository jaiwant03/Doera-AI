import llmService from './llmService.js';
import { logger } from '../utils/logger.js';

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

const NON_STOPWORDS = (text = '') =>
  String(text)
    .toLowerCase()
    .replace(/[^\w\s.-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !new Set([
      'what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how',
      'are', 'is', 'was', 'were', 'the', 'and', 'for', 'with', 'about', 'from',
      'into', 'between', 'difference', 'differences', 'compare', 'versus', 'types',
      'type', 'kinds', 'kind', 'major', 'main', 'common', 'various', 'explain',
      'define', 'describe', 'its', 'their', 'recent', 'latest', 'developments',
      'find', 'search', 'research', 'papers', 'paper', 'articles', 'news', 'verify',
      'whether', 'can', 'could', 'does', 'did', 'have', 'has', 'had', 'that', 'this',
    ]).has(w));

/**
 * DOERA AI — Research Question Understanding Service
 * Dynamically analyzes any research question to determine:
 * - Main subject & distinct entities / comparison targets
 * - Conceptual vs entity vs academic vs news vs verification intent
 * - Requested subtopics & expected answer structure
 * - Minimum necessary specialist agents & appropriate public source types
 */
class ResearchUnderstandingService {
  extractRequestedPaperLimit(text = '') {
    const numMatch = String(text).match(
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:recent\s+|top\s+|latest\s+|academic\s+|scientific\s+|research\s+)?papers?\b/i
    );
    if (!numMatch) return 5;
    const raw = numMatch[1].toLowerCase();
    const val = NUMBER_WORDS[raw] || parseInt(raw, 10);
    return Number.isFinite(val) && val > 0 ? Math.min(val, 12) : 5;
  }

  /**
   * Extract clean core concept phrase from natural-language questions
   * e.g. "What is quantum computing and its types?" -> "quantum computing"
   */
  extractCleanSubject(rawQuery = '') {
    let cleaned = String(rawQuery || '').trim();
    if (!cleaned) return '';

    // Strip embedded trailing subtopic clauses like "and its types", "and their applications", "with examples"
    cleaned = cleaned
      .replace(/[?!.]+$/g, '')
      .replace(
        /\s+\b(?:and\s+(?:its|their|the|different|major|various|common)?\s*(?:types?|kinds?|categories|classifications?|models?|architectures?|applications?|uses?|benefits?|advantages?|disadvantages?|features?|components?|examples?|working|principles?)|along\s+with\s+.*|with\s+(?:types?|examples?|applications?|bullet\s*points?|details?)|in\s+(?:simple\s+terms|detail|bullet\s*points?|brief))\b.*$/i,
        ''
      )
      .replace(/\b(?:in|using|with|as)\s+(?:bullet\s*points?|bullets|points|simple\s+terms|brief|a\s+list)\b/gi, ' ')
      .replace(
        /\b(?:find|search\s+for|look\s+up|get|retrieve)\s+(?:the\s+)?(?:latest\s+|recent\s+|top\s+)?(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)?\s*(?:academic\s+|scientific\s+|research\s+)?(?:papers?|studies|articles|developments)\s*(?:about|on|for|regarding|in)?\b/gi,
        ' '
      )
      .replace(
        /\b(?:compare\s+(?:the\s+)?findings|identify\s+(?:the\s+)?research\s+gaps|and\s+generate\s+(?:an?\s+)?(?:ieee|apa|mla|chicago)?\s*references?(?:\s+list)?|generate\s+(?:an?\s+)?(?:ieee|apa|mla|chicago)?\s*references?(?:\s+list)?|literature\s+review\s+(?:on|of))\b/gi,
        ' '
      )
      .replace(/\s+/g, ' ')
      .trim();

    let prev = '';
    while (cleaned !== prev) {
      prev = cleaned;
      cleaned = cleaned
        .replace(
          /^(?:please\s+)?(?:what\s+(?:is|are|was|were)(?:\s+the)?|who\s+(?:is|are|was|were)|which\s+(?:are|is)(?:\s+the)?|how\s+(?:does|do|is|are)|can\s+you\s+(?:explain|tell|list|give|compare)|tell\s+me\s+(?:what|about)|explain(?:\s+the)?|define|describe|summarize(?:\s+research\s+on|\s+recent\s+developments\s+in)?|research(?:\s+on)?|investigate|explore|analyze|study|list(?:\s+of)?|overview\s+of|summary\s+of|differences?\s+between|difference\s+between|comparison\s+(?:between|of)|compare|verify\s+(?:whether|if|that|claim:?)|fact[- ]?check:?|check\s+(?:whether|if)|whether|is\s+it\s+true\s+that|major|main|common|different|various|types?\s+of|kinds?\s+of|categories\s+of|classification\s+of|forms?\s+of|models?\s+of|architectures?\s+of|examples?\s+of|applications?\s+of|uses?\s+of|benefits?\s+of|advantages?\s+of|disadvantages?\s+of|features?\s+of|components?\s+of|the|a|an)\s+/i,
          ''
        )
        .replace(
          /\s+(?:types?|kinds?|categories|classifications?|forms?|variants?|examples?|applications?|uses?|benefits?|advantages?|disadvantages?|features?|components?|explained|explanation|meaning|definition|summary|does|do|factual\s+information)$/i,
          ''
        )
        .replace(/^[,.\s;:-]+|[,.\s;:-]+$/g, '')
        .trim();
    }

    return cleaned || String(rawQuery || '').trim();
  }

  /**
   * Detect two comparison subjects: "difference between RAG and fine-tuning", "Compare Rigetti Computing and IBM Quantum", "X vs Y"
   */
  extractComparisonTargets(rawQuery = '') {
    const clean = String(rawQuery || '').replace(/[?!.]+$/g, '').trim();

    const patterns = [
      /(?:explain\s+(?:the\s+)?differences?\s+between|differences?\s+between|compare|distinguish\s+between)\s+(?:a\s+|an\s+|the\s+)?(.+?)\s+(?:and|vs\.?|versus|with)\s+(?:a\s+|an\s+|the\s+)?(.+?)$/i,
      /^(.+?)\s+(?:vs\.?|versus)\s+(.+?)$/i,
    ];

    for (const pat of patterns) {
      const m = clean.match(pat);
      if (m && m[1] && m[2]) {
        const left = m[1].replace(/^(?:both|between)\s+/i, '').trim();
        const right = m[2].replace(/\s+(?:and explain.*|in detail.*)$/i, '').trim();
        if (left.length >= 2 && right.length >= 2 && left.toLowerCase() !== right.toLowerCase()) {
          return [left, right];
        }
      }
    }
    return [];
  }

  /**
   * Heuristic indicator distinguishing company/organization/person entities from general technical concepts
   */
  _looksLikeEntityName(subject = '', fullPrompt = '') {
    const s = String(subject || '').trim();
    const p = String(fullPrompt || '').trim();

    // Explicit company/organization/product markers in subject or question
    if (
      /\b(?:inc\.?|corp\.?|corporation|llc|ltd\.?|limited|company|enterprises?|technologies|labs?|studio|solutions|platform|ibm|nvidia|openai|anthropic|google|microsoft|meta|rigetti|d-wave|ionq)\b/i.test(s) ||
      /\b(?:what does .+ do|company profile|business model|products of|who founded|headquarters|revenue|pricing|competitors?|stock|startup|organization|infrastructure of)\b/i.test(p) ||
      /^who\s+(?:is|was|are|were)\b/i.test(p)
    ) {
      return true;
    }

    // Capitalized proper-noun sequence like "Rigetti Computing" or "IBM Quantum" inside an entity question without "types of / how does / architecture of"
    const hasProperCase = /\b[A-Z][a-z]+(?:\s+[A-Z][A-Za-z0-9]+)+\b/.test(s);
    const hasConceptSignals = /\b(?:types?|kinds?|categories|how\s+does|architectures?|principles?|working|learning|computing|mechanisms?|algorithms?|protocols?)\b/i.test(p);
    if (hasProperCase && !hasConceptSignals) {
      return true;
    }

    return false;
  }

  /**
   * Dynamically infer expected subtopics from question phrasing
   */
  _inferSubtopics(prompt = '', comparisonTargets = [], isEntity = false) {
    const p = prompt.toLowerCase();
    const subtopics = [];

    if (comparisonTargets.length >= 2) {
      subtopics.push(`Core overview of ${comparisonTargets[0]} and ${comparisonTargets[1]}`);
      subtopics.push('Key differences and comparison table');
      subtopics.push('Working principles / technical approach');
      subtopics.push('Practical use cases and trade-offs');
      return subtopics;
    }

    if (isEntity) {
      subtopics.push('Organization overview & mission');
      subtopics.push('Core technology, products & platforms');
      subtopics.push('Key capabilities & positioning');
      subtopics.push('Verified references');
      return subtopics;
    }

    if (/\b(what is|what are|define|explain|overview)\b/i.test(p)) subtopics.push('Clear definition');
    if (/\b(how|work|works|principle|principles|mechanism|architecture)\b/i.test(p) || /what is/i.test(p)) {
      subtopics.push('Core working principles & architecture');
    }
    if (/\b(types?|kinds?|categories|classifications?|models?|variants?|paradigms?|approaches?|architectures?)\b/i.test(p)) {
      subtopics.push('Major types, architectures & classifications (explicitly distinguishing models vs physical/implementation technologies where applicable)');
    }
    if (/\b(applications?|uses?|use cases?|examples?|benefits?|impact)\b/i.test(p) || /\bwhat is .+ and its types\b/i.test(p)) {
      subtopics.push('Real-world applications & examples');
    }
    subtopics.push('Verified supporting sources');
    return subtopics;
  }

  /**
   * Analyze a user prompt and return a structured research execution plan
   */
  async understandQuestion(userPrompt = '', priorContext = null) {
    const raw = String(userPrompt || '').trim();
    const p = raw.toLowerCase();
    const paperLimit = this.extractRequestedPaperLimit(raw);

    // 1. Check strict paper follow-ups first (keeps existing multi-turn citation/paper compatibility)
    if (priorContext?.papers && priorContext.papers.length > 0) {
      if (/\b(which one|most relevant|compare these|best suited)\b/i.test(p) && !/\bfind\s+research\s+papers\b/i.test(p)) {
        return {
          legacyType: 'FOLLOW_UP_COMPARE',
          questionIntent: 'FOLLOW_UP_COMPARE',
          isFollowUp: true,
          mainSubject: priorContext.topic || 'retrieved papers',
          entities: [priorContext.topic || 'retrieved papers'],
          comparisonTargets: [],
          selectedAgents: ['AcademicPaperAgent'],
          appropriateSources: ['academic'],
          requiresExternalResearch: false,
        };
      }
      if (/summarize the (first|second|third|fourth|fifth|\d+(?:st|nd|rd|th)?|last) paper/i.test(p)) {
        const numMatch = p.match(/(first|second|third|fourth|fifth|last|\d+)/i);
        return {
          legacyType: 'FOLLOW_UP_SUMMARIZE',
          indexKey: numMatch ? numMatch[1] : 'first',
          questionIntent: 'FOLLOW_UP_SUMMARIZE',
          isFollowUp: true,
          mainSubject: priorContext.topic || 'retrieved paper',
          entities: [],
          comparisonTargets: [],
          selectedAgents: ['AcademicPaperAgent'],
          appropriateSources: ['academic'],
          requiresExternalResearch: false,
        };
      }
      if (/(?:generate|convert|format|show)\s+(?:the\s+)?(ieee|apa|mla|chicago)?\s*(?:references|citations?)/i.test(p) && !/find|research/i.test(p)) {
        const styleMatch = p.match(/(ieee|apa|mla|chicago)/i);
        return {
          legacyType: 'FOLLOW_UP_CITATIONS',
          citationStyle: styleMatch ? styleMatch[1].toUpperCase() : 'IEEE',
          questionIntent: 'FOLLOW_UP_CITATIONS',
          isFollowUp: true,
          mainSubject: priorContext.topic || 'bibliography',
          entities: [],
          comparisonTargets: [],
          selectedAgents: ['CitationAgent'],
          appropriateSources: ['citations'],
          requiresExternalResearch: false,
        };
      }
    }

    // 2. Fact Verification queries
    if (
      /^\s*(?:verify|fact[- ]?check)\b/i.test(p) ||
      /\b(verify whether|verify if|verify that|verify this|check whether|check if|is it true that|fact[- ]?check|evidence supporting|supporting or contradicting)\b/i.test(p)
    ) {
      const claimSubject = this.extractCleanSubject(raw);
      return {
        legacyType: 'FACT_VERIFICATION',
        questionIntent: 'FACT_VERIFICATION',
        expectedAnswerType: 'verification_verdict',
        mainSubject: claimSubject,
        entities: [claimSubject],
        comparisonTargets: [],
        subtopics: ['Claim decomposition', 'Supporting & contradicting evidence', 'Verification conclusion'],
        requiredDepth: 'rigorous',
        isConceptualQuestion: true,
        isEntityQuestion: false,
        requiresExternalResearch: true,
        appropriateSources: ['wikipedia', 'academic', 'web'],
        selectedAgents: ['WikipediaAgent', 'AcademicPaperAgent', 'WebResearchAgent', 'FactVerificationAgent', 'CitationAgent'],
        isFollowUp: false,
        resolvedQuery: raw,
      };
    }

    // 3. News / Recent Developments discovery
    const hasAcademicWords = /\b(papers?|arxiv|crossref|openalex|literature review|research gap|journal|doi|citations?|references?|ieee|apa|mla|chicago)\b/i.test(p);
    if (
      (/\b(recent|latest|breaking|current|today'?s|this week'?s|new)\s+(?:[a-z0-9-]+\s+){0,3}(?:news|developments?|headlines|updates?|advances|breakthroughs)\b/i.test(p) ||
        /\bnews\s+(?:about|on|regarding|in)\b/i.test(p)) &&
      !hasAcademicWords
    ) {
      const newsSubject = raw
        .replace(/^(?:please\s+)?(?:find|get|show|fetch|summarize|what are)\s+(?:the\s+)?(?:recent|latest|breaking|current)?\s*(?:news|developments?|updates?|advances)?\s*(?:about|on|regarding|in)?\s*/i, '')
        .replace(/[?!.]+$/g, '')
        .replace(/\bnews\b/gi, '')
        .trim() || 'Technology';
      return {
        legacyType: 'NEWS_DISCOVERY',
        questionIntent: 'NEWS_DEVELOPMENTS',
        expectedAnswerType: 'dated_news',
        mainSubject: newsSubject,
        entities: [newsSubject],
        comparisonTargets: [],
        subtopics: ['Dated developments', 'Publisher verification', 'Reporting vs analysis'],
        requiredDepth: 'current',
        isConceptualQuestion: false,
        isEntityQuestion: false,
        requiresExternalResearch: true,
        appropriateSources: ['news', 'web'],
        selectedAgents: ['NewsResearchAgent', 'VerificationAgent'],
        isFollowUp: false,
        resolvedQuery: newsSubject,
      };
    }

    // 4. Academic Paper Discovery / Literature Review / Comprehensive Research
    if (hasAcademicWords) {
      const styleMatch = p.match(/\b(ieee|apa|mla|chicago)\b/i);
      const wantsReport = /\b(report|literature review|gap analysis|compare (?:the )?findings|summarize research)\b/i.test(p);
      const academicSubject = this.extractCleanSubject(raw);

      if (wantsReport || /\b(citation|citations|reference|references|ieee|apa|mla|chicago|bibliography)\b/i.test(p)) {
        return {
          legacyType: 'COMPREHENSIVE_RESEARCH',
          questionIntent: 'ACADEMIC_RESEARCH',
          expectedAnswerType: wantsReport ? 'executive_report' : 'literature_list',
          mainSubject: academicSubject,
          entities: [academicSubject],
          comparisonTargets: [],
          subtopics: ['Scholarly literature discovery', 'Methodology & research gaps', 'Verified formatted citations'],
          citationStyle: styleMatch ? styleMatch[1].toUpperCase() : 'IEEE',
          limit: paperLimit,
          requiredDepth: 'comprehensive',
          isConceptualQuestion: true,
          isEntityQuestion: false,
          requiresExternalResearch: true,
          appropriateSources: ['academic'],
          selectedAgents: wantsReport
            ? ['AcademicPaperAgent', 'CitationAgent', 'ReportGenerationAgent', 'VerificationAgent']
            : ['AcademicPaperAgent', 'CitationAgent', 'VerificationAgent'],
          isFollowUp: false,
          resolvedQuery: academicSubject,
        };
      }

      return {
        legacyType: 'ACADEMIC_PAPERS',
        questionIntent: 'ACADEMIC_RESEARCH',
        expectedAnswerType: 'literature_list',
        mainSubject: academicSubject,
        entities: [academicSubject],
        comparisonTargets: [],
        subtopics: ['Relevant publications', 'Authors, years & abstracts', 'Formatted citations'],
        limit: paperLimit,
        requiredDepth: 'comprehensive',
        isConceptualQuestion: true,
        isEntityQuestion: false,
        requiresExternalResearch: true,
        appropriateSources: ['academic'],
        selectedAgents: ['AcademicPaperAgent', 'CitationAgent', 'VerificationAgent'],
        isFollowUp: false,
        resolvedQuery: academicSubject,
      };
    }

    // 5. Comparisons ("Explain the difference between X and Y", "Compare Rigetti Computing and IBM Quantum")
    const comparisonTargets = this.extractComparisonTargets(raw);
    if (comparisonTargets.length === 2) {
      const isEntityComp = comparisonTargets.some((t) => this._looksLikeEntityName(t, raw));
      const priorAnchor = priorContext?.topic ? String(priorContext.topic) : null;
      const isFollowUpConcept = Boolean(
        priorContext &&
        !isEntityComp &&
        (comparisonTargets.some((t) =>
          (priorContext.answer || '').toLowerCase().includes(t.toLowerCase()) ||
          (priorContext.wikipedia?.rawSummary || '').toLowerCase().includes(t.toLowerCase()) ||
          (priorContext.wikipedia?.relevantExtract || '').toLowerCase().includes(t.toLowerCase()) ||
          (priorContext.topic && p.includes(priorContext.topic.toLowerCase()))
        ) ||
          /\b(quantum|machine learning|database|neural|architecture)\b/i.test(raw) && priorAnchor)
      );

      return {
        legacyType: isFollowUpConcept ? 'FOLLOW_UP_CONCEPT_COMPARISON' : 'GENERAL_RESEARCH',
        questionIntent: isEntityComp ? 'ENTITY_COMPARISON' : 'TECHNICAL_COMPARISON',
        expectedAnswerType: 'comparison_table',
        mainSubject: comparisonTargets.join(' vs '),
        entities: comparisonTargets,
        comparisonTargets,
        subtopics: this._inferSubtopics(raw, comparisonTargets, isEntityComp),
        requiredDepth: 'comparison',
        isConceptualQuestion: !isEntityComp,
        isEntityQuestion: isEntityComp,
        requiresExternalResearch: true,
        appropriateSources: isEntityComp ? ['wikipedia', 'wikidata', 'web'] : ['wikipedia', 'web', 'academic'],
        selectedAgents: ['WikipediaAgent', 'WebResearchAgent', 'VerificationAgent'],
        isFollowUp: isFollowUpConcept,
        parentTopic: isFollowUpConcept ? priorAnchor : null,
        resolvedQuery: comparisonTargets.join(' vs '),
      };
    }

    // 6. Explicit Web Research
    if (/\b(web research|search the web|web search|online sources)\b/i.test(p)) {
      const webSubject = this.extractCleanSubject(raw);
      return {
        legacyType: 'WEB_RESEARCH',
        questionIntent: 'WEB_RESEARCH',
        expectedAnswerType: 'structured_explanation',
        mainSubject: webSubject,
        entities: [webSubject],
        comparisonTargets: [],
        subtopics: this._inferSubtopics(raw, [], this._looksLikeEntityName(webSubject, raw)),
        requiredDepth: 'comprehensive',
        isConceptualQuestion: !this._looksLikeEntityName(webSubject, raw),
        isEntityQuestion: this._looksLikeEntityName(webSubject, raw),
        requiresExternalResearch: true,
        appropriateSources: ['web', 'wikipedia'],
        selectedAgents: ['WebResearchAgent', 'VerificationAgent'],
        isFollowUp: false,
        resolvedQuery: webSubject,
      };
    }

    // 7. General Knowledge / Detailed Conceptual Explanation / Entity Research
    const mainSubject = this.extractCleanSubject(raw);
    const isEntity = this._looksLikeEntityName(mainSubject, raw);
    const isSimple = /\b(simple terms|for beginners|explain like i'm|eli5)\b/i.test(p);

    const looksPurelyEncyclopedic =
      /^(?:what\s+(?:is|are|was|were)|who\s+(?:is|was|are|were)|explain|overview\s+of|define|describe|types?\s+of|kinds?\s+of|categories\s+of|how\s+(?:does|do))\b/i.test(p);

    // Optional fast LLM refinement ONLY when heuristics need clarity on ambiguous multi-clause prompts
    let refinedSubject = mainSubject;
    if (
      refinedSubject.split(/\s+/).length > 5 &&
      !/^report/i.test(p)
    ) {
      try {
        const llmParsed = await llmService.generate({
          systemPrompt: `Extract the exact core subject, question intent, and whether this asks about an organization/company entity vs a general technical concept.
Output compact JSON only:
{
  "mainSubject": "2-5 word core topic or entity",
  "isEntityQuestion": false,
  "subtopics": ["subtopic 1", "subtopic 2"]
}`,
          userPrompt: `Question: "${raw}"`,
          jsonMode: true,
          temperature: 0.0,
        });
        if (llmParsed && !llmParsed.error && typeof llmParsed.mainSubject === 'string' && llmParsed.mainSubject.trim().length >= 2) {
          refinedSubject = llmParsed.mainSubject.trim();
        }
      } catch {
        // Silent deterministic fallback
      }
    }

    const finalIsEntity = isEntity || this._looksLikeEntityName(refinedSubject, raw);
    const questionIntent = finalIsEntity
      ? 'ENTITY_RESEARCH'
      : looksPurelyEncyclopedic
      ? 'KNOWLEDGE_EXPLANATION'
      : 'GENERAL_RESEARCH';

    // Context follow-up check (e.g., short question mentioning a subconcept from the prior answer)
    const isFollowUpTopic = Boolean(
      priorContext?.topic &&
      !finalIsEntity &&
      NON_STOPWORDS(raw).some((w) =>
        (priorContext.topic || '').toLowerCase().includes(w) ||
        (priorContext.answer || '').toLowerCase().includes(w)
      ) &&
      raw.length < 140 &&
      !/^(?:what\s+is\s+(?:[a-z]+\s+){1,3}\??)$/i.test(p)
    );

    return {
      legacyType: looksPurelyEncyclopedic && !finalIsEntity ? 'WIKIPEDIA_KNOWLEDGE' : 'GENERAL_RESEARCH',
      questionIntent,
      expectedAnswerType: 'structured_explanation',
      mainSubject: refinedSubject,
      entities: [refinedSubject],
      comparisonTargets: [],
      subtopics: this._inferSubtopics(raw, [], finalIsEntity),
      simple: isSimple,
      requiredDepth: 'comprehensive',
      isConceptualQuestion: !finalIsEntity,
      isEntityQuestion: finalIsEntity,
      requiresExternalResearch: true,
      appropriateSources: finalIsEntity
        ? ['wikipedia', 'wikidata', 'web']
        : ['wikipedia', 'web', 'academic'],
      selectedAgents: finalIsEntity
        ? ['WikipediaAgent', 'WebResearchAgent', 'VerificationAgent']
        : ['WikipediaAgent', 'WebResearchAgent', 'VerificationAgent'],
      isFollowUp: isFollowUpTopic,
      parentTopic: isFollowUpTopic ? priorContext?.topic : null,
      resolvedQuery: refinedSubject,
      limit: paperLimit,
    };
  }
}

export const researchUnderstandingService = new ResearchUnderstandingService();
export default researchUnderstandingService;
