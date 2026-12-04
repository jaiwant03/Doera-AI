import { logger } from '../utils/logger.js';

class VoiceService {
  /**
   * Non-AI voice handler: browser Web Speech API performs client-side dictation;
   * cloud Whisper / neural TTS endpoints are disabled in 100% code-based mode.
   */
  async transcribeAudio({ buffer, filename = 'audio.webm', language = 'en' }) {
    const bytes = Buffer.isBuffer(buffer) ? buffer.length : 0;
    logger.info(`[Voice Service] Received audio upload "${filename}" (${bytes} bytes, lang=${language}) in code-based mode.`);
    return {
      text: '',
      supported: false,
      provider: 'browser-web-speech-recommended',
      message:
        'Live voice input runs locally via browser Web Speech API. Server-side audio file transcription via external AI APIs is disabled in code-based mode.',
    };
  }

  async synthesizeSpeech({ text = '' }) {
    logger.info(`[Voice Service] Server-side neural TTS skipped in code-based mode (${String(text).length} chars).`);
    const err = new Error('Server-side neural speech synthesis is disabled in code-based deterministic mode; browser Web Speech synthesis is used instead.');
    err.status = 501;
    throw err;
  }
}

export const voiceService = new VoiceService();
export default voiceService;
