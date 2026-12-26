import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SarvamAIClient } from 'sarvamai';
import { loadSarvamConfig } from '../src/sarvam/config.js';
import { transcribeAudio } from '../src/sarvam/services/transcription.js';
import { translateText } from '../src/sarvam/services/translation.js';
import { synthesizeSpeech } from '../src/sarvam/services/synthesis.js';
import { extractTaskDraft } from '../src/sarvam/services/task-extraction.js';
import type { SarvamClientPort } from '../src/sarvam/client.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const OUTPUT_DIR = join(__dirname, '..', '.local', 'sarvam-smoke');

interface SmokeOptions {
  audio: string;
  targetLanguage: string;
  speaker: string;
  style: 'formal' | 'conversational';
}

function parseArgs(argv: string[]): SmokeOptions {
  const options: SmokeOptions = {
    audio: '',
    targetLanguage: 'hi-IN',
    speaker: '',
    style: 'formal',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--audio' || arg === '--audio=') {
      options.audio = arg.includes('=') ? arg.split('=')[1] ?? '' : options.audio;
    } else if (arg.startsWith('--audio=')) {
      const afterEquals = arg.split('=')[1];
      options.audio = afterEquals ?? options.audio;
    } else if (arg === '--target-language' || arg === '--target-language=') {
      options.targetLanguage = arg.includes('=') ? arg.split('=')[1] ?? '' : options.targetLanguage;
    } else if (arg.startsWith('--target-language=')) {
      const afterEquals = arg.split('=')[1];
      options.targetLanguage = afterEquals ?? options.targetLanguage;
    } else if (arg === '--speaker' || arg === '--speaker=') {
      options.speaker = arg.includes('=') ? arg.split('=')[1] ?? '' : options.speaker;
    } else if (arg.startsWith('--speaker=')) {
      const afterEquals = arg.split('=')[1];
      options.speaker = afterEquals ?? options.speaker;
    } else if (arg === '--style' || arg === '--style=') {
      const afterEquals = arg.includes('=') ? arg.split('=')[1] : undefined;
      options.style = afterEquals as 'formal' | 'conversational' ?? options.style;
    } else if (arg.startsWith('--style=')) {
      const afterEquals = arg.split('=')[1];
      options.style = afterEquals as 'formal' | 'conversational' ?? options.style;
    }
  }

  return options;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));

  if (!options.audio) {
    console.error('Usage: pnpm --filter @taalmel/api sarvam:smoke -- --audio=<path> [--target-language=<code>] [--speaker=<id>] [--style=<formal|conversational>]');
    process.exit(1);
  }

  if (!options.speaker) {
    console.error('--speaker is required (provide a valid Bulbul v4 Flash speaker ID from the voice catalog)');
    process.exit(1);
  }

  const config = loadSarvamConfig({
    apiKey: process.env.SARVAM_API_KEY,
    timeoutSeconds: Number(process.env.SARVAM_TIMEOUT_SECONDS ?? 45),
    maxRetries: Number(process.env.SARVAM_MAX_RETRIES ?? 2),
  });

  if (!config.isConfigured) {
    console.error('SARVAM_API_KEY is not configured. Set it in your environment to run the live smoke test.');
    process.exit(1);
  }

  const client = new SarvamAIClient({
    apiSubscriptionKey: config.apiKey!,
    timeoutInSeconds: config.timeoutSeconds,
    maxRetries: config.maxRetries,
  });

  const clientPort: SarvamClientPort = {
    speechToText: { transcribe: (req) => client.speechToText.transcribe(req) },
    text: { translate: (req) => client.text.translate(req) },
    textToSpeech: { convert: (req) => client.textToSpeech.convert(req) },
    chat: { completionsV2: (req: any) => client.chat.completionsV2(req) as any },
  };

  // Ensure output directory exists.
  if (!existsSync(OUTPUT_DIR)) {
    mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  let exitCode = 0;

  try {
    // 1. Read the supplied audio file.
    const audioPath = options.audio;
    const audioBuffer = readFileSync(audioPath);
    console.log(`\n[1/6] Read audio file: ${audioPath} (${audioBuffer.length} bytes)`);

    // 2. Call Saaras v4 and print the transcript and detected language.
    console.log('\n[2/6] Transcribing with Saaras v4...');
    const transcription = await transcribeAudio(clientPort, {
      audio: audioBuffer,
      filename: audioPath.split('/').pop() ?? 'audio.wav',
      contentType: 'audio/wav',
    });

    console.log(`Transcript: "${transcription.transcript}"`);
    console.log(`Detected language: ${transcription.languageCode ?? 'null'}`);
    console.log(`Language probability: ${transcription.languageProbability ?? 'null'}`);
    console.log(`Provider request ID: ${transcription.providerRequestId ?? 'null'}`);

    // 3. Translate the transcript using the selected translation mode.
    console.log(`\n[3/6] Translating to ${options.targetLanguage} (${options.style})...`);
    const translation = await translateText(clientPort, {
      text: transcription.transcript,
      sourceLanguageCode: transcription.languageCode ?? 'en-IN',
      targetLanguageCode: options.targetLanguage,
      style: options.style,
    });

    console.log(`Translated text: "${translation.translatedText}"`);
    console.log(`Source language: ${translation.sourceLanguageCode}`);
    console.log(`Target language: ${translation.targetLanguageCode}`);
    console.log(`Model used: ${translation.model}`);
    console.log(`Provider request ID: ${translation.providerRequestId ?? 'null'}`);

    // 4. Call Bulbul v4 Flash using the supplied valid speaker.
    console.log(`\n[4/6] Synthesizing with Bulbul v4 Flash (speaker: ${options.speaker})...`);
    const synthesis = await synthesizeSpeech(clientPort, {
      text: translation.translatedText,
      languageCode: options.targetLanguage,
      speaker: options.speaker,
    });

    // 5. Save playable generated audio locally.
    const outputPath = join(OUTPUT_DIR, `sarvam-smoke-${Date.now()}.wav`);
    writeFileSync(outputPath, synthesis.audio);
    console.log(`Saved audio to: ${outputPath} (${synthesis.audio.length} bytes)`);
    console.log(`Content type: ${synthesis.contentType}`);
    console.log(`Provider request ID: ${synthesis.providerRequestId ?? 'null'}`);

    // 6. Call Sarvam 105B to extract a task draft.
    console.log(`\n[5/6] Extracting task draft with Sarvam 105B...`);
    const taskDraft = await extractTaskDraft(clientPort, {
      transcript: transcription.transcript,
      sourceLanguageCode: transcription.languageCode ?? 'en-IN',
    });

    // 7. Print the validated structured draft.
    console.log('\n[6/6] Task draft:');
    console.log(JSON.stringify({
      isActionable: taskDraft.isActionable,
      action: taskDraft.action,
      location: taskDraft.location,
      headcount: taskDraft.headcount,
      time: taskDraft.time,
    }, null, 2));

    console.log(`\nSmoke test completed successfully.`);
  } catch (error) {
    console.error('\nSmoke test failed:');
    if (error instanceof Error) {
      console.error(`  ${error.constructor.name}: ${error.message}`);
    } else {
      console.error(`  ${String(error)}`);
    }
    exitCode = 1;
  }

  process.exit(exitCode);
}

void main();
