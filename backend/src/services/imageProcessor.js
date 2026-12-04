import sharp from 'sharp';
import { logger } from '../utils/logger.js';

// Optimize libvips native memory for low-memory micro-containers (Render 512MB RAM)
try {
  sharp.cache(false);
  sharp.concurrency(1);
} catch (_) {}

const MAX_IMAGE_SIZE = 25 * 1024 * 1024; // 25MB Security Limit
const SUPPORTED_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg']);
const SUPPORTED_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
]);

const FORMAT_TO_MIME = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};

function rgbToRelativeLuminance(r, g, b) {
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function wcagContrastRatio(c1, c2) {
  const l1 = rgbToRelativeLuminance(c1.r, c1.g, c1.b);
  const l2 = rgbToRelativeLuminance(c2.r, c2.g, c2.b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function classifyPixelHue(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;

  if (delta < 24 || (max > 0 && delta / max < 0.16)) {
    if (lum < 32) return 'Deep Black (#000-#202020)';
    if (lum < 75) return 'Dark Charcoal / Slate';
    if (lum < 175) return 'Neutral Gray';
    if (lum < 232) return 'Light Gray / Off-White';
    return 'Crisp White';
  }

  let hue = 0;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  hue = Math.round(hue * 60);
  if (hue < 0) hue += 360;

  if (hue >= 340 || hue < 15) return lum < 68 ? 'Dark Maroon / Crimson' : (lum < 120 ? 'Deep Red / Crimson' : 'Red / Coral');
  if (hue >= 15 && hue < 38) return lum < 75 ? 'Dark Bronze / Brown' : 'Orange / Amber';
  if (hue >= 38 && hue < 65) return lum < 110 ? 'Olive / Dark Gold' : (lum < 175 ? 'Gold / Warm Yellow' : 'Bright Yellow / Gold');
  if (hue >= 65 && hue < 160) return lum < 75 ? 'Deep Forest Green' : 'Green / Emerald';
  if (hue >= 160 && hue < 200) return lum < 75 ? 'Deep Teal' : 'Cyan / Teal';
  if (hue >= 200 && hue < 255) return lum < 75 ? 'Deep Navy / Dark Blue' : 'Blue / Sky';
  if (hue >= 255 && hue < 295) return lum < 68 ? 'Dark Violet / Aubergine' : 'Purple / Violet';
  return lum < 68 ? 'Dark Plum / Deep Magenta' : 'Pink / Magenta';
}

function toHex(r, g, b) {
  const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

class ImageProcessor {
  /**
   * Genuine Pixel & Visual Telemetry Extraction Engine
   * Validates image format, size, and integrity.
   * Extracts dimensions, color palette, theme, spatial zones, and OCR text.
   */
  async processImage({
    filename = 'image.png',
    mimeType = 'image/png',
    base64Content = null,
    buffer = null,
    size = 0,
    rawText = '',
  }) {
    const ext = (filename.split('.').pop() || 'png').toLowerCase();

    // 1. Validation: MIME & Extension Check
    const isExtensionSupported = SUPPORTED_EXTENSIONS.has(ext);
    const isMimeSupported = SUPPORTED_MIMES.has(mimeType.toLowerCase()) || mimeType.startsWith('image/');

    if (!isExtensionSupported && !isMimeSupported) {
      throw new Error(`Unsupported image format: ".${ext}" (${mimeType}). Supported formats: PNG, JPG, JPEG, WEBP.`);
    }

    // 2. Buffer Resolution
    let imgBuffer = buffer;
    if (!imgBuffer) {
      if (base64Content) {
        // Strip data URL scheme if present (e.g., data:image/png;base64,...)
        const cleanBase64 = base64Content.includes(',')
          ? base64Content.split(',')[1]
          : base64Content;
        imgBuffer = Buffer.from(cleanBase64, 'base64');
      } else if (rawText) {
        imgBuffer = Buffer.from(rawText, 'utf8');
      }
    }

    if (!imgBuffer || imgBuffer.length === 0) {
      throw new Error(`Empty image payload received for "${filename}".`);
    }

    // 3. Validation: Size Enforcement (25MB Limit)
    const effectiveSize = size || imgBuffer.length;
    if (effectiveSize > MAX_IMAGE_SIZE) {
      throw new Error(
        `Image "${filename}" size (${(effectiveSize / (1024 * 1024)).toFixed(1)}MB) exceeds maximum allowable 25MB limit.`
      );
    }

    // 4. File Integrity & Metadata Inspection via Sharp
    let sharpInstance;
    let metadata;
    try {
      sharpInstance = sharp(imgBuffer);
      metadata = await sharpInstance.metadata();
    } catch (err) {
      throw new Error(`Corrupted or invalid image file "${filename}": ${err.message}`);
    }

    if (!metadata || !metadata.width || !metadata.height) {
      throw new Error(`Failed to decode visual dimensions for "${filename}". Invalid image structure.`);
    }

    const width = metadata.width;
    const height = metadata.height;
    const aspectRatio = (width / height).toFixed(2);
    const orientation = width > height ? 'Landscape' : (width < height ? 'Portrait' : 'Square');

    // 5. Pixel Statistics, Quantized Spatial Color Clustering & Contrast Telemetry
    let stats = null;
    let luminance = 128;
    let theme = 'Dark Theme';
    let dominantColorHues = [];
    let sampledPalette = [];
    let contrastIndex = 50;
    let sampledContrastEstimate = null;
    let isMonochrome = false;

    try {
      stats = await sharpInstance.stats();
      if (stats.channels && stats.channels.length >= 3) {
        const rMean = stats.channels[0].mean || 0;
        const gMean = stats.channels[1].mean || 0;
        const bMean = stats.channels[2].mean || 0;

        luminance = Math.round(0.299 * rMean + 0.587 * gMean + 0.114 * bMean);
        theme = luminance < 128 ? 'Dark Theme' : 'Light Theme';

        const rStdev = stats.channels[0].stdev || 0;
        const gStdev = stats.channels[1].stdev || 0;
        const bStdev = stats.channels[2].stdev || 0;
        contrastIndex = Math.round((rStdev + gStdev + bStdev) / 3);
      }

      const colorAudit = await this.extractSampledColorPalette(imgBuffer);
      sampledPalette = colorAudit.palette;
      dominantColorHues = colorAudit.hueLabels;
      isMonochrome = colorAudit.isMonochrome;
      sampledContrastEstimate = colorAudit.contrastEstimate;
    } catch (statErr) {
      logger.warn(`[ImageProcessor] Sharp stats failed for ${filename}:`, statErr.message);
    }

    // 6. OCR Text Extraction with Spatial Bounding Boxes & Reading Order
    const ocrResult = await this.runOCR(imgBuffer, filename, width, height, luminance);

    // 7. Spatial Layout Zone Analysis (grounded in pixel geometry + bottom/top OCR evidence)
    const layoutZones = await this.analyzeLayoutZones(imgBuffer, width, height, luminance, ocrResult.spatialLines || []);

    // 7b. Classical Computer Vision Metrics (Sobel edge density, sharpness, chart bar column heights)
    const cvMetrics = await this.extractClassicalCvMetrics(imgBuffer, width, height, theme);

    // 8. Heuristic Visual Category Classification
    const detectedType = this.classifyVisualType({
      ocrText: ocrResult.text,
      width,
      height,
      aspectRatio,
      layoutZones,
      theme,
      isMonochrome,
    });

    const detectedFmt = String(metadata.format || ext || 'png').toLowerCase();
    const canonicalMime = FORMAT_TO_MIME[detectedFmt] || mimeType || 'image/png';
    const base64Encoded = imgBuffer.toString('base64');
    const dataUrl = `data:${canonicalMime};base64,${base64Encoded}`;

    return {
      filename,
      fileType: 'IMAGE',
      format: detectedFmt.toUpperCase(),
      mimeType: canonicalMime,
      size: effectiveSize,
      dimensions: {
        width,
        height,
        aspectRatio,
        orientation,
      },
      visualMetrics: {
        luminance,
        theme,
        contrastIndex,
        isMonochrome,
        dominantColors: dominantColorHues,
        sampledPalette,
        estimatedWcagContrast: sampledContrastEstimate || (contrastIndex > 45 ? 'Estimated adequate (> 4.5:1 between main clusters)' : 'Borderline / Low contrast variance'),
      },
      layoutZones,
      cvMetrics,
      detectedType,
      ocr: {
        hasText: ocrResult.text.length > 3,
        text: ocrResult.text,
        wordsCount: ocrResult.text ? ocrResult.text.split(/\s+/).filter(Boolean).length : 0,
        confidence: ocrResult.confidence,
        lines: ocrResult.lines || [],
        spatialLines: ocrResult.spatialLines || [],
      },
      base64: base64Encoded,
      dataUrl,
      limitations: [],
    };
  }

  /**
   * Samples a 128x128 RGB grid to extract actual dominant + distinct accent colors
   * (so dark backgrounds do not erase gold/yellow/bright UI accents).
   */
  async extractSampledColorPalette(imgBuffer) {
    try {
      const { data, info } = await sharp(imgBuffer)
        .removeAlpha()
        .resize(128, 128, { fit: 'inside' })
        .raw()
        .toBuffer({ resolveWithObject: true });

      const totalPixels = info.width * info.height;
      const buckets = new Map();
      const hueCounts = new Map();
      let chromaticPixels = 0;

      for (let i = 0; i < data.length; i += 3) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const qr = (r >> 5) << 5;
        const qg = (g >> 5) << 5;
        const qb = (b >> 5) << 5;
        const key = `${qr},${qg},${qb}`;
        const existing = buckets.get(key) || { count: 0, rSum: 0, gSum: 0, bSum: 0 };
        existing.count += 1;
        existing.rSum += r;
        existing.gSum += g;
        existing.bSum += b;
        buckets.set(key, existing);

        const hueLabel = classifyPixelHue(r, g, b);
        hueCounts.set(hueLabel, (hueCounts.get(hueLabel) || 0) + 1);
        if (Math.max(r, g, b) - Math.min(r, g, b) >= 30) {
          chromaticPixels += 1;
        }
      }

      const sortedClusters = [...buckets.values()]
        .sort((a, b) => b.count - a.count)
        .slice(0, 6)
        .map((c) => {
          const r = c.rSum / c.count;
          const g = c.gSum / c.count;
          const b = c.bSum / c.count;
          return {
            hex: toHex(r, g, b),
            label: classifyPixelHue(r, g, b),
            pct: Math.max(1, Math.round((c.count / totalPixels) * 100)),
            r,
            g,
            b,
          };
        });

      const significantHues = [...hueCounts.entries()]
        .filter(([, count]) => count / totalPixels >= 0.015)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([label]) => label);

      let contrastEstimate = null;
      if (sortedClusters.length >= 2) {
        const bg = sortedClusters[0];
        let bestFg = sortedClusters[1];
        let bestRatio = wcagContrastRatio(bg, bestFg);
        for (let k = 2; k < sortedClusters.length; k += 1) {
          const ratio = wcagContrastRatio(bg, sortedClusters[k]);
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestFg = sortedClusters[k];
          }
        }
        contrastEstimate = `Estimated ~${bestRatio.toFixed(1)}:1 (${bg.hex} vs ${bestFg.hex} sampled clusters)`;
      }

      return {
        palette: sortedClusters.map(({ hex, label, pct }) => ({ hex, label, percentage: pct })),
        hueLabels: significantHues.length > 0 ? significantHues : ['Balanced Multi-Tone'],
        isMonochrome: chromaticPixels / totalPixels < 0.025,
        contrastEstimate,
      };
    } catch (_) {
      return {
        palette: [],
        hueLabels: ['Undetermined'],
        isMonochrome: false,
        contrastEstimate: null,
      };
    }
  }

  /**
   * Analyze layout zones: Header, Body, Sidebar, Footer
   * Avoids falsely asserting footers from simple bottom illustrations/vignettes.
   */
  async analyzeLayoutZones(imgBuffer, width, height, baseLuminance, spatialLines = []) {
    const zones = {
      hasHeaderBar: false,
      headerLuminance: null,
      hasFooterBar: false,
      footerLuminance: null,
      hasSidebar: false,
      sidebarLuminance: null,
      layoutStructure: 'Visual Canvas',
    };

    try {
      // 1. Header Region (Top 10%)
      const headerH = Math.max(10, Math.round(height * 0.10));
      const headerBuf = await sharp(imgBuffer)
        .extract({ left: 0, top: 0, width, height: headerH })
        .toBuffer();
      const headerStats = await sharp(headerBuf).stats();

      if (headerStats.channels && headerStats.channels.length >= 3) {
        const hLum = Math.round(
          0.299 * headerStats.channels[0].mean +
          0.587 * headerStats.channels[1].mean +
          0.114 * headerStats.channels[2].mean
        );
        zones.headerLuminance = hLum;
        const hasTopText = spatialLines.some((l) => l.yPct <= 0.16);
        zones.hasHeaderBar = Math.abs(hLum - baseLuminance) >= 6 || (hasTopText && spatialLines.some((l) => l.yPct <= 0.12 && l.xPct >= 0.45));
      }

      // 2. Sidebar Region (Left 20% on landscape images)
      if (width > height) {
        const sidebarW = Math.max(10, Math.round(width * 0.20));
        const sidebarBuf = await sharp(imgBuffer)
          .extract({ left: 0, top: 0, width: sidebarW, height })
          .toBuffer();
        const sidebarStats = await sharp(sidebarBuf).stats();

        if (sidebarStats.channels && sidebarStats.channels.length >= 3) {
          const sLum = Math.round(
            0.299 * sidebarStats.channels[0].mean +
            0.587 * sidebarStats.channels[1].mean +
            0.114 * sidebarStats.channels[2].mean
          );
          zones.sidebarLuminance = sLum;
          zones.hasSidebar = Math.abs(sLum - baseLuminance) >= 12;
        }
      }

      // 3. Footer Region (Bottom 10%): Require BOTH distinct uniform bar contrast AND real footer keywords/text
      const footerH = Math.max(10, Math.round(height * 0.10));
      const footerTop = height - footerH;
      const footerBuf = await sharp(imgBuffer)
        .extract({ left: 0, top: footerTop, width, height: footerH })
        .toBuffer();
      const footerStats = await sharp(footerBuf).stats();

      if (footerStats.channels && footerStats.channels.length >= 3) {
        const fLum = Math.round(
          0.299 * footerStats.channels[0].mean +
          0.587 * footerStats.channels[1].mean +
          0.114 * footerStats.channels[2].mean
        );
        zones.footerLuminance = fLum;
        const bottomLines = spatialLines.filter((l) => l.yPct >= 0.88);
        const hasFooterCopy = bottomLines.some((l) => /(copyright|©|privacy|terms|contact|all rights|links|legal)/i.test(l.text));
        zones.hasFooterBar = hasFooterCopy || (Math.abs(fLum - baseLuminance) >= 14 && bottomLines.length >= 2);
      }

      if (zones.hasHeaderBar && zones.hasSidebar) {
        zones.layoutStructure = 'Application Dashboard (Header + Sidebar + Canvas)';
      } else if (zones.hasHeaderBar) {
        zones.layoutStructure = 'Website / Screen Layout (Top Header + Main Content)';
      } else if (zones.hasSidebar) {
        zones.layoutStructure = 'Sidebar Navigation Workspace';
      }
    } catch (err) {
      logger.warn('[ImageProcessor] Zone extraction notice:', err.message);
    }

    return zones;
  }

  /**
   * Run OCR via Tesseract with spatial bounding boxes and reading order.
   * Enhances dark-mode / low-word images using normalized upscaled grayscale (+ negation when dark).
   */
  async runOCR(buffer, filename, width = 1000, height = 1000, luminance = 128) {
    if (!buffer || buffer.length === 0) return { text: '', confidence: 0, lines: [], spatialLines: [] };

    const flattenLines = (data) => {
      if (!data) return [];
      if (Array.isArray(data.lines) && data.lines.length > 0) return data.lines;
      if (Array.isArray(data.blocks)) {
        const collected = [];
        for (const block of data.blocks) {
          for (const para of block.paragraphs || []) {
            for (const line of para.lines || []) {
              collected.push(line);
            }
          }
        }
        return collected;
      }
      return [];
    };

    try {
      const { createWorker } = await import('tesseract.js');
      const worker = await createWorker('eng');
      const recognizeSafe = async (buf) =>
        Promise.race([
          worker.recognize(buf, {}, { blocks: true, text: true }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('OCR Timeout')), 18000)),
        ]);

      let ret = await recognizeSafe(buffer);
      let rawText = (ret?.data?.text || '').replace(/\r\n/g, '\n').trim();
      let linesRaw = flattenLines(ret?.data);
      let ocrW = Math.max(1, width || 1000);
      let ocrH = Math.max(1, height || 1000);
      const baseWords = rawText.split(/\s+/).filter(Boolean).length;
      const baseConf = Math.round(ret?.data?.confidence || 0);

      // Enhance dark UI contrast or sparse text with upscaled grayscale (+ negation for dark backgrounds)
      if (baseWords < 6 || (luminance < 110 && (baseConf < 72 || baseWords < 20))) {
        try {
          const targetW = Math.max(width || 0, 1400);
          const scaleFactor = width > 0 ? targetW / width : 1;
          let pipeline = sharp(buffer)
            .resize(targetW, null, { fit: 'inside', withoutEnlargement: false })
            .greyscale();
          if (luminance < 110) {
            pipeline = pipeline.negate();
          }
          const enhancedBuf = await pipeline.normalize().png().toBuffer();
          const retryRet = await recognizeSafe(enhancedBuf);
          const retryText = (retryRet?.data?.text || '').replace(/\r\n/g, '\n').trim();
          const retryWords = retryText.split(/\s+/).filter(Boolean).length;
          const retryConf = Math.round(retryRet?.data?.confidence || 0);
          if (retryWords * Math.max(retryConf, 1) > baseWords * Math.max(baseConf, 1) || (baseWords < 4 && retryWords > baseWords)) {
            ret = retryRet;
            rawText = retryText;
            linesRaw = flattenLines(retryRet?.data);
            if (width > 0 && height > 0) {
              ocrW = Math.max(1, Math.round(width * scaleFactor));
              ocrH = Math.max(1, Math.round(height * scaleFactor));
            }
          }
        } catch (_) {}
      }

      await worker.terminate().catch(() => {});

      const confidence = Math.round(ret?.data?.confidence || 0);
      const effW = ocrW;
      const effH = ocrH;

      const spatialLines = (linesRaw || [])
        .map((l) => {
          const text = (l.text || '').replace(/\s+/g, ' ').trim();
          const bbox = l.bbox || { x0: 0, y0: 0, x1: 0, y1: 0 };
          const xPct = Number(((bbox.x0 + bbox.x1) / 2 / effW).toFixed(2));
          const yPct = Number(((bbox.y0 + bbox.y1) / 2 / effH).toFixed(2));
          const vZone = yPct < 0.18 ? 'top' : yPct > 0.82 ? 'bottom' : 'middle';
          const hZone = xPct < 0.33 ? 'left' : xPct > 0.67 ? 'right' : 'center';
          return {
            text,
            confidence: Math.round(l.confidence || confidence),
            xPct,
            yPct,
            region: `${vZone}-${hZone}`,
          };
        })
        .filter((l) => l.text.length >= 2 && l.confidence >= 25)
        .sort((a, b) => (Math.abs(a.yPct - b.yPct) > 0.03 ? a.yPct - b.yPct : a.xPct - b.xPct));

      const cleanLines = spatialLines.length > 0
        ? spatialLines.map((l) => l.text)
        : rawText.split('\n').map((l) => l.trim()).filter(Boolean);

      return {
        text: cleanLines.join('\n'),
        confidence,
        lines: cleanLines,
        spatialLines,
      };
    } catch (ocrErr) {
      logger.warn(`[ImageProcessor] OCR fallback notice for ${filename}:`, ocrErr.message);
      return { text: '', confidence: 0, lines: [], spatialLines: [] };
    }
  }

  /**
   * Heuristic visual classifier combining OCR tokens, dimensions, and layout
   */
  classifyVisualType({ ocrText = '', width, height, aspectRatio, layoutZones, theme, isMonochrome }) {
    const textLower = ocrText.toLowerCase();

    // 1. Chart / Graph Signals (High specificity)
    const chartKeywords = /(chart|graph|trend|revenue|growth|sales|axis|legend|q1|q2|q3|q4|percentage|%|usd|inr|\$\d+|\d+k|\d+m|bar chart|line chart|pie chart)/i;
    const hasNumbersAndAxes =
      (textLower.match(/\d+%/g) || []).length >= 2 ||
      (textLower.match(/\b(202\d|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/g) || []).length >= 2 ||
      (textLower.match(/\b(q[1-4])\b/g) || []).length >= 2;
    if (chartKeywords.test(textLower) && hasNumbersAndAxes) {
      return 'CHART_GRAPH';
    }

    // 2. Website UI Signals (Headers, Navbars, Buttons, Pricing, Login, Dashboard)
    const websiteKeywords = /(home|login|sign in|sign up|dashboard|pricing|about us|contact us|navigation|navbar|search\.\.\.|menu|footer|copyright|terms of service|blog|products)/i;
    if (websiteKeywords.test(textLower) || (layoutZones.hasHeaderBar && (aspectRatio > 1.2 || width >= 1024))) {
      return 'WEBSITE_UI';
    }

    // 3. Mobile / Desktop Application Screenshot
    const appKeywords = /(settings|profile|inbox|notifications|messages|account|mission control|approval center|task|agent|filter|save changes|cancel|confirm)/i;
    if (appKeywords.test(textLower) || layoutZones.hasSidebar || aspectRatio < 0.75) {
      return 'APP_SCREENSHOT';
    }

    // 4. Diagram / Flowchart Signals
    const diagramKeywords = /(flowchart|workflow|architecture|dataflow|pipeline|step \d+|input|output|database|server|client|api|gateway|lambda|docker|kubernetes|node|arrow|start|end)/i;
    const hasDirectionalFlow = /-->|->|<-|==>|process|decision|stage/i.test(textLower);
    if (diagramKeywords.test(textLower) || hasDirectionalFlow) {
      return 'DIAGRAM_FLOWCHART';
    }

    // 5. Document / Table Photographed as Image
    const isDocDensity = ocrText.length > 250 && !layoutZones.hasHeaderBar;
    const tableKeywords = /(table|invoice|receipt|statement|balance|total|amount|due date|description|qty|subtotal|tax)/i;
    if (tableKeywords.test(textLower) || isDocDensity) {
      return 'TABLE_DOCUMENT';
    }

    // 6. Product Image
    if (aspectRatio >= 0.8 && aspectRatio <= 1.25 && ocrText.length < 50 && !isMonochrome) {
      return 'PRODUCT_IMAGE';
    }

    // 7. General Photograph / Graphic
    return 'GENERAL_PHOTOGRAPH';
  }

  /**
   * Classical non-AI computer vision feature extraction:
   * - Sobel edge density per quadrant (visual clutter / focal region concentration)
   * - Laplacian variance sharpness estimate (flags heavily blurred images honestly)
   * - Vertical bar/column foreground projection (approximates trend in simple bar charts)
   */
  async extractClassicalCvMetrics(imgBuffer, origWidth, origHeight, theme = 'Dark Theme') {
    const sampleW = 160;
    const sampleH = 120;
    try {
      const { data } = await sharp(imgBuffer)
        .resize(sampleW, sampleH, { fit: 'fill' })
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });

      const at = (x, y) => data[Math.max(0, Math.min(sampleH - 1, y)) * sampleW + Math.max(0, Math.min(sampleW - 1, x))];
      const quadrants = { topLeft: 0, topRight: 0, bottomLeft: 0, bottomRight: 0 };
      let edgeSum = 0;
      let lapSum = 0;
      let lapSqSum = 0;
      let count = 0;

      for (let y = 1; y < sampleH - 1; y++) {
        for (let x = 1; x < sampleW - 1; x++) {
          const gx =
            -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1) +
            at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
          const gy =
            -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1) +
            at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
          const mag = Math.sqrt(gx * gx + gy * gy);
          edgeSum += mag;
          const lap = 4 * at(x, y) - at(x - 1, y) - at(x + 1, y) - at(x, y - 1) - at(x, y + 1);
          lapSum += lap;
          lapSqSum += lap * lap;
          count++;

          if (mag > 85) {
            const qKey =
              (y < sampleH / 2 ? 'top' : 'bottom') +
              (x < sampleW / 2 ? 'Left' : 'Right');
            quadrants[qKey] += 1;
          }
        }
      }

      const meanEdgeDensity = count > 0 ? Number((edgeSum / count).toFixed(2)) : 0;
      const meanLap = count > 0 ? lapSum / count : 0;
      const laplacianVariance = count > 0 ? Number((lapSqSum / count - meanLap * meanLap).toFixed(2)) : 0;
      const isPotentiallyBlurry = laplacianVariance < 45 && meanEdgeDensity < 18;

      // Foreground projection by vertical slice (10 columns) to estimate chart/column rise or fall
      const bgRef = theme.toLowerCase().includes('light') ? 240 : 20;
      const sliceCount = 10;
      const sliceWidth = Math.floor(sampleW / sliceCount);
      const columnInk = [];
      for (let s = 0; s < sliceCount; s++) {
        let fgPixels = 0;
        for (let x = s * sliceWidth; x < (s + 1) * sliceWidth; x++) {
          for (let y = Math.floor(sampleH * 0.15); y < Math.floor(sampleH * 0.85); y++) {
            if (Math.abs(at(x, y) - bgRef) > 38) fgPixels++;
          }
        }
        columnInk.push(fgPixels);
      }

      const activeSlices = columnInk.filter((v) => v > 15);
      let spatialTrendHint = 'Balanced distribution';
      if (activeSlices.length >= 4) {
        const firstHalf = activeSlices.slice(0, Math.floor(activeSlices.length / 2));
        const secondHalf = activeSlices.slice(Math.floor(activeSlices.length / 2));
        const avg1 = firstHalf.reduce((a, b) => a + b, 0) / firstHalf.length;
        const avg2 = secondHalf.reduce((a, b) => a + b, 0) / secondHalf.length;
        if (avg2 > avg1 * 1.18) spatialTrendHint = 'Higher foreground ink/feature density toward right half (possible upward trend or right-heavy layout)';
        else if (avg1 > avg2 * 1.18) spatialTrendHint = 'Higher foreground ink/feature density toward left half (left-aligned hero or downward progression)';
      }

      const maxQuad = Object.entries(quadrants).sort((a, b) => b[1] - a[1])[0]?.[0] || 'topLeft';

      return {
        meanEdgeDensity,
        laplacianVariance,
        isPotentiallyBlurry,
        edgeQuadrants: quadrants,
        densestEdgeRegion: maxQuad,
        spatialTrendHint,
      };
    } catch {
      return {
        meanEdgeDensity: 0,
        laplacianVariance: 0,
        isPotentiallyBlurry: false,
        edgeQuadrants: { topLeft: 0, topRight: 0, bottomLeft: 0, bottomRight: 0 },
        densestEdgeRegion: 'unknown',
        spatialTrendHint: 'Unavailable',
      };
    }
  }
}

export const imageProcessor = new ImageProcessor();
export default imageProcessor;
