/**
 * DOERA Deterministic NLP & Rule Engine — Barrel Export
 */

export * from './textNormalizer.js';
export * from './keywordExtractor.js';
export * from './numberExtractor.js';
export * from './dateParser.js';
export * from './entityExtractor.js';
export * from './constraintExtractor.js';
export * from './intentClassifier.js';
export * from './featureRouter.js';
export * from './ruleEngine.js';
export * from './executionValidator.js';
export * from './responseBuilder.js';
export * from './requestUnderstanding.js';
export * from './geoUtils.js';
export * from './universalNlu.js';
export * from './semanticInterpreter.js';

import textNormalizer from './textNormalizer.js';
import keywordExtractor from './keywordExtractor.js';
import numberExtractor from './numberExtractor.js';
import dateParser from './dateParser.js';
import entityExtractor from './entityExtractor.js';
import constraintExtractor from './constraintExtractor.js';
import intentClassifier from './intentClassifier.js';
import featureRouter from './featureRouter.js';
import ruleEngine from './ruleEngine.js';
import executionValidator from './executionValidator.js';
import responseBuilder from './responseBuilder.js';
import requestUnderstanding from './requestUnderstanding.js';
import geoUtils from './geoUtils.js';

export const nlpEngine = {
  ...textNormalizer,
  ...keywordExtractor,
  ...numberExtractor,
  ...dateParser,
  ...entityExtractor,
  ...constraintExtractor,
  ...intentClassifier,
  ...featureRouter,
  ...ruleEngine,
  ...executionValidator,
  ...responseBuilder,
  ...requestUnderstanding,
  ...geoUtils,
};

export default nlpEngine;
