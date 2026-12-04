import { describe, it, expect, jest, beforeAll, afterAll, afterEach } from '@jest/globals';
import axios from 'axios';
import fs from 'fs';
import sharp from 'sharp';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { config } from '../src/config/env.js';
import modelManager from '../src/services/modelManager.js';
import Conversation from '../src/models/Conversation.js';
import Message from '../src/models/Message.js';
import visionAgent, { sanitizeVisionMarkdownOutput } from '../src/agents/visionAgent.js';
import imageProcessor from '../src/services/imageProcessor.js';
import conversationContextEngine from '../src/services/conversationContextEngine.js';
import universalIntentService from '../src/services/universalIntentService.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';

describe('DOERA AI — Image Understanding Section 11 Comprehensive Suite (Tests A–H)', () => {
  let mongoServer;
  let husshScreenshotPng;
  let unrelatedWebsitePng;
  let photoNoTextJpg;
  let chartPng;
  let architectureDiagramPng;
  let blurryAmbiguousPng;

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());

    // TEST A/B Fixture: Dark HUSSH website screenshot with gold typography, yellow illustration, CTA buttons, NO footer
    const husshSvg = `
      <svg width="1280" height="720" xmlns="http://www.w3.org/2000/svg">
        <rect width="1280" height="720" fill="#0B0D12"/>
        <!-- Top Nav -->
        <text x="56" y="54" font-family="Arial" font-size="28" font-weight="bold" fill="#F5C518">HUSSH</text>
        <text x="760" y="52" font-family="Arial" font-size="16" fill="#E5E7EB">Products   Developers   Pricing   Company</text>
        <rect x="1110" y="28" width="118" height="38" rx="8" fill="#F5C518"/>
        <text x="1132" y="52" font-family="Arial" font-size="15" font-weight="bold" fill="#0B0D12">Sign In</text>
        <!-- Hero Headline (Gold Typography) -->
        <text x="56" y="200" font-family="Arial" font-size="48" font-weight="bold" fill="#F5C518">Private Data Vault</text>
        <text x="56" y="255" font-family="Arial" font-size="48" font-weight="bold" fill="#F5C518">Owned By You</text>
        <text x="56" y="315" font-family="Arial" font-size="20" fill="#CBD5E1">Monetize personal signals without losing privacy.</text>
        <!-- CTA Buttons -->
        <rect x="56" y="365" width="190" height="52" rx="10" fill="#F5C518"/>
        <text x="86" y="397" font-family="Arial" font-size="18" font-weight="bold" fill="#0B0D12">Get Early Access</text>
        <rect x="268" y="365" width="170" height="52" rx="10" fill="#181B22" stroke="#F5C518" stroke-width="2"/>
        <text x="298" y="397" font-family="Arial" font-size="18" font-weight="bold" fill="#F5C518">Learn More</text>
        <!-- Yellow Geometric Illustration on Right -->
        <circle cx="980" cy="360" r="150" fill="#FACC15" opacity="0.9"/>
        <rect x="910" y="290" width="140" height="140" rx="20" fill="#0B0D12"/>
        <circle cx="980" cy="360" r="45" fill="#F5C518"/>
      </svg>
    `;
    husshScreenshotPng = await sharp(Buffer.from(husshSvg)).png().toBuffer();

    // TEST C Fixture: Unrelated Light Blue SaaS Docs Portal Screenshot
    const lightSaaSSvg = `
      <svg width="1200" height="700" xmlns="http://www.w3.org/2000/svg">
        <rect width="1200" height="700" fill="#F8FAFC"/>
        <rect width="1200" height="72" fill="#FFFFFF"/>
        <text x="40" y="45" font-family="Arial" font-size="24" font-weight="bold" fill="#0F172A">Northstar Cloud</text>
        <text x="480" y="44" font-family="Arial" font-size="16" fill="#334155">Solutions   Security   Docs</text>
        <text x="40" y="185" font-family="Arial" font-size="42" font-weight="bold" fill="#1E3A8A">Automated FinOps Control</text>
        <rect x="40" y="235" width="210" height="48" rx="8" fill="#2563EB"/>
        <text x="72" y="266" font-family="Arial" font-size="16" font-weight="bold" fill="#FFFFFF">Start Free Trial</text>
      </svg>
    `;
    unrelatedWebsitePng = await sharp(Buffer.from(lightSaaSSvg)).png().toBuffer();

    // TEST D Fixture: Outdoor sky & green hill photograph simulation with ZERO embedded text
    const photoSvg = `
      <svg width="800" height="600" xmlns="http://www.w3.org/2000/svg">
        <rect width="800" height="360" fill="#38BDF8"/>
        <circle cx="650" cy="110" r="55" fill="#FACC15"/>
        <ellipse cx="400" cy="520" rx="520" ry="220" fill="#16A34A"/>
      </svg>
    `;
    photoNoTextJpg = await sharp(Buffer.from(photoSvg)).jpeg().toBuffer();

    // TEST E Fixture: Sales Bar Chart
    const chartSvg = `
      <svg width="900" height="600" xmlns="http://www.w3.org/2000/svg">
        <rect width="900" height="600" fill="#FFFFFF"/>
        <text x="40" y="55" font-family="Arial" font-size="26" font-weight="bold" fill="#111827">Monthly Active Users</text>
        <line x1="90" y1="500" x2="820" y2="500" stroke="#374151" stroke-width="2"/>
        <line x1="90" y1="100" x2="90" y2="500" stroke="#374151" stroke-width="2"/>
        <rect x="150" y="340" width="80" height="160" fill="#2563EB"/>
        <rect x="310" y="270" width="80" height="230" fill="#2563EB"/>
        <rect x="470" y="200" width="80" height="300" fill="#2563EB"/>
        <rect x="630" y="130" width="80" height="370" fill="#2563EB"/>
        <text x="165" y="535" font-family="Arial" font-size="16" fill="#111827">Jan</text>
        <text x="325" y="535" font-family="Arial" font-size="16" fill="#111827">Feb</text>
        <text x="485" y="535" font-family="Arial" font-size="16" fill="#111827">Mar</text>
        <text x="645" y="535" font-family="Arial" font-size="16" fill="#111827">Apr</text>
      </svg>
    `;
    chartPng = await sharp(Buffer.from(chartSvg)).png().toBuffer();

    // TEST F Fixture: System Architecture Diagram
    const archSvg = `
      <svg width="1000" height="500" xmlns="http://www.w3.org/2000/svg">
        <rect width="1000" height="500" fill="#FFFFFF"/>
        <rect x="60" y="190" width="180" height="90" rx="8" fill="#EFF6FF" stroke="#1D4ED8" stroke-width="2"/>
        <text x="95" y="242" font-family="Arial" font-size="18" font-weight="bold" fill="#1E3A8A">Web Client</text>
        <rect x="390" y="190" width="200" height="90" rx="8" fill="#ECFDF5" stroke="#047857" stroke-width="2"/>
        <text x="425" y="242" font-family="Arial" font-size="18" font-weight="bold" fill="#065F46">API Server</text>
        <rect x="730" y="190" width="200" height="90" rx="8" fill="#FEF3C7" stroke="#B45309" stroke-width="2"/>
        <text x="768" y="242" font-family="Arial" font-size="18" font-weight="bold" fill="#78350F">PostgreSQL</text>
      </svg>
    `;
    architectureDiagramPng = await sharp(Buffer.from(archSvg)).png().toBuffer();

    // TEST H Fixture: Low-resolution blurred ambiguous graphic (no text)
    blurryAmbiguousPng = await sharp({
      create: { width: 96, height: 64, channels: 3, background: { r: 60, g: 64, b: 70 } },
    })
      .blur(8)
      .png()
      .toBuffer();
  }, 45000);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongoServer) await mongoServer.stop();
  });

  it('TEST A: HUSSH website screenshot receives actual image pixels in multimodal VLM call & avoids footer/DOERA hallucinations', async () => {
    let capturedPayload = null;
    jest.spyOn(axios, 'post').mockImplementation(async (url, body) => {
      capturedPayload = { url, body };
      return {
        data: {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  formattedAnswer:
                    '**This screenshot shows the HUSSH landing page.**\n\nIt uses a dark background (#0B0D12) paired with bold gold/yellow headline typography reading "Private Data Vault Owned By You", a top navigation bar ("Products", "Developers", "Pricing", "Company", "Sign In"), "Get Early Access" / "Learn More" CTA buttons, and a yellow circular geometric illustration on the right.\n\n**Overall:** The page introduces HUSSH as a privacy-focused personal data vault.',
                  summary: 'HUSSH landing page with dark theme, gold typography, yellow illustration, and Get Early Access / Learn More CTAs.',
                  detectedType: 'WEBSITE_UI',
                  detectedText: 'HUSSH Products Developers Pricing Company Sign In Private Data Vault Owned By You Get Early Access Learn More',
                  keyElements: ['HUSSH logo', 'Private Data Vault Owned By You headline', 'Get Early Access CTA', 'Yellow illustration'],
                  observations: [{ category: 'Color Palette', observation: 'Dark background with gold/yellow headline text and illustration.' }],
                }),
              },
            },
          ],
        },
      };
    });

    const result = await visionAgent.analyzeImage(
      { userRequest: 'Tell me what this image is about.' },
      [{ name: 'hussh_home.png', type: 'image/png', buffer: husshScreenshotPng }]
    );

    expect(capturedPayload).not.toBeNull();
    // Prove the ACTUAL rasterized image data URL + high detail + exact user question reached the VLM
    const userMsg = capturedPayload.body.messages.find((m) => m.role === 'user');
    const imagePart = userMsg.content.find((p) => p.type === 'image_url');
    const textPart = userMsg.content.find((p) => p.type === 'text');
    expect(imagePart.image_url.url).toMatch(/^data:image\/png;base64,/);
    expect(imagePart.image_url.detail).toBe('high');
    expect(textPart.text).toContain('Tell me what this image is about.');

    expect(result.intentType).toBe('GENERAL_IMAGE_DESCRIPTION');
    expect(result.formattedAnswer).toContain('HUSSH');
    expect(result.formattedAnswer).toContain('Get Early Access');
    expect(result.formattedAnswer).not.toMatch(/footer|TRY IT NOW|BOOK A DEMO|LOG IN|Interactive Reticle/i);

    // Also verify spatial pixel telemetry genuinely saw Dark Theme + Gold/Yellow (NOT monochrome black & NO fake footer!)
    expect(result.images[0].visualMetrics.theme).toBe('Dark Theme');
    expect(result.images[0].visualMetrics.dominantColors.join(' ')).toMatch(/Gold|Yellow/i);
    expect(result.images[0].layoutZones.hasFooterBar).toBe(false);
  });

  it('TEST B & C: UI/UX review is image-specific and unrelated website gives distinct non-HUSSH response', async () => {
    jest.spyOn(axios, 'post').mockRejectedValue(Object.assign(new Error('429'), { response: { status: 429, data: { error: { code: 'credit_balance_exhausted' } } } }));

    // Test B: UI/UX review on HUSSH
    const uiReviewRes = await visionAgent.analyzeImage(
      { userRequest: 'Review this UI design and suggest improvements.' },
      [{ name: 'hussh_home.png', type: 'image/png', buffer: husshScreenshotPng }]
    );
    expect(uiReviewRes.intentType).toBe('UI_DESIGN_REVIEW');
    expect(uiReviewRes.formattedAnswer).toContain('Dark Theme');
    expect(uiReviewRes.formattedAnswer).toMatch(/HUSSH|Private Data Vault|Early Access/i);
    expect(uiReviewRes.formattedAnswer).toMatch(/mobile breakpoint|responsive/i);
    expect(uiReviewRes.formattedAnswer).not.toMatch(/glowing neon magenta|animated radial gradient arches|TRY IT NOW/i);

    // Test C: Unrelated Light Blue SaaS website
    const northstarRes = await visionAgent.analyzeImage(
      { userRequest: 'Tell me what this image is about.' },
      [{ name: 'northstar.png', type: 'image/png', buffer: unrelatedWebsitePng }]
    );
    expect(northstarRes.formattedAnswer).toContain('Light Theme');
    expect(northstarRes.formattedAnswer).not.toContain('HUSSH');
    expect(northstarRes.formattedAnswer).not.toContain('TRY IT NOW');
    expect(northstarRes.formattedAnswer).not.toEqual(uiReviewRes.formattedAnswer);
  });

  it('TEST D: Textless photograph does NOT trigger website UI template and reports uncertainty honestly without live VLM', async () => {
    jest.spyOn(axios, 'post').mockRejectedValue(new Error('429'));

    const photoRes = await visionAgent.analyzeImage(
      { userRequest: 'What objects and subjects are visible in this photograph?' },
      [{ name: 'landscape_photo.jpg', type: 'image/jpeg', buffer: photoNoTextJpg }]
    );

    expect(photoRes.intentType).toBe('OBJECT_IDENTIFICATION');
    expect(photoRes.formattedAnswer).not.toMatch(/Digital screen display|website interface|Reticle|TRY IT NOW|LOG IN|SIGN UP/i);
    expect(photoRes.formattedAnswer).toMatch(/Uncertainty Notice|multimodal vision model|Blue|Green/i);
  });

  it('TEST E: Chart interpretation reads visible categories without fabricating exact unreported values', async () => {
    jest.spyOn(axios, 'post').mockRejectedValue(new Error('429'));

    const chartRes = await visionAgent.analyzeImage(
      { userRequest: 'Explain the trends in this chart.' },
      [{ name: 'users_chart.png', type: 'image/png', buffer: chartPng }]
    );

    expect(chartRes.intentType).toBe('CHART_OR_GRAPH_INTERPRETATION');
    expect(chartRes.formattedAnswer).toMatch(/Monthly Active Users|Jan|Feb|Mar|Apr/i);
    expect(chartRes.formattedAnswer).toMatch(/Uncertainty Notice|multimodal vision model/i);
  });

  it('TEST F: Architecture diagram explanation reads actual boxes without generic DOERA template', async () => {
    jest.spyOn(axios, 'post').mockRejectedValue(new Error('429'));

    const diagRes = await visionAgent.analyzeImage(
      { userRequest: 'Explain this architecture diagram.' },
      [{ name: 'system_arch.png', type: 'image/png', buffer: architectureDiagramPng }]
    );

    expect(diagRes.intentType).toBe('ARCHITECTURE_DIAGRAM_ANALYSIS');
    expect(diagRes.formattedAnswer).toMatch(/Web Client|API Server|PostgreSQL/i);
    expect(diagRes.formattedAnswer).not.toMatch(/Interactive Reticle|BOOK A DEMO/i);
  });

  it('TEST G: Multi-turn follow-up uses active image context and switches cleanly when Image B is uploaded', async () => {
    jest.spyOn(axios, 'post').mockRejectedValue(new Error('429'));
    const userId = new mongoose.Types.ObjectId();

    const conv = await Conversation.create({ userId, title: 'Vision Multi-Turn' });

    // Turn 1: Upload Image A (HUSSH)
    const turn1Res = await visionAgent.analyzeImage(
      { userRequest: 'Tell me what this image is about.' },
      [{ name: 'hussh_home.png', type: 'image/png', buffer: husshScreenshotPng }]
    );
    await conversationContextEngine.updateConversationContext({
      conversationId: conv._id,
      category: 'IMAGE_ANALYSIS',
      visionAnalysis: turn1Res,
      userMessage: 'Tell me what this image is about.',
      aiResponse: turn1Res.formattedAnswer,
    });
    conv.uploadedFiles.push({ name: 'hussh_home.png', type: 'image/png', size: husshScreenshotPng.length });
    await conv.save();
    await Message.create({ conversationId: conv._id, userId, sender: 'user', content: 'Tell me what this image is about.' });

    // Follow-up without re-uploading -> must detect IMAGE_INSPECTION
    const followUpCtx = await conversationContextEngine.resolveConversationContext({
      conversationId: conv._id,
      userId,
      message: 'What improvements would you suggest?',
      incomingAttachments: [],
    });
    expect(followUpCtx.isFollowUp).toBe(true);
    expect(followUpCtx.followUpType).toBe('IMAGE_INSPECTION');
    expect(followUpCtx.resolvedCategory).toBe('IMAGE_ANALYSIS');

    // Now upload Image B (Northstar Light SaaS) in same chat -> MUST NOT be tagged as stale Image A follow-up, MUST focus on Image B!
    const imageBCtx = await conversationContextEngine.resolveConversationContext({
      conversationId: conv._id,
      userId,
      message: 'What is this image about?',
      incomingAttachments: [{ name: 'northstar.png', type: 'image/png', size: unrelatedWebsitePng.length, buffer: unrelatedWebsitePng }],
    });
    expect(imageBCtx.followUpType).not.toBe('IMAGE_INSPECTION');

    // Also verify visionAgent picks latest image (Image B) on follow-up when [Image A, Image B] exist in history
    const followAfterB = await visionAgent.analyzeImage(
      { userRequest: 'What improvements would you suggest?' },
      [
        { name: 'hussh_home.png', type: 'image/png', buffer: husshScreenshotPng },
        { name: 'northstar.png', type: 'image/png', buffer: unrelatedWebsitePng },
      ]
    );
    expect(followAfterB.imageCount).toBe(1);
    expect(followAfterB.images[0].filename).toBe('northstar.png');
    expect(followAfterB.formattedAnswer).toContain('Light Theme');
    expect(followAfterB.formattedAnswer).not.toContain('HUSSH');
  });

  it('TEST H & Artifact Hygiene: Ambiguous low-res image states uncertainty and response sanitizer removes svg/MSN artifacts', async () => {
    jest.spyOn(axios, 'post').mockRejectedValue(new Error('429'));

    const blurryRes = await visionAgent.analyzeImage(
      { userRequest: 'What is this image showing?' },
      [{ name: 'blurry.png', type: 'image/png', buffer: blurryAmbiguousPng }]
    );
    expect(blurryRes.formattedAnswer).toMatch(/Uncertainty Notice|cannot be completed accurately|No legible OCR text/i);
    expect(blurryRes.formattedAnswer).not.toMatch(/TRY IT NOW|BOOK A DEMO|LOG IN|SIGN UP/i);

    const dirty = `## Heading A\n\n### Empty Subsection\n\n## Heading B\nValid content\nsvgUpdate\nsvgTask completed\nsvg\nMSN-ABC123-XYZ9\n<svg><path d="M0 0"/></svg>`;
    const clean = sanitizeVisionMarkdownOutput(dirty, 'What is this image showing?');
    expect(clean).not.toContain('### Empty Subsection');
    expect(clean).not.toContain('## Heading A');
    expect(clean).not.toContain('svgUpdate');
    expect(clean).not.toContain('svgTask completed');
    expect(clean).not.toContain('<svg');
    expect(clean).not.toContain('MSN-ABC123-XYZ9');
    expect(clean).toContain('## Heading B');
    expect(clean).toContain('Valid content');

    const intentCheck = await universalIntentService.understandRequest('What is this?', [
      { name: 'photo.png', type: 'image/png' },
    ]);
    expect(intentCheck.isActionTask).toBe(true);
    expect(intentCheck.primaryCategory).toBe('IMAGE_ANALYSIS');
    expect(intentCheck.requiredAgents).toContain('Vision');

    const rendered = buildUniversalResponse({
      category: 'IMAGE_ANALYSIS',
      userRequest: 'Tell me what this image is about.',
      discoveredData: {
        visionFormattedAnswer: 'Clean observation.\nsvgUpdate\nMSN-1234-ABCD',
      },
    });
    expect(rendered).toBe('Clean observation.');
  });

  it('TEST I: Provider routing (Groq <-> OpenAI), text-only model rejection, transient retry & non-Gemini failure status', async () => {
    // 1. ModelManager vision route respects preferredProvider, excludes text-only models & unconfigured Gemini
    const textOnlyGroqRoute = modelManager.selectVisionModelRoute({
      preferredProvider: 'groq',
      availableProviders: { groq: true, openai: true, gemini: false },
      groqVisionModels: [], // Groq key hosts text-only models
    });
    expect(textOnlyGroqRoute.primaryProvider).toBe('openai');
    expect(textOnlyGroqRoute.primary).toBe('gpt-4o');
    expect(textOnlyGroqRoute.candidates.some((c) => c.provider === 'gemini')).toBe(false);
    expect(modelManager.isVisionCapableModel('openai/gpt-oss-120b')).toBe(false);
    expect(modelManager.isVisionCapableModel('openai/gpt-oss-20b')).toBe(false);
    expect(modelManager.isVisionCapableModel('qwen/qwen3.8-27b')).toBe(true);
    // Regular text routing & getAvailableModels remain unaffected
    expect(typeof modelManager.getDefaultModel()).toBe('string');
    expect(modelManager.selectModelRoute({ estimatedTokens: 500, category: 'GENERAL' }).tier).toBeDefined();

    // 2. Groq /models returns text-only models ONLY -> must NOT call Groq chat/completions; fails over to OpenAI gpt-4o
    const origGroqKey = config.groqApiKey;
    const origOpenaiKey = config.openaiApiKey;
    const origOpenaiKeys = config.openaiApiKeys;
    const origPref = config.llmProvider;
    const origGeminiKey = config.geminiApiKey;
    const origGeminiKeys = config.geminiApiKeys;

    try {
      config.groqApiKey = 'gsk_test_mock';
      config.openaiApiKey = 'sk-test-mock';
      config.openaiApiKeys = ['sk-test-mock'];
      config.llmProvider = 'groq';
      config.geminiApiKey = '';
      config.geminiApiKeys = [];

      const getSpy = jest.spyOn(axios, 'get').mockResolvedValue({
        data: {
          data: [
            { id: 'openai/gpt-oss-120b', input_modalities: ['text'], active: true },
            { id: 'openai/gpt-oss-20b', input_modalities: ['text'], active: true },
          ],
        },
      });
      const postSpy = jest.spyOn(axios, 'post').mockResolvedValue({
        data: {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  formattedAnswer: 'OpenAI Vision inspected Northstar Cloud hero cleanly.',
                  summary: 'Northstar Cloud FinOps portal screenshot.',
                  detectedType: 'WEBSITE_UI',
                }),
              },
            },
          ],
        },
      });

      const failoverRes = await visionAgent.analyzeImage(
        { userRequest: 'Tell me what this image is about.' },
        [{ name: 'northstar.png', type: 'image/png', buffer: unrelatedWebsitePng }]
      );
      expect(getSpy).toHaveBeenCalled();
      // Only OpenAI endpoint should have been called with gpt-4o, NEVER Groq text-only models
      expect(postSpy.mock.calls.every(([url]) => url.includes('api.openai.com'))).toBe(true);
      expect(postSpy.mock.calls[0][1].model).toBe('gpt-4o');
      expect(failoverRes.status).toBe('completed');
      expect(failoverRes.visionProviderFailed).toBe(false);
      expect(failoverRes.formattedAnswer).toContain('Northstar Cloud');

      // 3. Groq /models lists qwen/qwen3.8-27b with image modality + OpenAI is preferred & quota-exhausted -> fails over immediately to Groq Vision
      getSpy.mockResolvedValue({
        data: {
          data: [
            { id: 'openai/gpt-oss-120b', input_modalities: ['text'], active: true },
            { id: 'qwen/qwen3.8-27b', input_modalities: ['text', 'image'], active: true },
          ],
        },
      });
      config.llmProvider = 'openai';
      let callCount = 0;
      postSpy.mockImplementation(async (url, body) => {
        callCount += 1;
        if (url.includes('api.openai.com')) {
          const err = new Error('Credit balance exhausted');
          err.response = { status: 429, data: { error: { code: 'credit_balance_exhausted', message: 'You have no credits remaining.' } } };
          throw err;
        }
        expect(url).toContain('api.groq.com');
        expect(body.model).toBe('qwen/qwen3.8-27b');
        return {
          data: {
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    formattedAnswer: 'Groq Vision Qwen 3.8 accurately read the chart.',
                    summary: 'Monthly Active Users rising Jan to Apr.',
                    detectedType: 'CHART_GRAPH',
                  }),
                },
              },
            ],
          },
        };
      });

      const openaiQuotaFailover = await visionAgent.analyzeImage(
        { userRequest: 'Explain the trends in this chart.' },
        [{ name: 'users_chart.png', type: 'image/png', buffer: chartPng }]
      );
      expect(callCount).toBe(2); // 1 OpenAI quota_error (no wasted retry!) + 1 Groq Vision success
      expect(openaiQuotaFailover.status).toBe('completed');
      expect(openaiQuotaFailover.images[0].visionProvider).toBe('Groq');
      expect(openaiQuotaFailover.images[0].visionModel).toBe('qwen/qwen3.8-27b');

      // 4. All OpenAI + Groq providers fail -> honest failure state & NO Gemini not configured message
      postSpy.mockImplementation(async () => {
        const err = new Error('Unauthorized key');
        err.response = { status: 401, data: { error: { code: 'invalid_api_key', message: 'Invalid API key provided' } } };
        throw err;
      });
      const totalFailureRes = await visionAgent.analyzeImage(
        { userRequest: 'What objects are visible?' },
        [{ name: 'photo.jpg', type: 'image/jpeg', buffer: photoNoTextJpg }]
      );
      expect(totalFailureRes.status).toBe('failed');
      expect(totalFailureRes.visionProviderFailed).toBe(true);
      expect(totalFailureRes.formattedAnswer).toMatch(/Visual Analysis Unavailable|Limited OCR & Pixel Fallback/i);
      expect(totalFailureRes.formattedAnswer).not.toMatch(/Gemini:\s*API key not configured/i);
    } finally {
      config.groqApiKey = origGroqKey;
      config.openaiApiKey = origOpenaiKey;
      config.openaiApiKeys = origOpenaiKeys;
      config.llmProvider = origPref;
      config.geminiApiKey = origGeminiKey;
      config.geminiApiKeys = origGeminiKeys;
    }
  }, 45000);

  it('TEST J (LIVE Groq Vision): Actual real-world HUSSH screenshot end-to-end visual verification', async () => {
    const husshRealPath = 'C:\\Users\\JAIWANT KARRUN.S.A\\Pictures\\Screenshots\\Screenshot 2026-11-26 141513.png';
    if (!config.groqApiKey || !fs.existsSync(husshRealPath)) {
      return;
    }
    const buf = fs.readFileSync(husshRealPath);
    const liveRes = await visionAgent.analyzeImage(
      { userRequest: 'Tell me what this image is about.' },
      [{ name: 'Screenshot 2026-11-26 141513.png', type: 'image/png', buffer: buf }]
    );

    expect(liveRes.status).toBe('completed');
    expect(liveRes.visionProviderFailed).toBe(false);
    expect(liveRes.images[0].visionProvider).toBe('Groq');
    expect(liveRes.images[0].visionModel).toBe('qwen/qwen3.8-27b');
    expect(liveRes.formattedAnswer).toMatch(/hussh|supercomputing|agent one/i);
    expect(liveRes.formattedAnswer).not.toMatch(/Gemini:\s*API key not configured/i);
    expect(liveRes.formattedAnswer).not.toMatch(/glowing neon magenta|Interactive Reticle/i);
  }, 45000);

  it('TEST K: Cross-environment follow-up recovers images via FileMetadata inlineBase64 & handles unrecoverable remote storage cleanly', async () => {
    const userId = new mongoose.Types.ObjectId();
    const conv = await Conversation.create({ userId, title: 'Cross Env Vision Recovery' });

    // 1. Simulate fresh upload saved on disk + FileMetadata inlineBase64
    const saved = await (await import('../src/services/fileStorageService.js')).default.saveAttachment({
      userId,
      conversationId: conv._id,
      attachment: {
        name: 'hussh_home.png',
        type: 'image/png',
        size: husshScreenshotPng.length,
        dataUrl: `data:image/png;base64,${husshScreenshotPng.toString('base64')}`,
      },
    });
    expect(saved.fileId).toBeTruthy();

    // Remove the disk file & rewrite storagePath to an unavailable /opt/render path -> MongoDB inlineBase64 must recover it!
    const fsPromises = await import('fs/promises');
    await fsPromises.unlink(saved.storagePath);
    const deadRenderPath = `/opt/render/project/src/backend/uploads/${userId}/${conv._id}/1796389258401-hussh_home.png`;
    conv.uploadedFiles = [{ fileId: saved.fileId, name: 'hussh_home.png', type: 'image/png', size: saved.size, storagePath: deadRenderPath }];
    await conv.save();

    const recoveredCtx = await conversationContextEngine.resolveConversationContext({
      conversationId: conv._id,
      userId,
      message: 'what is the image about?',
      incomingAttachments: [],
    });
    expect(recoveredCtx.effectiveAttachments.length).toBe(1);
    expect(Buffer.isBuffer(recoveredCtx.effectiveAttachments[0].buffer)).toBe(true);
    expect(recoveredCtx.effectiveAttachments[0].buffer.length).toBe(husshScreenshotPng.length);

    // 2. If an older pre-fix conversation has dead storagePath & no inline data anywhere -> clear "Image Re-upload Required" instead of invalid format error
    const legacyRes = await visionAgent.analyzeImage(
      { userRequest: 'what is the image about?' },
      [{ name: 'Screenshot 2026-11-26 141513.png', type: 'image/png', storagePath: deadRenderPath, fileId: new mongoose.Types.ObjectId().toString(), buffer: null }]
    );
    expect(legacyRes.status).toBe('failed');
    expect(legacyRes.visionProviderFailed).toBe(true);
    expect(legacyRes.formattedAnswer).toContain('Image Re-upload Required');
    expect(legacyRes.formattedAnswer).not.toContain('Please upload a valid PNG');
  }, 30000);
});
