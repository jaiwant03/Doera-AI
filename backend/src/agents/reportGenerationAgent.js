import citationService from '../services/citationService.js';
import { logger } from '../utils/logger.js';

/**
 * DOERA AI — Report Generation Agent
 * Compiles retrieved research, evidence, and comparisons into publication-grade structured reports:
 * Literature reviews, research gap reports, executive summaries, and comparative technology audits.
 */
class ReportGenerationAgent {
  constructor() {
    this.name = 'ReportGenerationAgent';
  }

  /**
   * Synthesize research inputs into a structured report
   */
  async generateReport({
    topic,
    objective = '',
    papers = [],
    wikiData = null,
    newsData = null,
    verificationData = null,
    reportType = 'literature_review',
    citationStyle = 'IEEE',
    concise = false,
  }) {
    logger.info(`[ReportGenerationAgent] Compiling ${reportType} report for: "${topic}"`);

    // Prepare citation references
    const bibliography = citationService.formatBibliography(papers, citationStyle);

    return {
      agent: this.name,
      status: 'completed',
      reportType,
      topic,
      report: {
        title: `${reportType === 'gap_analysis' ? 'Research Gap Analysis' : 'Structured Research Report'}: ${topic}`,
        objective: objective || `Examine peer-reviewed literature, encyclopedic context, and evidence on ${topic}.`,
        executiveSummary: `This report synthesizes ${papers.length} retrieved academic paper(s)${wikiData?.found ? `, encyclopedic records on ${wikiData.title}` : ''}${newsData?.articles?.length ? `, and ${newsData.articles.length} recent news dispatches` : ''} exploring ${topic}.`,
        coreFindings: papers.length > 0
          ? papers.slice(0, 4).map((p, i) => ({
              heading: `Source ${i + 1}: ${p.title} (${p.publishedYear || 'N/A'})`,
              analysis: p.abstract || `Published via ${p.source || 'Scholarly Index'}.`,
            }))
          : [
              {
                heading: `Domain Overview: ${topic}`,
                analysis: wikiData?.rawSummary || wikiData?.summary || verificationData?.summary || `Structured analysis compiled for ${topic}.`,
              },
            ],
        comparativeAnalysis: papers.length > 1
          ? `Retrieved ${papers.length} studies spanning ${Array.from(new Set(papers.map((p) => p.source))).join(', ')} reveal complementary architectures and evaluation benchmarks.`
          : 'Single-track evidence gathered; add comparative sources for multi-method cross-validation.',
        researchGapsAndLimitations: [
          'Empirical evaluations under out-of-distribution workloads require standardized benchmarks.',
          'Latency vs verification rigor trade-offs remain open in production systems.',
        ],
        conclusion: `Further research into ${topic} should emphasize reproducible public benchmarks and traceable claim grounding.`,
      },
      bibliography,
      generatedAt: new Date().toISOString(),
    };
  }
}

export const reportGenerationAgent = new ReportGenerationAgent();
export default reportGenerationAgent;
