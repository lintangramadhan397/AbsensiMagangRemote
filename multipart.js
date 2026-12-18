const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB

function detectImageExtension(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return '.jpg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return '.png';
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return '.webp';
  }
  return null;
}

function readBodyBuffer(req, maxBytes = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error(`Ukuran request melebihi batas maksimum (${Math.round(maxBytes / (1024 * 1024))} MB).`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseMultipart(bodyBuffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || '');
  if (!match) {
    throw new Error('Header Content-Type multipart boundary tidak valid.');
  }
  const boundary = match[1] || match[2];
  const boundaryBuf = Buffer.from(`--${boundary}`);
  const crlfcrlf = Buffer.from('\r\n\r\n');

  const fields = {};
  const files = {};

  let pos = bodyBuffer.indexOf(boundaryBuf);
  if (pos === -1) return { fields, files };

  while (pos !== -1) {
    pos += boundaryBuf.length;
    // End boundary "--"
    if (bodyBuffer.subarray(pos, pos + 2).toString('ascii') === '--') {
      break;
    }
    // Skip leading CRLF
    if (bodyBuffer.subarray(pos, pos + 2).toString('ascii') === '\r\n') {
      pos += 2;
    }

    const nextBoundary = bodyBuffer.indexOf(boundaryBuf, pos);
    if (nextBoundary === -1) break;

    const part = bodyBuffer.subarray(pos, nextBoundary);
    const headerEnd = part.indexOf(crlfcrlf);
    if (headerEnd === -1) {
      pos = nextBoundary;
      continue;
    }

    const headerText = part.subarray(0, headerEnd).toString('utf8');
    // Strip trailing CRLF before next boundary
    let content = part.subarray(headerEnd + 4);
    if (content.length >= 2 && content[content.length - 2] === 13 && content[content.length - 1] === 10) {
      content = content.subarray(0, content.length - 2);
    }

    const nameMatch = /name="([^"]+)"/i.exec(headerText);
    if (nameMatch) {
      const fieldName = nameMatch[1];
      const fileMatch = /filename="([^"]*)"/i.exec(headerText);
      if (fileMatch) {
        if (fileMatch[1] && content.length > 0) {
          files[fieldName] = {
            filename: fileMatch[1],
            data: content,
          };
        }
      } else {
        fields[fieldName] = content.toString('utf8');
      }
    }

    pos = nextBoundary;
  }

  return { fields, files };
}

function saveUploadedImage(fileObj, uploadsDir, prefix = 'absen') {
  if (!fileObj || !fileObj.data || fileObj.data.length === 0) {
    return null;
  }
  if (fileObj.data.length > MAX_UPLOAD_BYTES) {
    throw new Error('Ukuran gambar melebihi batas 8 MB.');
  }
  const ext = detectImageExtension(fileObj.data);
  if (!ext) {
    throw new Error('Format gambar harus JPG, PNG, atau WebP yang valid.');
  }
  fs.mkdirSync(uploadsDir, { recursive: true });
  const uniqueName = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const destPath = path.join(uploadsDir, uniqueName);
  fs.writeFileSync(destPath, fileObj.data);
  return `/uploads/${uniqueName}`;
}

module.exports = {
  readBodyBuffer,
  parseMultipart,
  saveUploadedImage,
  detectImageExtension,
};
