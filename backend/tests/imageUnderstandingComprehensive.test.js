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

  it('TEST A: HUSSH website screenshot runs deterministically via CV & OCR without calling any external VLM HTTP API', async () => {
    const postSpy = jest.spyOn(axios, 'post');
    const result = await visionAgent.analyzeImage(
      { userRequest: 'Tell me what this image is about.' },
      [{ name: 'hussh_home.png', type: 'image/png', buffer: husshScreenshotPng }]
    );

    expect(postSpy).not.toHaveBeenCalled();
    expect(result.status).toBe('completed');
    expect(result.visionProviderFailed).toBe(false);
    expect(result.images[0].visionProvider).toBe('DOERA-Deterministic-CV');
    expect(result.intentType).toBe('GENERAL_IMAGE_DESCRIPTION');
    expect(result.formattedAnswer).toContain('HUSSH');
    expect(result.formattedAnswer).toContain('Private Data Vault');
    expect(result.formattedAnswer).not.toMatch(/footer|TRY IT NOW|BOOK A DEMO|LOG IN|Interactive Reticle/i);

    // Verify spatial pixel telemetry genuinely saw Dark Theme + Gold/Yellow (NOT monochrome black & NO fake footer!)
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
    expect(chartRes.formattedAnswer).toMatch(/Verification Note|verify exact unprinted/i);
    expect(chartRes.formattedAnswer).toMatch(/right half|upward/i);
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

  it('TEST I: Deterministic engine routing excludes legacy AI models & performs zero external HTTP calls', async () => {
    const nativeRoute = modelManager.selectVisionModelRoute();
    expect(nativeRoute.primaryProvider).toBe('doera-native');
    expect(nativeRoute.primary).toBe('doera-deterministic-v1');
    expect(modelManager.isVisionCapableModel('doera-deterministic-v1')).toBe(true);
    expect(modelManager.isVisionCapableModel('openai/gpt-oss-120b')).toBe(false);
    expect(modelManager.isVisionCapableModel('gpt-4o')).toBe(false);
    expect(typeof modelManager.getDefaultModel()).toBe('string');
    expect(modelManager.selectModelRoute({ tokenEstimate: 500, taskType: 'general' }).tier).toBeDefined();

    const getSpy = jest.spyOn(axios, 'get');
    const postSpy = jest.spyOn(axios, 'post');

    const northstarRes = await visionAgent.analyzeImage(
      { userRequest: 'Tell me what this image is about.' },
      [{ name: 'northstar.png', type: 'image/png', buffer: unrelatedWebsitePng }]
    );
    expect(getSpy).not.toHaveBeenCalled();
    expect(postSpy).not.toHaveBeenCalled();
    expect(northstarRes.status).toBe('completed');
    expect(northstarRes.visionProviderFailed).toBe(false);
    expect(northstarRes.images[0].visionProvider).toBe('DOERA-Deterministic-CV');
    expect(northstarRes.formattedAnswer).toContain('Northstar Cloud');

    const photoRes = await visionAgent.analyzeImage(
      { userRequest: 'What objects are visible?' },
      [{ name: 'photo.jpg', type: 'image/jpeg', buffer: photoNoTextJpg }]
    );
    expect(photoRes.status).toBe('completed');
    expect(photoRes.visionProviderFailed).toBe(false);
    expect(photoRes.formattedAnswer).toMatch(/Measured Visual Telemetry|semantic object/i);
    expect(photoRes.formattedAnswer).not.toMatch(/API key not configured/i);
  }, 45000);

  it('TEST J: Deterministic HUSSH screenshot analysis without any AI API keys', async () => {
    const husshRealPath = 'C:\\Users\\JAIWANT KARRUN.S.A\\Pictures\\Screenshots\\Screenshot 2026-11-26 141513.png';
    if (!fs.existsSync(husshRealPath)) {
      return;
    }
    const buf = fs.readFileSync(husshRealPath);
    const liveRes = await visionAgent.analyzeImage(
      { userRequest: 'Tell me what this image is about.' },
      [{ name: 'Screenshot 2026-11-26 141513.png', type: 'image/png', buffer: buf }]
    );

    expect(liveRes.status).toBe('completed');
    expect(liveRes.visionProviderFailed).toBe(false);
    expect(liveRes.images[0].visionProvider).toBe('DOERA-Deterministic-CV');
    expect(liveRes.formattedAnswer).toMatch(/hussh|data|hardware|privacy/i);
    expect(liveRes.formattedAnswer).not.toMatch(/API key not configured/i);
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
