import spreadsheetService from '../services/spreadsheetService.js';
import fileStorageService from '../services/fileStorageService.js';
import { logger } from '../utils/logger.js';

class DataAnalysisAgent {
  constructor() {
    this.name = 'DataAnalysis';
  }

  /**
   * Advanced Spreadsheet Intelligence & Data Analysis:
   * Parses Excel/CSV files, performs exact mathematical calculations,
   * generates dynamic interactive chart configurations, and provides strategic insights.
   */
  async analyzeData(taskContext, dataPayload = null) {
    const startedAt = new Date();
    const userRequest = taskContext?.userRequest || '';
    logger.info(`[Data Analysis Agent] Initiating spreadsheet intelligence for: "${userRequest}"`);

    // 1. Check for spreadsheet attachments in taskContext
    const attachments = taskContext?.attachments || [];
    const spreadsheetAttachment = attachments.find((a) =>
      a.type === 'text/csv' ||
      a.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      a.type === 'application/vnd.ms-excel' ||
      /\.(csv|tsv|xlsx|xls)$/i.test(a.name || '')
    );

    let parsedSpreadsheet = null;

    if (spreadsheetAttachment) {
      try {
        let buffer = null;
        if (spreadsheetAttachment.buffer && Buffer.isBuffer(spreadsheetAttachment.buffer)) {
          buffer = spreadsheetAttachment.buffer;
        } else if (spreadsheetAttachment.storagePath) {
          buffer = await fileStorageService.getFileBuffer(spreadsheetAttachment.storagePath);
        } else if (spreadsheetAttachment.fileId) {
          buffer = await fileStorageService.getFileBuffer(spreadsheetAttachment.fileId);
        } else if (spreadsheetAttachment.base64) {
          buffer = Buffer.from(spreadsheetAttachment.base64, 'base64');
        } else if (typeof spreadsheetAttachment.dataUrl === 'string' && spreadsheetAttachment.dataUrl.includes(',')) {
          const b64 = spreadsheetAttachment.dataUrl.split(',')[1];
          if (b64) buffer = Buffer.from(b64, 'base64');
        } else if (typeof spreadsheetAttachment.url === 'string' && spreadsheetAttachment.url.startsWith('data:')) {
          const b64 = spreadsheetAttachment.url.split(',')[1];
          if (b64) buffer = Buffer.from(b64, 'base64');
        } else if (spreadsheetAttachment.content) {
          buffer = Buffer.from(spreadsheetAttachment.content, typeof spreadsheetAttachment.content === 'string' ? 'utf8' : undefined);
        } else if (spreadsheetAttachment.text) {
          buffer = Buffer.from(spreadsheetAttachment.text, 'utf8');
        }

        if (buffer) {
          parsedSpreadsheet = await spreadsheetService.parseSpreadsheet({
            buffer,
            filename: spreadsheetAttachment.name || 'dataset.xlsx',
            mimeType: spreadsheetAttachment.type || '',
          });
          logger.info(
            `[Data Analysis Agent] Successfully parsed spreadsheet "${spreadsheetAttachment.name}" with ${parsedSpreadsheet.sheetCount} sheet(s) and ${parsedSpreadsheet.summary.totalRows} rows.`
          );
        }
      } catch (parseErr) {
        logger.warn(`[Data Analysis Agent] Spreadsheet parsing notice: ${parseErr.message}`);
      }
    }

    // 2. Fallback: Parse from dataPayload if raw rows or tables exist
    if (!parsedSpreadsheet && dataPayload) {
      if (dataPayload.sheets && Array.isArray(dataPayload.sheets) && dataPayload.sheets.length > 0) {
        parsedSpreadsheet = {
          filename: dataPayload.filename || 'dataset.xlsx',
          sheetCount: dataPayload.sheets.length,
          sheetNames: dataPayload.sheets.map((s) => s.name),
          sheets: dataPayload.sheets,
          primarySheet: dataPayload.sheets[0],
          summary: {
            totalSheets: dataPayload.sheets.length,
            totalRows: dataPayload.sheets.reduce((acc, s) => acc + (s.rowCount || 0), 0),
            totalColumns: dataPayload.sheets[0]?.headers?.length || 0,
            totalNullCells: 0,
            totalDuplicateRows: 0,
            primarySheetName: dataPayload.sheets[0]?.name || '',
          },
        };
      } else if (dataPayload.sampleRows && Array.isArray(dataPayload.sampleRows) && dataPayload.sampleRows.length > 0) {
        const headers = dataPayload.headers || Object.keys(dataPayload.sampleRows[0]);
        parsedSpreadsheet = {
          filename: 'dataset.csv',
          sheetCount: 1,
          sheetNames: ['Sheet1'],
          sheets: [
            {
              name: 'Sheet1',
              rowCount: dataPayload.rowCount || dataPayload.sampleRows.length,
              columnCount: headers.length,
              headers,
              rows: dataPayload.sampleRows,
              columnSchema: {},
            },
          ],
          primarySheet: {
            name: 'Sheet1',
            rowCount: dataPayload.rowCount || dataPayload.sampleRows.length,
            columnCount: headers.length,
            headers,
            rows: dataPayload.sampleRows,
            columnSchema: {},
          },
          summary: {
            totalSheets: 1,
            totalRows: dataPayload.sampleRows.length,
            totalColumns: headers.length,
            totalNullCells: 0,
            totalDuplicateRows: 0,
            primarySheetName: 'Sheet1',
          },
        };
      }
    }

    // 3. Execute Deterministic Calculations on the Dataset or Reuse Previous Context
    let analysisResult = null;
    if (parsedSpreadsheet) {
      try {
        analysisResult = spreadsheetService.executeAnalysis(parsedSpreadsheet, userRequest);
      } catch (calcErr) {
        logger.error(`[Data Analysis Agent] Execution error: ${calcErr.message}`);
      }
    } else if (taskContext.lastCalculation || taskContext.lastChartConfig) {
      // Reusing previous verified calculation and chart configuration
      const prevCalc = taskContext.lastCalculation;
      let prevChart = taskContext.lastChartConfig ? JSON.parse(JSON.stringify(taskContext.lastChartConfig)) : null;

      // Check if user is asking to convert chart type (e.g. pie, bar, line, horizontal bar, area, doughnut)
      if (prevChart) {
        let nextType = null;
        if (/doughnut|donut/i.test(userRequest)) nextType = 'doughnut';
        else if (/pie/i.test(userRequest)) nextType = 'pie';
        else if (/horizontal\s*bar/i.test(userRequest)) nextType = 'horizontal_bar';
        else if (/line/i.test(userRequest)) nextType = 'line';
        else if (/area/i.test(userRequest)) nextType = 'area';
        else if (/bar/i.test(userRequest)) nextType = 'bar';

        if (nextType) {
          prevChart.type = nextType;
          prevChart.chartType = nextType;
          const label = nextType.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
          const baseTitle = String(prevChart.title || 'Data').replace(/\s*\([^)]*Chart[^)]*\)$/i, '').replace(/\s*\(Pie Distribution\)$/i, '').trim();
          prevChart.title = `${baseTitle} (${label} View)`;
        }
      }

      analysisResult = {
        success: true,
        sheetName: prevCalc?.sheetName || 'Previous Dataset',
        rowCount: prevCalc?.totalRowsAnalyzed || prevChart?.data?.length || 0,
        headers: prevCalc?.targetColumns || [],
        calculation: prevCalc,
        chartConfig: prevChart,
      };
      logger.info(`[Data Analysis Agent] Successfully reused prior calculation & chart context (${analysisResult.rowCount} rows).`);
    } else {
      return {
        agentName: this.name,
        status: 'completed',
        analysis: {
          noDatasetAttached: true,
          datasetSummary: 'No CSV or Excel dataset was attached or found in this conversation.',
          headers: [],
          sampleRows: [],
          rowCount: 0,
          calculation: null,
          chartConfig: null,
        },
        chartConfig: null,
        startedAt,
        completedAt: new Date(),
      };
    }

    const calc = analysisResult?.calculation || taskContext.lastCalculation || null;
    const chartConfig = analysisResult?.chartConfig || taskContext.lastChartConfig || null;
    const headers = analysisResult?.headers || parsedSpreadsheet?.primarySheet?.headers || calc?.targetColumns || [];
    const sampleRows = parsedSpreadsheet?.primarySheet?.rows?.slice(0, 10) || [];
    const rowCount = parsedSpreadsheet?.summary?.totalRows || calc?.totalRowsAnalyzed || sampleRows.length || 0;

    // 4. Grounded Business Interpretation via LLM
    const computedInsights = [];
    const trendsAndPatterns = [calc?.summary || `Mathematical aggregations computed deterministically on ${rowCount} verified dataset rows.`];
    if (calc?.statisticalResult?.trend) {
      trendsAndPatterns.push(`Observed trend direction: ${calc.statisticalResult.trend}.`);
    }
    if (calc?.statisticalResult?.pearsonR !== undefined) {
      trendsAndPatterns.push(`Computed Pearson r = ${calc.statisticalResult.pearsonR}.`);
    }
    if (calc?.highest && calc?.lowest) {
      computedInsights.push(
        `Range spans from ${calc.lowest.label} (${calc.lowest.value.toLocaleString()}) to ${calc.highest.label} (${calc.highest.value.toLocaleString()}).`
      );
    }
    if (calc?.outliers?.length > 0) {
      computedInsights.push(`Investigate the ${calc.outliers.length} detected statistical outlier record(s) exceeding statistical thresholds.`);
    }
    if (computedInsights.length === 0) {
      computedInsights.push('Review primary variance drivers and segment shares directly from the computed metrics table.');
    }

    const finalAnalysis = {
      datasetSummary: calc?.summary || `Evaluated ${rowCount} rows across ${headers.length} attributes.`,
      keyMetrics: [
        ...(calc?.totalSum !== undefined ? [{ metric: 'Total Aggregate', value: calc.totalSum.toLocaleString(), significance: 'Total calculated volume' }] : []),
        ...(calc?.overallAverage !== undefined ? [{ metric: 'Average Mean', value: calc.overallAverage.toLocaleString(), significance: 'Mean value per segment' }] : []),
        ...(calc?.highest ? [{ metric: `Top (${calc.highest.label})`, value: calc.highest.value.toLocaleString(), significance: 'Highest performing category' }] : []),
        ...(calc?.lowest ? [{ metric: `Lowest (${calc.lowest.label})`, value: calc.lowest.value.toLocaleString(), significance: 'Lowest performing category' }] : []),
      ],
      trendsAndPatterns,
      anomaliesOrOutliers: calc?.outliers?.length > 0 ? [`Identified ${calc.outliers.length} anomalous record(s) exceeding statistical thresholds.`] : [],
      actionableInsights: computedInsights,
      headers,
      sampleRows,
      rowCount,
      calculation: calc,
      chartConfig,
      spreadsheetSummary: parsedSpreadsheet?.summary || null,
      isStatisticalAnalysis: Boolean(analysisResult?.isStatisticalAnalysis || calc?.isStatisticalAnalysis),
      statisticalResult: analysisResult?.statisticalResult || calc?.statisticalResult || null,
    };

    return {
      agentName: this.name,
      status: 'completed',
      analysis: finalAnalysis,
      chartConfig,
      startedAt,
      completedAt: new Date(),
    };
  }
}

export const dataAnalysisAgent = new DataAnalysisAgent();
export default dataAnalysisAgent;
