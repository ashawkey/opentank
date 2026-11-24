/**
 * Compact serverless SDP encoder/decoder.
 * Uses native CompressionStream('deflate-raw') + URL-safe Base64 with versioned prefixes:
 *   T1:  deflate-compressed Offer
 *   T2:  deflate-compressed Answer
 *   T1R: raw UTF-8 Offer fallback
 *   T2R: raw UTF-8 Answer fallback
 */

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64: string): Uint8Array {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deflateBytes(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const readPromise = new Response(cs.readable).arrayBuffer();
    readPromise.catch(() => {});
    const writer = cs.writable.getWriter();
    await writer.write(input as unknown as BufferSource);
    await writer.close();
    const ab = await readPromise;
    return new Uint8Array(ab);
  } catch {
    return null;
  }
}

async function inflateBytes(input: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('UNSUPPORTED_BROWSER');
  }
  const ds = new DecompressionStream('deflate-raw');
  const readPromise = new Response(ds.readable).arrayBuffer();
  // Prevent unhandled rejection if writer.write/close rejects before readPromise is awaited
  readPromise.catch(() => {});
  const writer = ds.writable.getWriter();
  const writePromise = (async () => {
    await writer.write(input as unknown as BufferSource);
    await writer.close();
  })();
  writePromise.catch(() => {});
  const [, ab] = await Promise.all([writePromise, readPromise]);
  return new Uint8Array(ab);
}

/** Returns true if the SDP contains at least one server-reflexive (STUN) or relay (TURN) ICE candidate */
export function hasPublicIceCandidate(sdp: string): boolean {
  return /\btyp\s+(srflx|relay)\b/.test(sdp);
}

export async function encodeSdpBlob(desc: RTCSessionDescriptionInit): Promise<string> {
  if ((desc.type !== 'offer' && desc.type !== 'answer') || !desc.sdp) {
    throw new Error('Invalid RTCSessionDescription');
  }
  const rawBytes = new TextEncoder().encode(desc.sdp);
  const compressed = await deflateBytes(rawBytes);
  const tag = desc.type === 'offer' ? 'T1' : 'T2';
  if (compressed) {
    return `${tag}:${bytesToBase64Url(compressed)}`;
  }
  return `${tag}R:${bytesToBase64Url(rawBytes)}`;
}

export async function decodeSdpBlob(
  blob: string,
  expectedType: 'offer' | 'answer'
): Promise<RTCSessionDescriptionInit> {
  const trimmed = blob.trim().replace(/\s+/g, '');
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx < 2) {
    throw new Error('INVALID_FORMAT');
  }

  const prefix = trimmed.slice(0, colonIdx);
  const payload = trimmed.slice(colonIdx + 1);
  if (!payload) {
    throw new Error('INVALID_FORMAT');
  }

  const isOfferPrefix = prefix === 'T1' || prefix === 'T1R';
  const isAnswerPrefix = prefix === 'T2' || prefix === 'T2R';
  if (!isOfferPrefix && !isAnswerPrefix) {
    throw new Error('INVALID_FORMAT');
  }
  if (expectedType === 'offer' && !isOfferPrefix) {
    throw new Error('WRONG_CODE_TYPE');
  }
  if (expectedType === 'answer' && !isAnswerPrefix) {
    throw new Error('WRONG_CODE_TYPE');
  }

  let bytes: Uint8Array;
  try {
    bytes = base64UrlToBytes(payload);
  } catch {
    throw new Error('INVALID_FORMAT');
  }

  let sdpBytes: Uint8Array;
  if (prefix.endsWith('R')) {
    sdpBytes = bytes;
  } else {
    try {
      sdpBytes = await inflateBytes(bytes);
    } catch (err) {
      if (err instanceof Error && err.message === 'UNSUPPORTED_BROWSER') {
        throw err;
      }
      throw new Error('INVALID_FORMAT');
    }
  }

  const sdp = new TextDecoder().decode(sdpBytes);
  if (!sdp.includes('v=0')) {
    throw new Error('INVALID_SDP');
  }
  return { type: expectedType, sdp };
}
