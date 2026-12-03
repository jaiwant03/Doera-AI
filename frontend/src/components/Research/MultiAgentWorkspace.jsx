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
} from 'lucide-react';
import multiAgentResearchService from '../../services/multiAgentResearchService';
import MarkdownRenderer from '../Message/MarkdownRenderer';
import './MultiAgentWorkspace.css';

const TABS = [
  { id: 'workspace', label: 'Research Workspace', icon: Sparkles },
  { id: 'academic', label: 'Academic Papers', icon: BookOpen },
  { id: 'wikipedia', label: 'Wikipedia Knowledge', icon: Globe },
  { id: 'web', label: 'Web Research', icon: Search },
  { id: 'news', label: 'News Discovery', icon: Newspaper },
  { id: 'verify', label: 'Fact Verification', icon: CheckCircle2 },
  { id: 'citations', label: 'Citation Manager', icon: Quote },
  { id: 'reports', label: 'Report Generation', icon: FileText },
  { id: 'history', label: 'Mission History', icon: History },
];

const SUGGESTIONS = [
  'Find five research papers about agentic AI',
  'What is quantum computing?',
  'Find recent AI news',
  'Verify: Large language models hallucinate reasoning traces',
  'Research agentic AI, find papers, and generate IEEE references',
];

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

export const MultiAgentWorkspace = ({ onClose, initialPrompt = '', conversationId }) => {
  const [activeTab, setActiveTab] = useState('workspace');
  const [prompt, setPrompt] = useState(initialPrompt);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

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

  // Unified multi-agent coordinator execution
  const handleExecuteMission = async (customPrompt) => {
    const queryToRun = (customPrompt || prompt).trim();
    if (!queryToRun || isLoading) return;

    setIsLoading(true);
    setError(null);
    setActiveAgents([
      { name: 'ResearchCoordinator', status: 'running', message: 'Classifying inquiry and selecting specialized agents' },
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
        setActiveAgents([{ name: 'ResearchCoordinator', status: 'completed', message: 'Mission finished' }]);
      }

      if (Array.isArray(result.papers) && result.papers.length > 0) {
        setAcademicPapers(result.papers);
      }
      if (result.wikipedia) {
        setWikiData(result.wikipedia);
      }
      if (result.webResearch) {
        setWebResearchData(result.webResearch);
      }
      if (result.news) {
        setNewsData(result.news);
      }
      if (result.verification) {
        setVerificationResult(result.verification);
      }
      if (result.citations) {
        setCitationsData(result.citations);
        if (result.citations.style) setSelectedCitationStyle(result.citations.style);
      }
      if (result.report) {
        setReportData(unwrapReport(result.report));
      }

      refreshHistory();
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Mission failed');
      setActiveAgents((prev) => prev.map((a) => ({ ...a, status: 'failed' })));
    } finally {
      setIsLoading(false);
    }
  };

  // Dedicated Tab Actions so every tab also operates independently
  const handleRunWebSearch = async () => {
    const q = prompt.trim();
    if (!q || isLoading) return;
    setIsLoading(true);
    setError(null);
    setActiveAgents([{ name: 'WebResearchAgent', status: 'running', message: `Searching public web sources for "${q}"` }]);
    try {
      const res = await multiAgentResearchService.executeWebResearch({ query: q, mode: 'detailed', conversationId });
      const session = res.session || res;
      setWebResearchData(session);
      setMissionResult((prev) => ({ ...(prev || {}), missionType: 'WEB_RESEARCH', topic: q, webResearch: session }));
      setActiveAgents([{ name: 'WebResearchAgent', status: 'completed', message: `Retrieved ${session.sources?.length || 0} web sources` }]);
      refreshHistory();
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Web research failed');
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

  const handleGenerateReportFromContext = async () => {
    const topic = prompt.trim() || missionResult?.topic || wikiData?.title || academicPapers[0]?.title;
    if (!topic || isLoading) return;

    setIsLoading(true);
    setError(null);
    setActiveAgents([{ name: 'ReportGenerationAgent', status: 'running', message: `Compiling ${selectedReportType.replace('_', ' ')} report` }]);
    try {
      const res = await multiAgentResearchService.generateReport({
        topic,
        papers: academicPapers,
        wikiData: wikiData?.found !== false ? wikiData : null,
        newsData,
        verificationData: verificationResult,
        reportType: selectedReportType,
        citationStyle: selectedCitationStyle,
      });
      const flat = unwrapReport(res);
      setReportData(flat);
      setActiveAgents([{ name: 'ReportGenerationAgent', status: 'completed', message: 'Structured report compiled' }]);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Report generation failed');
    } finally {
      setIsLoading(false);
    }
  };

  const newsArticles = newsData?.articles || [];
  const newsSynthesis = newsData?.synthesis || null;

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
              <p className="doera-card-abstract">{paper.abstract}</p>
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
                      cursor: 'pointer',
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
          <p style={{ margin: '0.5rem 0', color: '#C5BFD2', fontSize: '0.9rem' }}>
            {wiki.message || `Could not locate a Wikipedia page matching "${wiki.topic}".`}
          </p>
        </div>
      );
    }

    const exp = wiki.explanation && !wiki.explanation.error ? wiki.explanation : null;
    return (
      <div className="doera-wiki-card">
        <div className="doera-section-header">
          <div>
            <span className="doera-source-badge" style={{ marginBottom: '0.4rem', display: 'inline-block' }}>
              Wikipedia Encyclopedia
            </span>
            <h3 style={{ marginTop: '0.25rem' }}>{wiki.title}</h3>
          </div>
          {wiki.url && (
            <a href={wiki.url} target="_blank" rel="noopener noreferrer" className="doera-link-pill">
              <ExternalLink size={13} />
              <span>Wikipedia Article</span>
            </a>
          )}
        </div>

        {wiki.thumbnail && (
          <img
            src={wiki.thumbnail}
            alt={wiki.title}
            style={{ maxWidth: '240px', borderRadius: '8px', marginBottom: '0.75rem' }}
          />
        )}

        <p style={{ lineHeight: '1.65', fontSize: '0.95rem', color: '#E2D9F3', margin: 0 }}>
          {exp?.overview || wiki.rawSummary || wiki.summary}
        </p>

        {exp?.overview && wiki.rawSummary && exp.overview !== wiki.rawSummary && (
          <p style={{ lineHeight: '1.55', fontSize: '0.86rem', color: '#A39DB0', marginTop: '0.75rem' }}>
            <strong>Encyclopedic Extract:</strong> {wiki.rawSummary}
          </p>
        )}

        {Array.isArray(exp?.keyConcepts) && exp.keyConcepts.length > 0 && (
          <div style={{ marginTop: '1rem' }}>
            <h4 style={{ color: '#FFF', fontSize: '0.92rem', margin: '0 0 0.6rem' }}>Key Concepts</h4>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.65rem' }}>
              {exp.keyConcepts.map((kc, i) => (
                <div key={i} className="doera-web-source-item">
                  <strong style={{ color: '#FF55BD', fontSize: '0.84rem' }}>{kc.term}</strong>
                  <span style={{ color: '#D6D0E0', fontSize: '0.82rem', lineHeight: 1.4 }}>{kc.explanation}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {Array.isArray(exp?.realWorldApplications) && exp.realWorldApplications.length > 0 && (
          <div style={{ marginTop: '0.85rem' }}>
            <h4 style={{ color: '#FFF', fontSize: '0.92rem', margin: '0 0 0.4rem' }}>Real-World Applications</h4>
            <ul style={{ paddingLeft: '1.25rem', margin: 0, color: '#D6D0E0', fontSize: '0.86rem' }}>
              {exp.realWorldApplications.map((app, i) => (
                <li key={i} style={{ marginBottom: '0.25rem' }}>{app}</li>
              ))}
            </ul>
          </div>
        )}

        {Array.isArray(wiki.sections) && wiki.sections.length > 0 && (
          <div style={{ marginTop: '1rem', paddingTop: '0.85rem', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
            <h4 style={{ color: '#FFF', fontSize: '0.88rem', margin: '0 0 0.5rem' }}>Article Sections</h4>
            <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
              {wiki.sections.map((sec, i) => (
                <span
                  key={i}
                  style={{ padding: '0.28rem 0.6rem', background: 'rgba(255,255,255,0.04)', borderRadius: '6px', fontSize: '0.78rem', color: '#C5BFD2' }}
                >
                  {String(sec.title || '').replace(/<[^>]+>/g, '')}
                </span>
              ))}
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

        <p style={{ margin: '0.5rem 0', color: '#D6D0E0', fontSize: '0.9rem', lineHeight: '1.5' }}>
          {vResult.summary}
        </p>

        {Array.isArray(vResult.claims) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '0.75rem' }}>
            {vResult.claims.map((c, i) => (
              <div
                key={i}
                style={{ padding: '0.85rem', background: 'rgba(255,255,255,0.02)', borderLeft: '3px solid #FF55BD', borderRadius: '0 8px 8px 0' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem', gap: '0.5rem' }}>
                  <strong style={{ color: '#FFF', fontSize: '0.88rem' }}>Claim #{i + 1}: {c.claim}</strong>
                  <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#C084FC', whiteSpace: 'nowrap' }}>{c.status}</span>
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
          <div className="doera-report-card" style={{ marginBottom: '1.25rem' }}>
            <div className="doera-section-header">
              <h3>{syn.executiveHeadline || 'News Synthesis'}</h3>
              <span style={{ fontSize: '0.78rem', color: '#A39DB0' }}>RSS Intelligence</span>
            </div>
            <p style={{ margin: '0 0 0.65rem', color: '#E2D9F3', lineHeight: 1.6 }}>{syn.summary}</p>
            {syn.opinionVsReporting && (
              <p style={{ margin: 0, fontSize: '0.82rem', color: '#C084FC' }}>
                <strong>Reporting vs Opinion Check:</strong> {syn.opinionVsReporting}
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
                <p style={{ fontSize: '0.84rem', color: '#C5BFD2', margin: '0.5rem 0 0', lineHeight: '1.45' }}>
                  {art.description}
                </p>
              </div>
              <div className="doera-card-footer">
                <span style={{ fontSize: '0.75rem', color: '#A39DB0' }}>{art.type}</span>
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
          <div style={{ marginBottom: '1.25rem' }}>
            <MarkdownRenderer content={web.findingsReport} />
          </div>
        )}

        {Array.isArray(web.sources) && web.sources.length > 0 && (
          <div>
            <h4 style={{ color: '#FFF', fontSize: '0.92rem', margin: '0 0 0.65rem' }}>Verified Source Links</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              {web.sources.map((src, idx) => (
                <div key={idx} className="doera-web-source-item">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                    <strong style={{ color: '#FFF', fontSize: '0.88rem' }}>{src.title}</strong>
                    <a href={src.url} target="_blank" rel="noopener noreferrer" className="doera-link-pill">
                      <ExternalLink size={12} />
                      <span>Open</span>
                    </a>
                  </div>
                  {src.snippet && (
                    <span style={{ color: '#A39DB0', fontSize: '0.82rem', lineHeight: 1.45 }}>{src.snippet}</span>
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
              <Download size={14} />
              <span>Export Markdown</span>
            </button>
            <button
              type="button"
              className="doera-link-pill"
              onClick={() => handleDownloadText(JSON.stringify(r, null, 2), 'doera-research-report.json', 'application/json')}
            >
              <Download size={14} />
              <span>Export JSON</span>
            </button>
          </div>
        </div>
        <div className="doera-report-body">
          {r.objective && <p><strong>Objective:</strong> {r.objective}</p>}
          {r.executiveSummary && <p><strong>Executive Summary:</strong> {r.executiveSummary}</p>}
          {Array.isArray(r.coreFindings) && r.coreFindings.map((cf, i) => (
            <div key={i} className="doera-report-core-finding">
              <h4>{cf.heading}</h4>
              <p style={{ margin: 0 }}>{cf.analysis}</p>
            </div>
          ))}
          {r.comparativeAnalysis && <p><strong>Comparative Analysis:</strong> {r.comparativeAnalysis}</p>}
          {Array.isArray(r.researchGapsAndLimitations) && (
            <div>
              <strong>Identified Gaps & Limitations:</strong>
              <ul style={{ paddingLeft: '1.25rem', margin: '0.5rem 0' }}>
                {r.researchGapsAndLimitations.map((g, i) => <li key={i}>{g}</li>)}
              </ul>
            </div>
          )}
          {r.conclusion && <p><strong>Conclusion:</strong> {r.conclusion}</p>}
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
            <Sparkles size={22} />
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
              <X size={16} />
              <span>Back to Chat</span>
            </button>
          )}
        </div>
      </header>

      {/* 2. All 9 Navigation Tabs (Cleanly wrapped without clipping) */}
      <div className="doera-research-tabs-wrapper">
        <div className="doera-research-tabs">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`doera-research-tab ${isActive ? 'active' : ''}`}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Shared Natural Language Task Input */}
      <div className="doera-research-input-card">
        <form
          className="doera-research-input-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (activeTab === 'web') handleRunWebSearch();
            else handleExecuteMission();
          }}
        >
          <textarea
            className="doera-research-textarea"
            placeholder="Enter research topic, papers to find, claims to verify, or conceptual questions..."
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={isLoading}
          />

          <div className="doera-research-input-footer">
            <div className="doera-research-suggestions">
              {SUGGESTIONS.map((s, idx) => (
                <button
                  type="button"
                  key={idx}
                  className="doera-research-suggestion-pill"
                  onClick={() => {
                    setPrompt(s);
                    setActiveTab('workspace');
                    handleExecuteMission(s);
                  }}
                >
                  {s}
                </button>
              ))}
            </div>

            <button
              type="submit"
              className="doera-research-submit-btn"
              disabled={isLoading || !prompt.trim()}
            >
              {isLoading ? (
                <>
                  <RefreshCw size={16} className="animate-spin" />
                  <span>Orchestrating Agents...</span>
                </>
              ) : (
                <>
                  <Send size={16} />
                  <span>{activeTab === 'web' ? 'Run Web Research' : 'Execute Mission'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* 4. Live Agent Activity Chips */}
      {activeAgents.length > 0 && (
        <div className="doera-agent-activity-bar">
          <div className="doera-agent-activity-header">
            <span>Participating Intelligence Agents</span>
            <span>{isLoading ? 'Orchestrating In Parallel' : `Mission Type: ${missionResult?.missionType || 'Active'}`}</span>
          </div>
          <div className="doera-agent-chips">
            {activeAgents.map((ag, i) => (
              <div key={i} className={`doera-agent-chip ${ag.status}`} title={ag.message || ''}>
                {ag.status === 'running' ? (
                  <RefreshCw size={12} className="animate-spin" />
                ) : (
                  <CheckCircle2 size={12} />
                )}
                <span>{ag.name}{ag.status === 'no_results' ? ' (0 found)' : ''}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div style={{ padding: '1rem', background: 'rgba(239,68,68,0.1)', border: '1px solid #EF4444', borderRadius: '10px', color: '#F87171', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <AlertTriangle size={18} />
          <span>{error}</span>
        </div>
      )}

      {/* SECTION 1: RESEARCH WORKSPACE (Unified dynamic display of ANY mission outcome) */}
      {activeTab === 'workspace' && (
        <div>
          {missionResult ? (
            <div>
              {missionResult.answer && (
                <div className="doera-report-card">
                  <div className="doera-section-header">
                    <h3>
                      {missionResult.missionType === 'GUARDRAIL_REFUSAL'
                        ? 'Security Policy Notice'
                        : missionResult.missionType === 'PAPER_SUMMARY'
                        ? 'Paper Summary'
                        : 'Synthesized Intelligence Overview'}
                    </h3>
                  </div>
                  <MarkdownRenderer content={missionResult.answer} />
                </div>
              )}

              {wikiData && <div style={{ marginBottom: '1.5rem' }}>{renderWikiBlock(wikiData)}</div>}
              {verificationResult && <div style={{ marginBottom: '1.5rem' }}>{renderVerificationBlock(verificationResult)}</div>}
              {newsData && <div style={{ marginBottom: '1.5rem' }}>{renderNewsBlock(newsData)}</div>}
              {webResearchData && missionResult.missionType !== 'GENERAL_RESEARCH' && (
                <div style={{ marginBottom: '1.5rem' }}>{renderWebResearchBlock(webResearchData)}</div>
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
                        View Citations ({selectedCitationStyle})
                      </button>
                    </div>
                  </div>
                  {renderPaperCards(academicPapers, true)}
                </div>
              )}

              {reportData && renderReportBlock(reportData)}
            </div>
          ) : (
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#8E8A99' }}>
              <Layers size={40} style={{ margin: '0 auto 1rem', opacity: 0.4, color: '#C084FC' }} />
              <h3 style={{ color: '#FFF', fontSize: '1.1rem', margin: '0 0 0.5rem' }}>Autonomous Intelligence Swarm Ready</h3>
              <p style={{ maxWidth: '520px', margin: '0 auto', fontSize: '0.88rem' }}>
                Enter any query above or choose a preset to orchestrate Academic Discovery, Wikipedia Knowledge, Web Search, RSS News, Fact Verification, Citations, and Reports.
              </p>
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: ACADEMIC PAPERS + INTERACTIVE 2-PAPER COMPARISON */}
      {activeTab === 'academic' && (
        <div>
          <div className="doera-section-header">
            <h3>Academic Research Papers ({academicPapers.length})</h3>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
              {selectedCompareIds.length === 2 && (
                <button
                  type="button"
                  onClick={handleCompareSelectedPapers}
                  disabled={isComparing}
                  className="doera-research-submit-btn"
                  style={{ padding: '0.42rem 0.9rem', fontSize: '0.8rem' }}
                >
                  <GitCompare size={14} />
                  <span>{isComparing ? 'Comparing...' : 'Compare 2 Selected Papers'}</span>
                </button>
              )}
              <span style={{ fontSize: '0.8rem', color: '#A39DB0' }}>
                Select any 2 cards to compare methodology
              </span>
            </div>
          </div>

          {comparisonResult?.comparison && (
            <div className="doera-report-card" style={{ borderColor: 'rgba(255,85,189,0.4)' }}>
              <div className="doera-section-header">
                <h3>Comparative Literature Analysis</h3>
                <button type="button" className="doera-link-pill" onClick={() => setComparisonResult(null)}>
                  Dismiss
                </button>
              </div>
              <p style={{ color: '#E2D9F3', lineHeight: 1.6 }}>{comparisonResult.comparison.comparisonOverview}</p>
              {comparisonResult.comparison.methodologyComparison && (
                <p style={{ color: '#C5BFD2', lineHeight: 1.55 }}>
                  <strong>Methodology Comparison:</strong> {comparisonResult.comparison.methodologyComparison}
                </p>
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
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#8E8A99' }}>
              <BookOpen size={36} style={{ margin: '0 auto 1rem', opacity: 0.4 }} />
              <p>No papers loaded. Search a topic above (e.g. "Find five research papers about agentic AI").</p>
            </div>
          ) : (
            renderPaperCards(academicPapers, true)
          )}
        </div>
      )}

      {/* SECTION 3: WIKIPEDIA KNOWLEDGE */}
      {activeTab === 'wikipedia' && (
        <div>
          {wikiData ? (
            renderWikiBlock(wikiData)
          ) : (
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#8E8A99' }}>
              <Globe size={36} style={{ margin: '0 auto 1rem', opacity: 0.4 }} />
              <p>Ask a conceptual question like "What is quantum computing?" to load verified Wikipedia articles.</p>
            </div>
          )}
        </div>
      )}

      {/* SECTION 4: WEB RESEARCH */}
      {activeTab === 'web' && (
        <div>
          <div className="doera-section-header">
            <h3>Web Research & Multi-Source Synthesis</h3>
            {prompt.trim() && (
              <button
                type="button"
                className="doera-link-pill"
                onClick={handleRunWebSearch}
                disabled={isLoading}
              >
                <Search size={13} />
                <span>Search Web for "{prompt.trim().slice(0, 32)}"</span>
              </button>
            )}
          </div>

          {webResearchData ? (
            renderWebResearchBlock(webResearchData)
          ) : (
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#8E8A99' }}>
              <Search size={36} style={{ margin: '0 auto 1rem', opacity: 0.4 }} />
              <p>Enter a topic above and click "Run Web Research" to decompose queries across live public web sources.</p>
            </div>
          )}
        </div>
      )}

      {/* SECTION 5: NEWS DISCOVERY */}
      {activeTab === 'news' && (
        <div>
          <div className="doera-section-header">
            <h3>Recent Tech & Science News Reports</h3>
            <span style={{ fontSize: '0.82rem', color: '#A39DB0' }}>
              Public RSS: Ars Technica • Hacker News • The Verge • BBC • ScienceDaily
            </span>
          </div>

          {newsArticles.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#8E8A99' }}>
              <Newspaper size={36} style={{ margin: '0 auto 1rem', opacity: 0.4 }} />
              <p>No recent news articles loaded. Try "Find recent AI news" in the prompt box.</p>
            </div>
          ) : (
            renderNewsBlock(newsData)
          )}
        </div>
      )}

      {/* SECTION 6: FACT VERIFICATION */}
      {activeTab === 'verify' && (
        <div>
          <div className="doera-section-header">
            <h3>Fact Verification & Evidence Status</h3>
          </div>

          {verificationResult ? (
            renderVerificationBlock(verificationResult)
          ) : (
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#8E8A99' }}>
              <ShieldCheck size={36} style={{ margin: '0 auto 1rem', opacity: 0.4 }} />
              <p>Enter a claim like "Verify: Large language models hallucinate reasoning traces" to cross-check public sources.</p>
            </div>
          )}
        </div>
      )}

      {/* SECTION 7: CITATION MANAGER */}
      {activeTab === 'citations' && (
        <div className="doera-citations-card">
          <div className="doera-section-header">
            <h3>Citation & Reference Generator</h3>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
              {['IEEE', 'APA', 'MLA', 'CHICAGO'].map((style) => (
                <button
                  key={style}
                  type="button"
                  onClick={() => handleStyleChange(style)}
                  className={`doera-link-pill ${selectedCitationStyle === style ? 'active' : ''}`}
                  style={{
                    cursor: 'pointer',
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
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#8E8A99' }}>
              <Quote size={36} style={{ margin: '0 auto 1rem', opacity: 0.4 }} />
              <p>Search academic papers first to format references automatically in IEEE, APA, MLA, or Chicago.</p>
            </div>
          )}
        </div>
      )}

      {/* SECTION 8: REPORT GENERATION */}
      {activeTab === 'reports' && (
        <div>
          <div className="doera-section-header">
            <h3>Research Report Synthesizer</h3>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                value={selectedReportType}
                onChange={(e) => setSelectedReportType(e.target.value)}
                style={{
                  background: '#160B1D',
                  color: '#FFF',
                  border: '1px solid rgba(255,255,255,0.15)',
                  borderRadius: '6px',
                  padding: '0.35rem 0.65rem',
                  fontSize: '0.8rem',
                }}
              >
                <option value="literature_review">Literature Review</option>
                <option value="gap_analysis">Research Gap Analysis</option>
                <option value="executive_summary">Executive Summary</option>
              </select>
              <button
                type="button"
                onClick={handleGenerateReportFromContext}
                disabled={isLoading || (!prompt.trim() && !missionResult?.topic && academicPapers.length === 0)}
                className="doera-link-pill"
                style={{ cursor: 'pointer', borderColor: '#FF55BD' }}
              >
                <FileText size={13} />
                <span>Compile Report from Loaded Sources</span>
              </button>
            </div>
          </div>

          {reportData ? (
            renderReportBlock(reportData)
          ) : (
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#8E8A99' }}>
              <FileText size={36} style={{ margin: '0 auto 1rem', opacity: 0.4 }} />
              <p>Execute a research mission or click "Compile Report from Loaded Sources" to synthesize findings & gaps.</p>
            </div>
          )}
        </div>
      )}

      {/* SECTION 9: MISSION HISTORY */}
      {activeTab === 'history' && (
        <div>
          <div className="doera-section-header">
            <h3>Recent Research Sessions ({historySessions.length})</h3>
            <button type="button" className="doera-link-pill" onClick={refreshHistory}>
              <RefreshCw size={13} />
              <span>Refresh</span>
            </button>
          </div>

          {historySessions.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#8E8A99' }}>
              <History size={36} style={{ margin: '0 auto 1rem', opacity: 0.4 }} />
              <p>No past research missions recorded for this workspace yet.</p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {historySessions.map((session, i) => {
                const isExpanded = expandedSessionIdx === i;
                return (
                  <div
                    key={session._id || i}
                    style={{ padding: '1rem', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '10px' }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                      <div>
                        <h4 style={{ margin: '0 0 0.3rem', color: '#FFF', fontSize: '0.95rem' }}>{session.query}</h4>
                        <span style={{ fontSize: '0.75rem', color: '#8E8A99' }}>
                          {new Date(session.createdAt).toLocaleString()} • {session.missionType || session.mode} • {session.sources?.length || 0} sources
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        {session.findingsReport && (
                          <button
                            type="button"
                            className="doera-link-pill"
                            onClick={() => setExpandedSessionIdx(isExpanded ? null : i)}
                          >
                            <span>{isExpanded ? 'Hide Notes' : 'Preview'}</span>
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
                      </div>
                    </div>

                    {isExpanded && session.findingsReport && (
                      <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid rgba(255,255,255,0.08)', fontSize: '0.84rem', color: '#D6D0E0' }}>
                        {(() => {
                          try {
                            const parsed = JSON.parse(session.findingsReport);
                            return parsed.executiveSummary || session.findingsReport;
                          } catch {
                            return session.findingsReport.slice(0, 600);
                          }
                        })()}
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
