const zlib = require('zlib');

function extractPdfTextFallback(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return '';
  const rawLatin = buffer.toString('latin1');
  const chunks = [];

  const decodePdfLiteral = (s) =>
    String(s || '')
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\')
      .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));

  const extractTextOps = (contentStr) => {
    const out = [];
    for (const block of contentStr.matchAll(/BT([\s\S]*?)ET/g)) {
      const body = block[1];
      for (const m of body.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g)) {
        out.push(decodePdfLiteral(m[1]));
      }
      for (const arr of body.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
        const inner = [];
        for (const strM of arr[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)) {
          inner.push(decodePdfLiteral(strM[1]));
        }
        if (inner.length) out.push(inner.join(''));
      }
    }
    return out.join('\n');
  };

  for (const sm of rawLatin.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    const streamBuf = Buffer.from(sm[1], 'latin1');
    let decoded = '';
    try {
      decoded = zlib.inflateSync(streamBuf).toString('latin1');
    } catch (_) {
      try {
        decoded = zlib.inflateRawSync(streamBuf).toString('latin1');
      } catch (_) {
        decoded = sm[1];
      }
    }
    const txt = extractTextOps(decoded);
    if (txt.trim()) chunks.push(txt.trim());
  }

  return chunks
    .join('\n')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u024F]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function extractPdfPayload(pdfAttachment) {
  if (!pdfAttachment) return null;
  let buffer = Buffer.isBuffer(pdfAttachment.buffer) ? pdfAttachment.buffer : null;
  let base64 = String(pdfAttachment.base64 || '').trim();

  if (!buffer && base64) buffer = Buffer.from(base64, 'base64');
  if (!base64 && buffer) base64 = buffer.toString('base64');
  if (!base64 && !buffer) return null;

  let extractedText = '';
  if (buffer) {
    try {
      const pdfParse = require('pdf-parse');
      const parsed = await pdfParse(buffer);
      extractedText = String(parsed?.text || '').trim();
    } catch (_) {
      extractedText = extractPdfTextFallback(buffer);
    }
  }

  return {
    base64,
    mimeType: pdfAttachment.mimeType || 'application/pdf',
    fileName: String(pdfAttachment.fileName || 'dokumen.pdf').trim(),
    extractedText: extractedText.slice(0, 45000)
  };
}

module.exports = {
  extractPdfTextFallback,
  extractPdfPayload
};
