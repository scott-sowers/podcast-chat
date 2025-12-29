import { createClient } from "@deepgram/sdk";

const deepgram = createClient(process.env.DEEPGRAM_API_KEY!);

export interface DeepgramTranscript {
  text: string;
  confidence: number;
}

/**
 * Transcribe audio from URL using Deepgram Nova-3.
 */
export async function transcribeAudio(
  audioUrl: string,
): Promise<DeepgramTranscript> {
  // Validate URL
  const urlError = validateAudioUrl(audioUrl);
  if (urlError) {
    throw new Error(urlError);
  }

  const { result, error } = await deepgram.listen.prerecorded.transcribeUrl(
    { url: audioUrl },
    {
      model: "nova-3",
      smart_format: true,
      punctuate: true,
      paragraphs: true,
    },
  );

  if (error) {
    throw new Error(`Deepgram error: ${error.message}`);
  }

  const transcript =
    result.results?.channels?.[0]?.alternatives?.[0]?.transcript;

  if (!transcript) {
    throw new Error("No transcript in Deepgram response");
  }

  return {
    text: transcript,
    confidence:
      result.results?.channels?.[0]?.alternatives?.[0]?.confidence || 0,
  };
}

/**
 * Validate audio URL before transcription.
 */
export function validateAudioUrl(audioUrl: string): string | null {
  try {
    const url = new URL(audioUrl);

    if (url.protocol !== "https:") {
      return "Only HTTPS URLs are allowed";
    }

    const hostname = url.hostname.toLowerCase();

    // Block localhost and private IPs
    if (
      hostname === "localhost" ||
      hostname === "0.0.0.0" ||
      hostname.startsWith("[") // IPv6
    ) {
      return "Local URLs are not allowed";
    }

    // Block private IP ranges
    const ipMatch = hostname.match(
      /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/,
    );
    if (ipMatch) {
      const [, a, b] = ipMatch.map(Number);
      if (
        a === 10 ||
        a === 127 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 169 && b === 254)
      ) {
        return "Private network URLs are not allowed";
      }
    }

    return null;
  } catch {
    return "Invalid URL format";
  }
}
