import React, { useState, useEffect, useCallback } from 'react';
import {
  BookOpen,
  FileText,
  Globe,
  Newspaper,
  CheckCircle2,
  Quote,
  Sparkles,
  Send,
  X,
  ExternalLink,
  Copy,
  Check,
  Download,
  Layers,
  RefreshCw,
  Search,
  AlertTriangle,
  History,
  ShieldCheck,
  ChevronRight,
  GitCompare,
  Trash2,
} from 'lucide-react';
import multiAgentResearchService from '../../services/multiAgentResearchService';
import MarkdownRenderer from '../Message/MarkdownRenderer';
import './MultiAgentWorkspace.css';

const TABS = [
  { id: 'workspace', label: 'Workspace', fullTitle: 'Research Workspace', icon: Sparkles },
  { id: 'academic', label: 'Papers', fullTitle: 'Academic Papers', icon: BookOpen },
  { id: 'wikipedia', label: 'Wikipedia', fullTitle: 'Wikipedia Knowledge', icon: Globe },
  { id: 'web', label: 'Web Search', fullTitle: 'Web Research', icon: Search },
  { id: 'news', label: 'News', fullTitle: 'News Discovery', icon: Newspaper },
  { id: 'verify', label: 'Fact Check', fullTitle: 'Fact Verification', icon: CheckCircle2 },
  { id: 'citations', label: 'Citations', fullTitle: 'Citation Manager', icon: Quote },
  { id: 'reports', label: 'Reports', fullTitle: 'Report Generation', icon: FileText },
  { id: 'history', label: 'History', fullTitle: 'Mission History', icon: History },
];

const SUGGESTIONS = [
  'What is quantum computing and its types?',
  'Explain the difference between RAG and fine-tuning',
  'Find five research papers about multi-agent artificial intelligence',
  'Find recent developments in quantum computing',
  'Verify whether large language models can hallucinate factual information',
];

const AGENT_DISPLAY_NAMES = {
  ResearchCoordinator: 'Coordinator',
  AcademicPaperAgent: 'Academic Papers',
  WikipediaAgent: 'Wikipedia Knowledge',
  WebResearchAgent: 'Web Research',
  NewsResearchAgent: 'News Discovery',
  FactVerificationAgent: 'Fact Verification',
  VerificationAgent: 'Relevance & Completeness Check',
  CitationAgent: 'Citation Formatter',
  ReportGenerationAgent: 'Report Synthesizer',
  SecurityGuardrail: 'Security Guardrail',
};

const MISSION_DISPLAY_NAMES = {
  ACADEMIC_PAPERS: 'Academic Literature Discovery',
  COMPREHENSIVE_RESEARCH: 'Full Literature Review & Citations',
  WIKIPEDIA_KNOWLEDGE: 'Encyclopedic Knowledge & Breakdown',
  NEWS_DISCOVERY: 'Recent Developments & News',
  FACT_VERIFICATION: 'Multi-Source Fact Verification',
  WEB_RESEARCH: 'Deep Web Research',
  GENERAL_RESEARCH: 'Multi-Source Research & Analysis',
  FOLLOW_UP_RESEARCH: 'Follow-Up Context Analysis',
  PAPER_SUMMARY: 'Focused Paper Summary',
  CITATION_LIST: 'Bibliography Export',
  GUARDRAIL_REFUSAL: 'Security Policy Guardrail',
};

const unwrapReport = (rawReport) => {
  if (!rawReport) return null;
  if (rawReport.report && typeof rawReport.report === 'object') {
    return {
      ...rawReport.report,
      bibliography: rawReport.bibliography || rawReport.report.bibliography,
      reportType: rawReport.reportType,
    };
  }
  return rawReport;
};

const formatReportToMarkdown = (report) => {
  const r = unwrapReport(report);
  if (!r) return '';
  let md = `# ${r.title || 'Structured Research Report'}\n\n`;
  if (r.objective) md += `**Objective:** ${r.objective}\n\n`;
  if (r.executiveSummary) md += `## Executive Summary\n\n${r.executiveSummary}\n\n`;
  if (Array.isArray(r.coreFindings) && r.coreFindings.length > 0) {
    md += `## Core Findings\n\n`;
    r.coreFindings.forEach((cf) => {
      md += `### ${cf.heading}\n\n${cf.analysis}\n\n`;
    });
  }
  if (r.comparativeAnalysis) md += `## Comparative Analysis\n\n${r.comparativeAnalysis}\n\n`;
  if (Array.isArray(r.researchGapsAndLimitations) && r.researchGapsAndLimitations.length > 0) {
    md += `## Research Gaps & Limitations\n\n`;
    r.researchGapsAndLimitations.forEach((g) => (md += `- ${g}\n`));
    md += '\n';
  }
  if (r.conclusion) md += `## Conclusion\n\n${r.conclusion}\n\n`;
  if (r.bibliography?.bibliographyText) {
    md += `## References (${r.bibliography.style || 'IEEE'})\n\n${r.bibliography.bibliographyText}\n`;
  }
  return md;
};

const cleanPlainText = (raw) => {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
};

const normalizeResearchMarkdown = (rawInput) => {
  if (!rawInput) return '';
  let raw = typeof rawInput === 'string' ? rawInput : JSON.stringify(rawInput, null, 2);
  const trimmed = raw.trim();

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') {
        const unwrapped = unwrapReport(parsed);
        if (unwrapped?.title || unwrapped?.executiveSummary || unwrapped?.coreFindings) {
          raw = formatReportToMarkdown(unwrapped);
        } else if (typeof parsed.answer === 'string') {
          raw = parsed.answer;
        } else if (typeof parsed.findingsReport === 'string') {
          raw = parsed.findingsReport;
        } else if (typeof parsed.summary === 'string') {
          raw = parsed.summary;
        }
      }
    } catch {
      // Keep original text if not valid JSON
    }
  }

  return raw
    .split(/(```[\s\S]*?```)/g)
    .map((segment) => {
      if (segment.startsWith('```')) return segment;
      let text = segment.replace(/\r\n/g, '\n');
      if (!text.includes('\n') && text.includes('\\n')) {
        text = text.replace(/\\n/g, '\n');
      } else {
        text = text.replace(/\\n(?=#|---|- |\* |\d+\.)/g, '\n');
      }
      text = text
        .replace(/([^\n|])\s+---+(?:\s+|$)(?!\|)/g, '$1\n\n---\n\n')
        .replace(/([^\n#])\s+(#{2,4}\s+)/g, '$1\n\n$2')
        .replace(/^(#{1,4}\s+\*\*[^*\n]{2,100}\*\*)(?:[ \t]*[:\-–—]?[ \t]+)([A-Z0-9"'(\[])/gm, '$1\n\n$2')
        .replace(/^(#{1,4})[ \t]+\*\*([^\n*][^*\n]*?)\*\*[ \t]*$/gm, '$1 $2')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      return text;
    })
    .join('\n\n')
    .trim();
};

export const MultiAgentWorkspace = ({ onClose, initialPrompt = '', conversationId }) => {
  const [activeTab, setActiveTab] = useState('workspace');
  const [prompt, setPrompt] = useState(initialPrompt);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  // Per-tab focused inputs (eliminates user confusion across tabs!)
  const [paperQuery, setPaperQuery] = useState('');
  const [wikiQuery, setWikiQuery] = useState('');
  const [webQuery, setWebQuery] = useState('');
  const [newsTopic, setNewsTopic] = useState('');
  const [verifyStatement, setVerifyStatement] = useState('');
  const [reportTopic, setReportTopic] = useState('');

  // Active mission state
  const [missionResult, setMissionResult] = useState(null);
  const [activeAgents, setActiveAgents] = useState([]);

  // Tab-specific datasets
  const [academicPapers, setAcademicPapers] = useState([]);
  const [selectedCompareIds, setSelectedCompareIds] = useState([]);
  const [comparisonResult, setComparisonResult] = useState(null);
  const [isComparing, setIsComparing] = useState(false);

  const [wikiData, setWikiData] = useState(null);
  const [webResearchData, setWebResearchData] = useState(null);
  const [newsData, setNewsData] = useState(null);
  const [verificationResult, setVerificationResult] = useState(null);
  const [citationsData, setCitationsData] = useState(null);
  const [selectedCitationStyle, setSelectedCitationStyle] = useState('IEEE');
  const [reportData, setReportData] = useState(null);
  const [selectedReportType, setSelectedReportType] = useState('literature_review');
  const [historySessions, setHistorySessions] = useState([]);
  const [expandedSessionIdx, setExpandedSessionIdx] = useState(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [isClearingHistory, setIsClearingHistory] = useState(false);
  const [deletingSessionId, setDeletingSessionId] = useState(null);

  const handleDeleteHistorySession = async (sessionId, idx) => {
    if (!sessionId || deletingSessionId) return;
    setDeletingSessionId(sessionId);
    setError(null);
    try {
      await multiAgentResearchService.deleteSession(sessionId);
      setHistorySessions((prev) => prev.filter((s) => (s._id || s.id) !== sessionId));
      if (expandedSessionIdx === idx) setExpandedSessionIdx(null);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to delete research session');
    } finally {
      setDeletingSessionId(null);
    }
  };

  const handleClearAllHistory = async () => {
    if (isClearingHistory) return;
    setIsClearingHistory(true);
    setError(null);
    try {
      await multiAgentResearchService.clearSessions(conversationId);
      setHistorySessions([]);
      setExpandedSessionIdx(null);
      setConfirmClearHistory(false);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to clear research history');
    } finally {
      setIsClearingHistory(false);
    }
  };

  const refreshHistory = useCallback(() => {
    multiAgentResearchService
      .getSessions(conversationId)
      .then((data) => {
        if (data?.sessions) setHistorySessions(data.sessions);
      })
      .catch(() => {});
  }, [conversationId]);

  useEffect(() => {
    refreshHistory();
  }, [refreshHistory]);

  const clearNonFollowUpTabStates = () => {
    setAcademicPapers([]);
    setSelectedCompareIds([]);
    setComparisonResult(null);
    setWikiData(null);
    setWebResearchData(null);
    setNewsData(null);
    setVerificationResult(null);
    setCitationsData(null);
    setReportData(null);
  };

  // Unified multi-agent mission execution (Workspace tab)
  const handleExecuteMission = async (customPrompt) => {
    const queryToRun = (customPrompt || prompt).trim();
    if (!queryToRun || isLoading) return;

    setIsLoading(true);
    setError(null);
    setActiveAgents([
      { name: 'ResearchCoordinator', status: 'running', message: 'Classifying request and dispatching specialized agents' },
    ]);

    try {
      const result = await multiAgentResearchService.coordinateMission({
        userPrompt: queryToRun,
        conversationId,
      });

      const isFollowUpType = ['FOLLOW_UP_RESEARCH', 'PAPER_SUMMARY', 'CITATION_LIST'].includes(result.missionType);
      if (!isFollowUpType) {
        clearNonFollowUpTabStates();
      }

      setMissionResult(result);

      if (Array.isArray(result.agentActivity) && result.agentActivity.length > 0) {
        setActiveAgents(
          result.agentActivity.map((a) => ({
            name: a.agent,
            status: a.status || 'completed',
            message: a.message || '',
          }))
        );
      } else {
        setActiveAgents([{ name: 'ResearchCoordinator', status: 'completed', message: 'Mission completed' }]);
      }

      if (Array.isArray(result.papers) && result.papers.length > 0) {
        setAcademicPapers(result.papers);
        if (result.citations) {
          setCitationsData(result.citations);
          if (result.citations.style) setSelectedCitationStyle(result.citations.style);
        } else {
          // Ensure citations tab is immediately populated whenever papers are loaded
          multiAgentResearchService
            .generateCitations({ papers: result.papers, style: selectedCitationStyle })
            .then((cRes) => setCitationsData(cRes))
            .catch(() => {});
        }
      }
      if (result.wikipedia) setWikiData(result.wikipedia);
      if (result.webResearch) setWebResearchData(result.webResearch);
      if (result.news) setNewsData(result.news);
      if (result.verification) setVerificationResult(result.verification);
      if (result.report) setReportData(unwrapReport(result.report));
      if (result.topic) setReportTopic(result.topic);

      refreshHistory();
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Mission failed');
      setActiveAgents((prev) => prev.map((a) => ({ ...a, status: 'failed' })));
    } finally {
      setIsLoading(false);
    }
  };

  // Dedicated Tab Actions (cleanly isolated per tab)
  const handleSearchAcademicTab = async () => {
    const q = paperQuery.trim();
    if (!q || isLoading) return;
    setIsLoading(true);
    setError(null);
    setSelectedCompareIds([]);
    setComparisonResult(null);
    try {
      const res = await multiAgentResearchService.searchAcademicPapers({ query: q, limit: 6 });
      const papers = res.papers || [];
      setAcademicPapers(papers);
      setReportTopic(q);
      if (papers.length > 0) {
        const citeRes = await multiAgentResearchService.generateCitations({ papers, style: selectedCitationStyle });
        setCitationsData(citeRes);
      }
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Academic paper search failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleLookupWikiTab = async () => {
    const q = wikiQuery.trim();
    if (!q || isLoading) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await multiAgentResearchService.lookupWikipedia({ query: q, simple: false });
      setWikiData(res);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Wikipedia lookup failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRunWebSearchTab = async () => {
    const q = webQuery.trim();
    if (!q || isLoading) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await multiAgentResearchService.executeWebResearch({ query: q, mode: 'detailed', conversationId });
      const session = res.session || res;
      setWebResearchData(session);
      refreshHistory();
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Web research failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleDiscoverNewsTab = async () => {
    const q = newsTopic.trim();
    if (isLoading) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await multiAgentResearchService.discoverNews({ topic: q || 'Technology', limit: 8 });
      setNewsData(res);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'News discovery failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyClaimTab = async () => {
    const s = verifyStatement.trim();
    if (!s || isLoading) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await multiAgentResearchService.verifyClaim(s);
      setVerificationResult(res);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Fact verification failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCompareSelectedPapers = async () => {
    if (selectedCompareIds.length !== 2 || isComparing) return;
    const pA = academicPapers[selectedCompareIds[0]];
    const pB = academicPapers[selectedCompareIds[1]];
    if (!pA || !pB) return;

    setIsComparing(true);
    setError(null);
    try {
      const res = await multiAgentResearchService.compareAcademicPapers(pA, pB);
      setComparisonResult(res);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Paper comparison failed');
    } finally {
      setIsComparing(false);
    }
  };

  const togglePaperCompare = (idx) => {
    setComparisonResult(null);
    setSelectedCompareIds((prev) => {
      if (prev.includes(idx)) return prev.filter((id) => id !== idx);
      if (prev.length >= 2) return [prev[1], idx];
      return [...prev, idx];
    });
  };

  const handleCopyText = useCallback(async (text, id) => {
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch (e) {
      console.warn('Copy failed:', e);
    }
  }, []);

  const handleDownloadText = (content, filename, mime = 'text/plain') => {
    const element = document.createElement('a');
    const file = new Blob([content], { type: mime });
    const url = URL.createObjectURL(file);
    element.href = url;
    element.download = filename;
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
    URL.revokeObjectURL(url);
  };

  const handleStyleChange = async (style) => {
    setSelectedCitationStyle(style);
    const papersToCite = academicPapers.length > 0 ? academicPapers : missionResult?.papers || [];
    if (papersToCite.length > 0) {
      try {
        const res = await multiAgentResearchService.generateCitations({
          papers: papersToCite,
          style,
        });
        setCitationsData(res);
      } catch (err) {
        setError(err.response?.data?.error || 'Failed to update citation format');
      }
    }
  };

  const handleGenerateReportTab = async () => {
    const cleanTopic = reportTopic.trim() || missionResult?.topic || wikiData?.title || academicPapers[0]?.title;
    if (!cleanTopic || isLoading) return;

    setIsLoading(true);
    setError(null);
    try {
      const res = await multiAgentResearchService.generateReport({
        topic: cleanTopic,
        papers: academicPapers,
        wikiData: wikiData?.found !== false ? wikiData : null,
        newsData,
        verificationData: verificationResult,
        reportType: selectedReportType,
        citationStyle: selectedCitationStyle,
      });
      setReportData(unwrapReport(res));
      if (Array.isArray(res.papers) && res.papers.length > 0 && academicPapers.length === 0) {
        setAcademicPapers(res.papers);
        multiAgentResearchService
          .generateCitations({ papers: res.papers, style: selectedCitationStyle })
          .then((cRes) => setCitationsData(cRes))
          .catch(() => {});
      }
      if (res.wikipedia && !wikiData) setWikiData(res.wikipedia);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Report generation failed');
    } finally {
      setIsLoading(false);
    }
  };

  const getTabBadgeCount = (tabId) => {
    switch (tabId) {
      case 'academic': return academicPapers.length > 0 ? academicPapers.length : null;
      case 'wikipedia': return wikiData?.title ? '1' : null;
      case 'web': return webResearchData?.sources?.length > 0 ? webResearchData.sources.length : null;
      case 'news': return newsData?.articles?.length > 0 ? newsData.articles.length : null;
      case 'verify': return verificationResult ? '✓' : null;
      case 'citations': return citationsData?.count > 0 ? citationsData.count : null;
      case 'reports': return reportData ? '✓' : null;
      case 'history': return historySessions.length > 0 ? historySessions.length : null;
      default: return null;
    }
  };

  const newsArticles = newsData?.articles || [];

  const renderPaperCards = (papers, allowCompare = false) => (
    <div className="doera-research-grid">
      {papers.map((paper, idx) => {
        const isSelected = selectedCompareIds.includes(idx);
        return (
          <div
            key={paper.id || idx}
            className="doera-paper-card"
            style={isSelected ? { borderColor: '#FF55BD', boxShadow: '0 0 18px rgba(255, 85, 189, 0.2)' } : undefined}
          >
            <div>
              <div className="doera-card-meta">
                <span className={`doera-source-badge ${paper.source?.toLowerCase()}`}>
                  {paper.source || 'Scholarly'}
                </span>
                <span>{paper.publishedYear || paper.publishedDate || 'N/A'}</span>
              </div>
              <h4 className="doera-card-title">{paper.title}</h4>
              <p className="doera-card-authors">
                {Array.isArray(paper.authors) ? paper.authors.slice(0, 4).join(', ') : paper.authors}
              </p>
              <p className="doera-card-abstract">{cleanPlainText(paper.abstract)}</p>
            </div>

            <div className="doera-card-footer">
              <div className="doera-card-links">
                {paper.url && (
                  <a href={paper.url} target="_blank" rel="noopener noreferrer" className="doera-link-pill">
                    <ExternalLink size={13} />
                    <span>Article</span>
                  </a>
                )}
                {paper.pdfUrl && (
                  <a href={paper.pdfUrl} target="_blank" rel="noopener noreferrer" className="doera-link-pill">
                    <FileText size={13} />
                    <span>PDF</span>
                  </a>
                )}
                {allowCompare && papers.length >= 2 && (
                  <button
                    type="button"
                    onClick={() => togglePaperCompare(idx)}
                    className="doera-link-pill"
                    style={{
                      borderColor: isSelected ? '#FF55BD' : undefined,
                      background: isSelected ? 'rgba(255,85,189,0.22)' : undefined,
                    }}
                  >
                    <GitCompare size={13} />
                    <span>{isSelected ? 'Selected' : 'Compare'}</span>
                  </button>
                )}
              </div>
              {paper.doi && (
                <span style={{ fontSize: '0.72rem', color: '#8E8A99' }}>DOI: {paper.doi}</span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderWikiBlock = (wiki) => {
    if (!wiki) return null;
    if (wiki.status === 'not_found') {
      return (
        <div className="doera-wiki-card">
          <h3 style={{ margin: 0, color: '#FFF', fontSize: '1.05rem' }}>No Exact Wikipedia Article Found</h3>
          <p style={{ margin: '0.5rem 0 0', color: '#C5BFD2', fontSize: '0.9rem' }}>
            {wiki.message || `Could not locate a Wikipedia page matching "${wiki.topic}".`}
          </p>
        </div>
      );
    }

    const exp = wiki.explanation && !wiki.explanation.error ? wiki.explanation : null;
    const bullets = Array.isArray(exp?.bulletPoints) ? exp.bulletPoints : [];

    return (
      <div className="doera-wiki-card">
        <div className="doera-wiki-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span className="doera-source-badge" style={{ display: 'inline-block' }}>
                Wikipedia Encyclopedia
              </span>
              {wiki.question && wiki.question.toLowerCase() !== String(wiki.title || '').toLowerCase() && (
                <span style={{ fontSize: '0.74rem', color: '#A39DB0' }}>
                  Query: "{wiki.question}"
                </span>
              )}
            </div>
            <h3>{wiki.title}</h3>
          </div>
          {wiki.url && (
            <a href={wiki.url} target="_blank" rel="noopener noreferrer" className="doera-link-pill">
              <ExternalLink size={13} />
              <span>Wikipedia Article</span>
            </a>
          )}
        </div>

        <div className="doera-wiki-hero">
          <div className="doera-wiki-hero-text">
            <div className="doera-report-inline-md" style={{ fontSize: '0.94rem', color: '#E2D9F3' }}>
              <MarkdownRenderer content={normalizeResearchMarkdown(exp?.overview || wiki.rawSummary || wiki.summary)} />
            </div>

            {exp?.overview && wiki.rawSummary && exp.overview !== wiki.rawSummary && (
              <p className="doera-wiki-extract">
                <strong style={{ color: '#FFF' }}>Encyclopedic Extract:</strong> {cleanPlainText(wiki.rawSummary)}
              </p>
            )}
          </div>

          {wiki.thumbnail && (
            <div className="doera-wiki-thumb-wrap">
              <img src={wiki.thumbnail} alt={wiki.title} className="doera-wiki-thumb" />
            </div>
          )}
        </div>

        {(bullets.length > 0 || exp?.directAnswerMarkdown) && (
          <div className="doera-wiki-breakdown">
            <h4 className="doera-wiki-subheading" style={{ color: '#FF55BD', fontSize: '0.96rem' }}>
              {exp.answerHeading || 'Detailed Breakdown'}
            </h4>
            {bullets.length > 0 ? (
              <ul className="doera-wiki-bullets">
                {bullets.map((bp, i) => (
                  <li key={i}>
                    <strong style={{ color: '#FFF' }}>{bp.title || bp.heading}:</strong>{' '}
                    <span>{bp.detail || bp.explanation || bp.description}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="doera-report-inline-md">
                <MarkdownRenderer content={normalizeResearchMarkdown(exp.directAnswerMarkdown)} />
              </div>
            )}
          </div>
        )}

        {Array.isArray(exp?.keyConcepts) && exp.keyConcepts.length > 0 && (
          <div>
            <h4 className="doera-wiki-subheading">Key Concepts</h4>
            <div className="doera-wiki-concepts-grid">
              {exp.keyConcepts.map((kc, i) => (
                <div key={i} className="doera-web-source-item">
                  <strong style={{ color: '#FF55BD', fontSize: '0.84rem' }}>{kc.term}</strong>
                  <span style={{ color: '#D6D0E0', fontSize: '0.82rem', lineHeight: 1.48 }}>{kc.explanation}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {Array.isArray(exp?.realWorldApplications) && exp.realWorldApplications.length > 0 && (
          <div>
            <h4 className="doera-wiki-subheading">Real-World Applications</h4>
            <ul style={{ paddingLeft: '1.25rem', margin: 0, color: '#D6D0E0', fontSize: '0.86rem', lineHeight: 1.55 }}>
              {exp.realWorldApplications.map((app, i) => (
                <li key={i} style={{ marginBottom: '0.28rem' }}>{app}</li>
              ))}
            </ul>
          </div>
        )}

        {Array.isArray(wiki.sections) && wiki.sections.length > 0 && (
          <div style={{ paddingTop: '0.85rem', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
            <h4 className="doera-wiki-subheading">Article Sections</h4>
            <div className="doera-wiki-sections-list">
              {wiki.sections.map((sec, i) => {
                const secLabel = String(sec.title || '').replace(/<[^>]+>/g, '');
                return wiki.url && sec.anchor ? (
                  <a
                    key={i}
                    href={`${wiki.url}#${encodeURIComponent(sec.anchor)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="doera-wiki-section-tag"
                  >
                    {secLabel}
                  </a>
                ) : (
                  <span key={i} className="doera-wiki-section-tag">
                    {secLabel}
                  </span>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderVerificationBlock = (vResult) => {
    if (!vResult) return null;
    const verdictClass =
      vResult.overallVerdict === 'Supported by sources'
        ? 'supported'
        : vResult.overallVerdict === 'Partially supported'
        ? 'partially'
        : vResult.overallVerdict === 'Contradicted by sources'
        ? 'contradicted'
        : 'insufficient';

    return (
      <div className="doera-verify-card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
          <h4 style={{ margin: 0, color: '#FFF' }}>Claim: "{vResult.statement}"</h4>
          <span className={`doera-verdict-pill ${verdictClass}`}>{vResult.overallVerdict}</span>
        </div>

        <div className="doera-report-inline-md" style={{ margin: '0.45rem 0', fontSize: '0.9rem' }}>
          <MarkdownRenderer content={normalizeResearchMarkdown(vResult.summary)} />
        </div>

        {Array.isArray(vResult.claims) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem', marginTop: '0.65rem' }}>
            {vResult.claims.map((c, i) => (
              <div
                key={i}
                style={{ padding: '0.85rem', background: 'rgba(255,255,255,0.02)', borderLeft: '3px solid #FF55BD', borderRadius: '0 8px 8px 0' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.3rem', gap: '0.5rem' }}>
                  <strong style={{ color: '#FFF', fontSize: '0.88rem' }}>Claim #{i + 1}: {c.claim}</strong>
                  <span style={{ fontSize: '0.74rem', fontWeight: 600, color: '#C084FC', whiteSpace: 'nowrap' }}>{c.status}</span>
                </div>
                <p style={{ margin: '0 0 0.35rem', fontSize: '0.82rem', color: '#A39DB0', fontStyle: 'italic' }}>
                  "{c.evidenceQuote}"
                </p>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem', color: '#8E8A99', flexWrap: 'wrap', gap: '0.4rem' }}>
                  <span>Rationale: {c.explanation}</span>
                  {c.sourceUrl && (
                    <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer" className="doera-link-pill">
                      <ExternalLink size={12} />
                      <span>{c.sourceTitle || 'Source'}</span>
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderNewsBlock = (nData) => {
    const articles = nData?.articles || [];
    const syn = nData?.synthesis && !nData.synthesis.error ? nData.synthesis : null;
    if (articles.length === 0 && !syn) return null;

    return (
      <div>
        {syn && (
          <div className="doera-report-card" style={{ marginBottom: '1.15rem' }}>
            <div className="doera-section-header">
              <h3>{syn.executiveHeadline || 'News Synthesis'}</h3>
              <span style={{ fontSize: '0.78rem', color: '#A39DB0' }}>RSS Intelligence</span>
            </div>
            <div className="doera-report-inline-md" style={{ margin: '0 0 0.6rem', color: '#E2D9F3' }}>
              <MarkdownRenderer content={normalizeResearchMarkdown(syn.summary)} />
            </div>
            {syn.opinionVsReporting && (
              <p style={{ margin: 0, fontSize: '0.81rem', color: '#C084FC' }}>
                <strong>Reporting vs Opinion:</strong> {syn.opinionVsReporting}
              </p>
            )}
          </div>
        )}
        <div className="doera-research-grid">
          {articles.map((art, idx) => (
            <div key={idx} className="doera-news-card">
              <div>
                <div className="doera-card-meta">
                  <span className="doera-source-badge">{art.source}</span>
                  <span>{art.publishedDate}</span>
                </div>
                <h4 className="doera-card-title">{art.title}</h4>
                <p style={{ fontSize: '0.83rem', color: '#C5BFD2', margin: '0.45rem 0 0', lineHeight: '1.45' }}>
                  {cleanPlainText(art.description)}
                </p>
              </div>
              <div className="doera-card-footer">
                <span style={{ fontSize: '0.74rem', color: '#A39DB0' }}>{art.type}</span>
                <a href={art.link} target="_blank" rel="noopener noreferrer" className="doera-link-pill">
                  <ExternalLink size={13} />
                  <span>Read Story</span>
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderWebResearchBlock = (web) => {
    if (!web) return null;
    return (
      <div className="doera-report-card">
        <div className="doera-section-header">
          <h3>Web Research Synthesis: {web.query}</h3>
          <span style={{ fontSize: '0.78rem', color: '#A39DB0' }}>
            {web.sources?.length || 0} Web References
          </span>
        </div>

        {web.findingsReport && (
          <div style={{ marginBottom: '1.15rem' }}>
            <MarkdownRenderer content={normalizeResearchMarkdown(web.findingsReport)} />
          </div>
        )}

        {Array.isArray(web.sources) && web.sources.length > 0 && (
          <div>
            <h4 style={{ color: '#FFF', fontSize: '0.9rem', margin: '0 0 0.6rem' }}>Verified Source Links</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
              {web.sources.map((src, idx) => (
                <div key={idx} className="doera-web-source-item">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                    <strong style={{ color: '#FFF', fontSize: '0.87rem' }}>{src.title}</strong>
                    <a href={src.url} target="_blank" rel="noopener noreferrer" className="doera-link-pill">
                      <ExternalLink size={12} />
                      <span>Open</span>
                    </a>
                  </div>
                  {src.snippet && (
                    <span style={{ color: '#A39DB0', fontSize: '0.81rem', lineHeight: 1.45 }}>{src.snippet}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderReportBlock = (rawRep) => {
    const r = unwrapReport(rawRep);
    if (!r) return null;
    return (
      <div className="doera-report-card">
        <div className="doera-section-header">
          <h3>{r.title || 'Structured Literature Review'}</h3>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="doera-link-pill"
              onClick={() => handleDownloadText(formatReportToMarkdown(r), 'doera-research-report.md', 'text/markdown')}
            >
              <Download size={13} />
              <span>Export Markdown</span>
            </button>
            <button
              type="button"
              className="doera-link-pill"
              onClick={() => handleDownloadText(JSON.stringify(r, null, 2), 'doera-research-report.json', 'application/json')}
            >
              <Download size={13} />
              <span>Export JSON</span>
            </button>
          </div>
        </div>
        <div className="doera-report-body">
          {r.objective && (
            <div className="doera-report-inline-md">
              <MarkdownRenderer content={`**Objective:** ${normalizeResearchMarkdown(r.objective)}`} />
            </div>
          )}
          {r.executiveSummary && (
            <div className="doera-report-inline-md">
              <MarkdownRenderer content={`### Executive Summary\n\n${normalizeResearchMarkdown(r.executiveSummary)}`} />
            </div>
          )}
          {Array.isArray(r.coreFindings) && r.coreFindings.map((cf, i) => (
            <div key={i} className="doera-report-core-finding doera-report-inline-md">
              <h4>{cf.heading}</h4>
              <MarkdownRenderer content={normalizeResearchMarkdown(cf.analysis)} />
            </div>
          ))}
          {r.comparativeAnalysis && (
            <div className="doera-report-inline-md">
              <MarkdownRenderer content={`### Comparative Analysis\n\n${normalizeResearchMarkdown(r.comparativeAnalysis)}`} />
            </div>
          )}
          {Array.isArray(r.researchGapsAndLimitations) && (
            <div>
              <strong>Identified Gaps & Limitations:</strong>
              <ul style={{ paddingLeft: '1.25rem', margin: '0.45rem 0' }}>
                {r.researchGapsAndLimitations.map((g, i) => <li key={i}>{cleanPlainText(g)}</li>)}
              </ul>
            </div>
          )}
          {r.conclusion && (
            <div className="doera-report-inline-md">
              <MarkdownRenderer content={`### Conclusion\n\n${normalizeResearchMarkdown(r.conclusion)}`} />
            </div>
          )}
          {Array.isArray(r.bibliography?.citations) && r.bibliography.citations.length > 0 && (
            <div style={{ marginTop: '0.5rem', paddingTop: '0.85rem', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
              <strong style={{ display: 'block', marginBottom: '0.55rem', color: '#FFF' }}>
                References ({r.bibliography.style || 'IEEE'})
              </strong>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', fontSize: '0.83rem', color: '#C5BFD2' }}>
                {r.bibliography.citations.map((c, idx) => (
                  <div key={idx}>{c.citationText}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="doera-research-workspace">
      {/* 1. Header Bar */}
      <header className="doera-research-header">
        <div className="doera-research-title-group">
          <div className="doera-research-icon-badge">
            <Sparkles size={20} />
          </div>
          <div className="doera-research-title-text">
            <h2>Multi-Agent Research & Knowledge Intelligence</h2>
            <p>Autonomous research across arXiv, Crossref, OpenAlex, Wikipedia, RSS News, and public sources</p>
          </div>
        </div>

        <div className="doera-research-controls">
          <div className="doera-research-status-pill">
            <span className="doera-research-pulse" />
            {isLoading ? 'Executing' : 'Swarm Ready'}
          </div>
          {onClose && (
            <button onClick={onClose} className="doera-research-close-btn" title="Return to Chat">
              <X size={15} />
              <span>Back to Chat</span>
            </button>
          )}
        </div>
      </header>

      {/* 2. Unified Segmented Navigation Strip (All 9 tabs symmetrically aligned) */}
      <div className="doera-research-tabs-wrapper">
        <div className="doera-research-tabs">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            const badge = getTabBadgeCount(tab.id);
            return (
              <button
                key={tab.id}
                type="button"
                title={tab.fullTitle}
                onClick={() => setActiveTab(tab.id)}
                className={`doera-research-tab ${isActive ? 'active' : ''}`}
              >
                <Icon size={14} style={{ flexShrink: 0 }} />
                <span className="doera-tab-label">{tab.label}</span>
                {badge && <span className="doera-tab-count">{badge}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div style={{ padding: '0.9rem 1rem', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.5)', borderRadius: '10px', color: '#F87171', marginBottom: '1.25rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.86rem' }}>
            <AlertTriangle size={17} />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} className="doera-copy-icon-btn" title="Dismiss">
            <X size={15} />
          </button>
        </div>
      )}

      {/* TAB 1: UNIFIED RESEARCH WORKSPACE */}
      {activeTab === 'workspace' && (
        <div className="doera-workspace-home">
          <div className={`doera-research-input-card ${!missionResult ? 'is-expanded' : ''}`}>
            <form
              className="doera-research-input-form"
              onSubmit={(e) => {
                e.preventDefault();
                handleExecuteMission();
              }}
            >
              <textarea
                className="doera-research-textarea"
                placeholder="Ask any research question, search academic papers, verify a claim, explain a Wikipedia topic, or check recent news..."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    handleExecuteMission();
                  }
                }}
                disabled={isLoading}
              />

              <div className="doera-research-suggestions-row">
                <span className="doera-suggestions-label">Try a research prompt</span>
                <div className="doera-suggestions-list">
                  {SUGGESTIONS.map((s, idx) => (
                    <button
                      type="button"
                      key={idx}
                      className="doera-research-suggestion-pill"
                      onClick={() => {
                        setPrompt(s);
                        handleExecuteMission(s);
                      }}
                    >
                      <ChevronRight size={14} className="doera-suggestion-arrow" />
                      <span>{s}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="doera-research-submit-bar">
                <span className="doera-submit-hint">
                  Automatically selects Academic, Wikipedia, News, Verification, Citation &amp; Report agents • Ctrl+Enter to run
                </span>
                <div className="doera-submit-actions">
                  {prompt.trim() && !isLoading && (
                    <button
                      type="button"
                      className="doera-clear-btn"
                      onClick={() => setPrompt('')}
                      title="Clear prompt"
                    >
                      <X size={14} />
                      <span>Clear</span>
                    </button>
                  )}
                  <button
                    type="submit"
                    className="doera-research-submit-btn"
                    disabled={isLoading || !prompt.trim()}
                  >
                    {isLoading ? (
                      <>
                        <RefreshCw size={15} className="animate-spin" />
                        <span>Orchestrating...</span>
                      </>
                    ) : (
                      <>
                        <Send size={15} />
                        <span>Execute Mission</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </div>

          {activeAgents.length > 0 && (
            <div className="doera-agent-activity-bar">
              <div className="doera-agent-activity-header">
                <span>Participating Agents</span>
                <span>
                  {isLoading
                    ? 'Running In Parallel...'
                    : MISSION_DISPLAY_NAMES[missionResult?.missionType] || 'Completed'}
                </span>
              </div>
              <div className="doera-agent-chips">
                {activeAgents.map((ag, i) => (
                  <div key={i} className={`doera-agent-chip ${ag.status}`} title={ag.message || ''}>
                    {ag.status === 'running' ? (
                      <RefreshCw size={12} className="animate-spin" />
                    ) : (
                      <CheckCircle2 size={12} />
                    )}
                    <span>
                      {AGENT_DISPLAY_NAMES[ag.name] || ag.name}
                      {ag.status === 'no_results' ? ' (0 found)' : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {missionResult ? (
            <div>
              {missionResult.answer && (
                <div className="doera-report-card">
                  <div className="doera-section-header">
                    <div>
                      <h3>
                        {missionResult.missionType === 'GUARDRAIL_REFUSAL'
                          ? 'Security Policy Notice'
                          : missionResult.missionType === 'PAPER_SUMMARY'
                          ? 'Paper Summary'
                          : missionResult.understanding?.comparisonTargets?.length === 2
                          ? `Comparative Analysis: ${missionResult.understanding.comparisonTargets.join(' vs ')}`
                          : 'Synthesized Research Answer'}
                      </h3>
                      {Array.isArray(missionResult.rejectedSources) && missionResult.rejectedSources.length > 0 && (
                        <span style={{ fontSize: '0.74rem', color: '#9E9AA7' }}>
                          Filtered out {missionResult.rejectedSources.length} off-topic candidate(s) via question-relevance validation
                        </span>
                      )}
                    </div>
                    {missionResult.completenessAudit && (
                      <span className={`doera-audit-pill ${missionResult.completenessAudit.passed ? '' : 'partial'}`}>
                        <CheckCircle2 size={13} />
                        <span>
                          {missionResult.completenessAudit.passed
                            ? `Verified (${Math.round((missionResult.completenessAudit.completenessScore || 1) * 100)}%)`
                            : `Partial Coverage (${Math.round((missionResult.completenessAudit.completenessScore || 0.7) * 100)}%)`}
                        </span>
                      </span>
                    )}
                  </div>
                  <MarkdownRenderer content={normalizeResearchMarkdown(missionResult.answer)} />
                  {Array.isArray(missionResult.completenessAudit?.missingAspects) &&
                    missionResult.completenessAudit.missingAspects.length > 0 && (
                      <div style={{ marginTop: '0.85rem', padding: '0.6rem 0.85rem', background: 'rgba(245, 158, 11, 0.08)', borderLeft: '3px solid #FBBF24', borderRadius: '0 8px 8px 0', fontSize: '0.8rem', color: '#FDE68A' }}>
                        <strong>Source Disclosure:</strong> Limited live external coverage for: {missionResult.completenessAudit.missingAspects.join('; ')}. Model reasoning has been separated from verified source claims.
                      </div>
                    )}
                </div>
              )}

              {Array.isArray(missionResult.verifiedSources) && missionResult.verifiedSources.length > 0 && (
                <div className="doera-report-card">
                  <div className="doera-section-header">
                    <h3>Attributed Verified Sources ({missionResult.verifiedSources.length})</h3>
                    <span style={{ fontSize: '0.75rem', color: '#8E8A99' }}>
                      Relevance-checked public references supporting this response
                    </span>
                  </div>
                  <div className="doera-verified-sources-list">
                    {missionResult.verifiedSources.map((src, idx) => (
                      <div key={idx} className="doera-source-attrib-card">
                        <div className="doera-source-attrib-top">
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="doera-source-attrib-title"
                          >
                            [{src.id || idx + 1}] {src.title}
                          </a>
                          <a href={src.url} target="_blank" rel="noopener noreferrer" className="doera-link-pill" style={{ flexShrink: 0 }}>
                            <ExternalLink size={11} />
                            <span>Source</span>
                          </a>
                        </div>
                        <div className="doera-source-attrib-meta">
                          <span>{src.publisher || 'Public Reference'}</span>
                          {src.authors && <span>• {src.authors}</span>}
                          {src.publishedDate && <span>• {src.publishedDate}</span>}
                          {src.relevanceScore && <span>• {Math.round(src.relevanceScore * 100)}% relevance</span>}
                        </div>
                        {src.supportsPart && (
                          <div>
                            <span className="doera-source-supports-badge">Supports: {src.supportsPart}</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {Array.isArray(missionResult.comparisonEntities) && missionResult.comparisonEntities.length > 1 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem', marginBottom: '1.25rem' }}>
                  {missionResult.comparisonEntities.map((entityWiki, idx) => (
                    <div key={idx}>{renderWikiBlock(entityWiki)}</div>
                  ))}
                </div>
              ) : (
                wikiData && wikiData.status === 'completed' && (
                  <div style={{ marginBottom: '1.25rem' }}>{renderWikiBlock(wikiData)}</div>
                )
              )}
              {verificationResult && <div style={{ marginBottom: '1.25rem' }}>{renderVerificationBlock(verificationResult)}</div>}
              {newsData && <div style={{ marginBottom: '1.25rem' }}>{renderNewsBlock(newsData)}</div>}
              {webResearchData && missionResult.missionType === 'WEB_RESEARCH' && (
                <div style={{ marginBottom: '1.25rem' }}>{renderWebResearchBlock(webResearchData)}</div>
              )}

              {academicPapers.length > 0 && (
                <div>
                  <div className="doera-section-header">
                    <h3>Retrieved Scholarly Publications ({academicPapers.length})</h3>
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="doera-link-pill"
                        onClick={() => {
                          setPrompt('Which one is the most relevant?');
                          handleExecuteMission('Which one is the most relevant?');
                        }}
                      >
                        Compare Relevance
                      </button>
                      <button
                        type="button"
                        className="doera-link-pill"
                        onClick={() => setActiveTab('citations')}
                      >
                        Citations ({selectedCitationStyle})
                      </button>
                      <button
                        type="button"
                        className="doera-link-pill"
                        onClick={() => setActiveTab('reports')}
                      >
                        Open Report Tab
                      </button>
                    </div>
                  </div>
                  {renderPaperCards(academicPapers, true)}
                </div>
              )}

              {reportData && renderReportBlock(reportData)}
            </div>
          ) : null}
        </div>
      )}

      {/* TAB 2: ACADEMIC PAPERS */}
      {activeTab === 'academic' && (
        <div>
          <form
            className="doera-tab-toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              handleSearchAcademicTab();
            }}
          >
            <input
              type="text"
              className="doera-tab-input"
              placeholder="Search academic papers across arXiv, Crossref & OpenAlex (e.g. agentic AI)..."
              value={paperQuery}
              onChange={(e) => setPaperQuery(e.target.value)}
            />
            {selectedCompareIds.length === 2 && (
              <button
                type="button"
                onClick={handleCompareSelectedPapers}
                disabled={isComparing}
                className="doera-link-pill"
                style={{ borderColor: '#FF55BD', background: 'rgba(255,85,189,0.2)' }}
              >
                <GitCompare size={14} />
                <span>{isComparing ? 'Comparing...' : 'Compare 2 Selected'}</span>
              </button>
            )}
            <button type="submit" className="doera-research-submit-btn" disabled={isLoading || !paperQuery.trim()}>
              {isLoading ? <RefreshCw size={14} className="animate-spin" /> : <BookOpen size={14} />}
              <span>Search Papers</span>
            </button>
          </form>

          {comparisonResult?.comparison && (
            <div className="doera-report-card" style={{ borderColor: 'rgba(255,85,189,0.4)' }}>
              <div className="doera-section-header">
                <h3>Comparative Literature Analysis</h3>
                <button type="button" className="doera-link-pill" onClick={() => setComparisonResult(null)}>
                  Dismiss
                </button>
              </div>
              <div className="doera-report-inline-md" style={{ color: '#E2D9F3', marginBottom: '0.65rem' }}>
                <MarkdownRenderer content={normalizeResearchMarkdown(comparisonResult.comparison.comparisonOverview)} />
              </div>
              {comparisonResult.comparison.methodologyComparison && (
                <div className="doera-report-inline-md" style={{ color: '#C5BFD2' }}>
                  <MarkdownRenderer content={`**Methodology Comparison:** ${normalizeResearchMarkdown(comparisonResult.comparison.methodologyComparison)}`} />
                </div>
              )}
              <div className="doera-compare-grid">
                <div className="doera-web-source-item">
                  <strong style={{ color: '#FF55BD' }}>Paper A: {comparisonResult.paperA?.title}</strong>
                  <ul style={{ paddingLeft: '1.1rem', margin: '0.4rem 0', fontSize: '0.82rem', color: '#D6D0E0' }}>
                    {(comparisonResult.comparison.keyStrengthsA || []).map((s, i) => <li key={i}>{s}</li>)}
                  </ul>
                </div>
                <div className="doera-web-source-item">
                  <strong style={{ color: '#C084FC' }}>Paper B: {comparisonResult.paperB?.title}</strong>
                  <ul style={{ paddingLeft: '1.1rem', margin: '0.4rem 0', fontSize: '0.82rem', color: '#D6D0E0' }}>
                    {(comparisonResult.comparison.keyStrengthsB || []).map((s, i) => <li key={i}>{s}</li>)}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {academicPapers.length === 0 ? (
            <div className="doera-empty-state">
              <BookOpen size={34} style={{ margin: '0 auto 0.75rem', opacity: 0.45, color: '#C084FC' }} />
              <h3>No Academic Papers Loaded Yet</h3>
              <p>Enter a topic above to search arXiv, Crossref, and OpenAlex, then select any two cards to compare them side by side.</p>
            </div>
          ) : (
            renderPaperCards(academicPapers, true)
          )}
        </div>
      )}

      {/* TAB 3: WIKIPEDIA KNOWLEDGE */}
      {activeTab === 'wikipedia' && (
        <div>
          <form
            className="doera-tab-toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              handleLookupWikiTab();
            }}
          >
            <input
              type="text"
              className="doera-tab-input"
              placeholder="Ask any topic or question (e.g. Quantum computing, Types of quantum computing, Transformer model)..."
              value={wikiQuery}
              onChange={(e) => setWikiQuery(e.target.value)}
            />
            <button type="submit" className="doera-research-submit-btn" disabled={isLoading || !wikiQuery.trim()}>
              {isLoading ? <RefreshCw size={14} className="animate-spin" /> : <Globe size={14} />}
              <span>Lookup Wikipedia</span>
            </button>
          </form>

          {wikiData ? (
            renderWikiBlock(wikiData)
          ) : (
            <div className="doera-empty-state">
              <Globe size={34} style={{ margin: '0 auto 0.75rem', opacity: 0.45, color: '#C084FC' }} />
              <h3>Wikipedia Knowledge Explorer</h3>
              <p>Type any scientific, technical, or historical topic above to load structured encyclopedic explanations and sections.</p>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: WEB RESEARCH */}
      {activeTab === 'web' && (
        <div>
          <form
            className="doera-tab-toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              handleRunWebSearchTab();
            }}
          >
            <input
              type="text"
              className="doera-tab-input"
              placeholder="Search live web sources & documentation (e.g. multi-agent AI architecture best practices)..."
              value={webQuery}
              onChange={(e) => setWebQuery(e.target.value)}
            />
            <button type="submit" className="doera-research-submit-btn" disabled={isLoading || !webQuery.trim()}>
              {isLoading ? <RefreshCw size={14} className="animate-spin" /> : <Search size={14} />}
              <span>Search Web</span>
            </button>
          </form>

          {webResearchData ? (
            renderWebResearchBlock(webResearchData)
          ) : (
            <div className="doera-empty-state">
              <Search size={34} style={{ margin: '0 auto 0.75rem', opacity: 0.45, color: '#C084FC' }} />
              <h3>Web Research Synthesizer</h3>
              <p>Enter any web research query above to break down sub-queries across public search indexes and synthesize cited findings.</p>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: NEWS DISCOVERY */}
      {activeTab === 'news' && (
        <div>
          <form
            className="doera-tab-toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              handleDiscoverNewsTab();
            }}
          >
            <input
              type="text"
              className="doera-tab-input"
              placeholder="Filter RSS news topic (e.g. AI, Robotics, Quantum) or leave blank for top tech news..."
              value={newsTopic}
              onChange={(e) => setNewsTopic(e.target.value)}
            />
            <button type="submit" className="doera-research-submit-btn" disabled={isLoading}>
              {isLoading ? <RefreshCw size={14} className="animate-spin" /> : <Newspaper size={14} />}
              <span>Fetch Latest News</span>
            </button>
          </form>

          {newsArticles.length === 0 ? (
            <div className="doera-empty-state">
              <Newspaper size={34} style={{ margin: '0 auto 0.75rem', opacity: 0.45, color: '#C084FC' }} />
              <h3>Tech & Science News Discovery</h3>
              <p>Click "Fetch Latest News" above to pull current stories from Ars Technica, Hacker News, The Verge, BBC Tech, and ScienceDaily.</p>
            </div>
          ) : (
            renderNewsBlock(newsData)
          )}
        </div>
      )}

      {/* TAB 6: FACT VERIFICATION */}
      {activeTab === 'verify' && (
        <div>
          <form
            className="doera-tab-toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              handleVerifyClaimTab();
            }}
          >
            <input
              type="text"
              className="doera-tab-input"
              placeholder="Enter any claim to verify (e.g. Large language models hallucinate reasoning traces)..."
              value={verifyStatement}
              onChange={(e) => setVerifyStatement(e.target.value)}
            />
            <button type="submit" className="doera-research-submit-btn" disabled={isLoading || !verifyStatement.trim()}>
              {isLoading ? <RefreshCw size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
              <span>Verify Claim</span>
            </button>
          </form>

          {verificationResult ? (
            renderVerificationBlock(verificationResult)
          ) : (
            <div className="doera-empty-state">
              <ShieldCheck size={34} style={{ margin: '0 auto 0.75rem', opacity: 0.45, color: '#C084FC' }} />
              <h3>Multi-Source Fact Checker</h3>
              <p>Enter a factual claim above to extract sub-claims and cross-check them against Wikipedia, academic abstracts, and open web records.</p>
            </div>
          )}
        </div>
      )}

      {/* TAB 7: CITATION MANAGER */}
      {activeTab === 'citations' && (
        <div className="doera-citations-card">
          <div className="doera-section-header">
            <div>
              <h3>Citation & Reference Manager</h3>
              <span style={{ fontSize: '0.78rem', color: '#8E8A99' }}>
                {academicPapers.length > 0
                  ? `Formatting ${academicPapers.length} loaded paper(s) in ${selectedCitationStyle}`
                  : 'Automatically populated when papers are discovered'}
              </span>
            </div>
            <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', flexWrap: 'wrap' }}>
              {['IEEE', 'APA', 'MLA', 'CHICAGO'].map((style) => (
                <button
                  key={style}
                  type="button"
                  onClick={() => handleStyleChange(style)}
                  className="doera-link-pill"
                  style={{
                    background: selectedCitationStyle === style ? 'rgba(255,85,189,0.25)' : 'rgba(255,255,255,0.04)',
                    borderColor: selectedCitationStyle === style ? '#FF55BD' : 'rgba(255,255,255,0.1)',
                  }}
                >
                  {style}
                </button>
              ))}
              {citationsData?.bibliographyText && (
                <>
                  <button
                    type="button"
                    className="doera-link-pill"
                    onClick={() => handleCopyText(citationsData.bibliographyText, 'all_citations')}
                  >
                    {copiedId === 'all_citations' ? <Check size={13} color="#34D399" /> : <Copy size={13} />}
                    <span>{copiedId === 'all_citations' ? 'Copied' : 'Copy All'}</span>
                  </button>
                  <button
                    type="button"
                    className="doera-link-pill"
                    onClick={() => handleDownloadText(citationsData.bibliographyText, `citations-${selectedCitationStyle.toLowerCase()}.txt`)}
                  >
                    <Download size={13} />
                    <span>Export .txt</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {citationsData?.citations && citationsData.citations.length > 0 ? (
            <div>
              {citationsData.citations.map((c, i) => (
                <div key={i} className="doera-citation-row">
                  <div>
                    <span style={{ fontWeight: 600, color: '#FF55BD', marginRight: '0.5rem' }}>
                      [{c.index}]
                    </span>
                    <span>{c.citationText}</span>
                  </div>
                  <button
                    type="button"
                    className="doera-copy-icon-btn"
                    title="Copy Citation"
                    onClick={() => handleCopyText(c.citationText, `cite_${i}`)}
                  >
                    {copiedId === `cite_${i}` ? <Check size={14} color="#34D399" /> : <Copy size={14} />}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="doera-empty-state">
              <Quote size={34} style={{ margin: '0 auto 0.75rem', opacity: 0.45, color: '#C084FC' }} />
              <h3>No Citations Formatted Yet</h3>
              <p>Search academic papers first to format references in IEEE, APA, MLA, or Chicago styles.</p>
              <button type="button" className="doera-research-submit-btn" onClick={() => setActiveTab('academic')}>
                <BookOpen size={14} />
                <span>Go to Papers Search</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 8: REPORT GENERATION */}
      {activeTab === 'reports' && (
        <div>
          <form
            className="doera-tab-toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              handleGenerateReportTab();
            }}
          >
            <input
              type="text"
              className="doera-tab-input"
              placeholder={
                academicPapers.length > 0
                  ? `Report topic (default: "${reportTopic || academicPapers[0]?.title}")...`
                  : 'Enter topic for report (auto-fetches scholarly sources & Wikipedia)...'
              }
              value={reportTopic}
              onChange={(e) => setReportTopic(e.target.value)}
            />
            <select
              className="doera-tab-select"
              value={selectedReportType}
              onChange={(e) => setSelectedReportType(e.target.value)}
            >
              <option value="literature_review">Literature Review</option>
              <option value="gap_analysis">Research Gap Analysis</option>
              <option value="executive_summary">Executive Summary</option>
            </select>
            <button
              type="submit"
              className="doera-research-submit-btn"
              disabled={isLoading || (!reportTopic.trim() && !missionResult?.topic && academicPapers.length === 0)}
            >
              {isLoading ? <RefreshCw size={14} className="animate-spin" /> : <FileText size={14} />}
              <span>{isLoading ? 'Generating...' : 'Generate Report'}</span>
            </button>
          </form>

          {reportData ? (
            renderReportBlock(reportData)
          ) : (
            <div className="doera-empty-state">
              <FileText size={34} style={{ margin: '0 auto 0.75rem', opacity: 0.45, color: '#C084FC' }} />
              <h3>Structured Report Synthesizer</h3>
              <p>
                {academicPapers.length > 0
                  ? `You have ${academicPapers.length} paper(s) loaded — click "Generate Report" above to compile your ${selectedReportType.replace('_', ' ')}.`
                  : 'Enter any topic above (e.g. Agentic AI) and click "Generate Report" to automatically retrieve papers and compile a cited report.'}
              </p>
            </div>
          )}
        </div>
      )}

      {/* TAB 9: MISSION HISTORY */}
      {activeTab === 'history' && (
        <div>
          <div className="doera-section-header">
            <div>
              <h3>Recent Research Sessions ({historySessions.length})</h3>
              <span style={{ fontSize: '0.78rem', color: '#9E94B8' }}>
                Click any session to inspect complete saved findings, notes, and all sources
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="button" className="doera-link-pill" onClick={refreshHistory}>
                <RefreshCw size={13} />
                <span>Refresh</span>
              </button>
              {historySessions.length > 0 && !confirmClearHistory && (
                <button
                  type="button"
                  className="doera-link-pill doera-danger-pill"
                  onClick={() => setConfirmClearHistory(true)}
                >
                  <Trash2 size={13} />
                  <span>Clear History</span>
                </button>
              )}
              {confirmClearHistory && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                  <button
                    type="button"
                    className="doera-link-pill doera-danger-solid-pill"
                    disabled={isClearingHistory}
                    onClick={handleClearAllHistory}
                  >
                    <Trash2 size={13} />
                    <span>{isClearingHistory ? 'Clearing...' : 'Confirm Clear All'}</span>
                  </button>
                  <button
                    type="button"
                    className="doera-link-pill"
                    disabled={isClearingHistory}
                    onClick={() => setConfirmClearHistory(false)}
                  >
                    <span>Cancel</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {historySessions.length === 0 ? (
            <div className="doera-empty-state">
              <div className="doera-empty-state-hero-icon">
                <History size={26} />
              </div>
              <h3>No Research History Yet</h3>
              <p>Run a mission in the Workspace tab or Web Search tab to record complete research history here.</p>
              <button type="button" className="doera-research-submit-btn" onClick={() => setActiveTab('workspace')}>
                <Sparkles size={14} />
                <span>Start in Workspace</span>
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              {historySessions.map((session, i) => {
                const sessionId = session._id || session.id || String(i);
                const isExpanded = expandedSessionIdx === i;
                const allSources = Array.isArray(session.sources) ? session.sources : [];
                const srcCount = allSources.length;
                const formattedNotes = session.findingsReport
                  ? normalizeResearchMarkdown(session.findingsReport)
                  : '';
                const hasDetails = Boolean(
                  formattedNotes
                  || session.summary
                  || (Array.isArray(session.keyFindings) && session.keyFindings.length > 0)
                  || srcCount > 0
                );
                const exportableMd = [
                  `# ${session.query}`,
                  `**Date:** ${new Date(session.createdAt).toLocaleString()}`,
                  `**Type:** ${MISSION_DISPLAY_NAMES[session.missionType] || session.mode || 'Research Session'}`,
                  session.summary ? `\n## Summary\n\n${session.summary}` : '',
                  Array.isArray(session.keyFindings) && session.keyFindings.length > 0
                    ? `\n## Key Findings\n\n${session.keyFindings.map((k) => `- ${typeof k === 'string' ? k : (k.title || k.text || JSON.stringify(k))}`).join('\n')}`
                    : '',
                  formattedNotes ? `\n## Complete Research Notes\n\n${formattedNotes}` : '',
                  srcCount > 0
                    ? `\n## All Sources (${srcCount})\n\n${allSources.map((s, idx) => `${idx + 1}. [${s.title || s.url}](${s.url || '#'})`).join('\n')}`
                    : '',
                ].filter(Boolean).join('\n');

                return (
                  <div key={sessionId} className={`doera-history-card ${isExpanded ? 'is-expanded' : ''}`}>
                    <div
                      className="doera-history-card-top"
                      style={{ cursor: hasDetails ? 'pointer' : 'default' }}
                      onClick={() => hasDetails && setExpandedSessionIdx(isExpanded ? null : i)}
                    >
                      <div style={{ minWidth: 0, flex: '1 1 280px' }}>
                        <h4 className="doera-history-query">{session.query}</h4>
                        <div className="doera-history-badges">
                          <span className="doera-history-badge">{MISSION_DISPLAY_NAMES[session.missionType] || session.mode || 'Research'}</span>
                          <span className="doera-history-meta">{new Date(session.createdAt).toLocaleString()}</span>
                          <span className="doera-history-meta">• {srcCount} {srcCount === 1 ? 'source' : 'sources'}</span>
                        </div>
                      </div>
                      <div
                        style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', flexShrink: 0 }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {hasDetails && (
                          <button
                            type="button"
                            className="doera-link-pill"
                            onClick={() => setExpandedSessionIdx(isExpanded ? null : i)}
                          >
                            <span>{isExpanded ? 'Collapse' : 'View Full Details'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="doera-link-pill"
                          onClick={() => {
                            setPrompt(session.query);
                            setActiveTab('workspace');
                            handleExecuteMission(session.query);
                          }}
                        >
                          <span>Re-run</span>
                          <ChevronRight size={14} />
                        </button>
                        {session._id && (
                          <button
                            type="button"
                            className="doera-link-pill doera-danger-pill"
                            title="Delete this session"
                            disabled={deletingSessionId === session._id}
                            onClick={() => handleDeleteHistorySession(session._id, i)}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && hasDetails && (
                      <div className="doera-history-preview">
                        <div className="doera-history-preview-header">
                          <span>Complete Saved Research Session</span>
                          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="doera-link-pill"
                              onClick={() => handleCopyText(exportableMd, `hist_${sessionId}`)}
                            >
                              {copiedId === `hist_${sessionId}` ? <Check size={12} color="#34D399" /> : <Copy size={12} />}
                              <span>{copiedId === `hist_${sessionId}` ? 'Copied Full Notes' : 'Copy Full Notes'}</span>
                            </button>
                            <button
                              type="button"
                              className="doera-link-pill"
                              onClick={() => handleDownloadText(exportableMd, 'doera-research-session.md', 'text/markdown')}
                            >
                              <Download size={12} />
                              <span>Export .md</span>
                            </button>
                          </div>
                        </div>

                        {session.summary && (
                          <div className="doera-history-summary-box">
                            <span className="doera-history-sources-label">Executive Summary</span>
                            <p style={{ margin: '0.35rem 0 0', fontSize: '0.88rem', lineHeight: 1.6, color: '#E8E2F5' }}>
                              {session.summary}
                            </p>
                          </div>
                        )}

                        {Array.isArray(session.keyFindings) && session.keyFindings.length > 0 && (
                          <div className="doera-history-summary-box">
                            <span className="doera-history-sources-label">Key Findings ({session.keyFindings.length})</span>
                            <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.2rem', fontSize: '0.86rem', color: '#DED7EC', lineHeight: 1.55 }}>
                              {session.keyFindings.map((item, kIdx) => (
                                <li key={kIdx}>{typeof item === 'string' ? item : (item.title || item.text || JSON.stringify(item))}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {formattedNotes && (
                          <div className="doera-history-preview-body">
                            <MarkdownRenderer content={formattedNotes} />
                          </div>
                        )}

                        {srcCount > 0 && (
                          <div className="doera-history-sources">
                            <span className="doera-history-sources-label">All Verified Sources ({srcCount})</span>
                            <div className="doera-history-sources-grid">
                              {allSources.map((src, sIdx) => (
                                src?.url ? (
                                  <a
                                    key={sIdx}
                                    href={src.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="doera-history-source-card"
                                    title={src.title || src.url}
                                  >
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                                      <span className="doera-history-source-title">[{sIdx + 1}] {src.title || src.url}</span>
                                      <ExternalLink size={12} style={{ color: '#C084FC', flexShrink: 0 }} />
                                    </div>
                                    {src.snippet && (
                                      <span className="doera-history-source-snippet">{src.snippet}</span>
                                    )}
                                  </a>
                                ) : null
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default MultiAgentWorkspace;
