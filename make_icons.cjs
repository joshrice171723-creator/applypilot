// Generates ApplyPilot PNG icons (lightning bolt on purple gradient).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

// Supersampled anti-aliased render of a rounded-square + bolt.
function renderIcon(size) {
  const S = 4; // supersample factor
  const N = size * S;
  const px = new Uint8Array(N * N * 4);

  const cx = N / 2;
  // bolt polygon (normalized coords in [0,1] box)
  const bolt = [
    [0.58, 0.08], [0.28, 0.55], [0.46, 0.55], [0.40, 0.92],
    [0.72, 0.42], [0.53, 0.42]
  ];

  function insideBolt(x01, y01) {
    let inside = false;
    for (let i = 0, j = bolt.length - 1; i < bolt.length; j = i++) {
      const [xi, yi] = bolt[i];
      const [xj, yj] = bolt[j];
      if (
        yi > y01 !== yj > y01 &&
        x01 < ((xj - xi) * (y01 - yi)) / (yj - yi) + xi
      ) inside = !inside;
    }
    return inside;
  }

  function sample(i, j) {
    // returns [r,g,b,a] for subpixel center
    const x = (i + 0.5) / N;
    const y = (j + 0.5) / N;
    // rounded square mask
    const r = 0.18; // corner radius
    const dx = Math.abs(x - 0.5) - (0.5 - r);
    const dy = Math.abs(y - 0.5) - (0.5 - r);
    const dist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - r;
    if (dist > 0) return null;

    // diagonal gradient background: #7c3aed -> #4f46e5
    const t = (x + y) / 2;
    let R = Math.round(124 + (79 - 124) * t);
    let G = Math.round(58 + (70 - 58) * t);
    let B = Math.round(237 + (229 - 237) * t);

    if (insideBolt(x, y)) {
      R = 255; G = 255; B = 255; // white bolt
    }
    return [R, G, B, 255];
  }

  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const c = sample(i, j);
      if (!c) continue;
      px[(j * N + i) * 4] = c[0];
      px[(j * N + i) * 4 + 1] = c[1];
      px[(j * N + i) * 4 + 2] = c[2];
      px[(j * N + i) * 4 + 3] = c[3];
    }
  }

  // downsample NxN -> size x size by averaging
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let R = 0, G = 0, B = 0, A = 0, cnt = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const idx = ((y * S + sy) * N + (x * S + sx)) * 4;
          R += px[idx]; G += px[idx + 1]; B += px[idx + 2]; A += px[idx + 3];
          cnt++;
        }
      }
      const o = (y * size + x) * 4;
      out[o] = Math.round(R / cnt);
      out[o + 1] = Math.round(G / cnt);
      out[o + 2] = Math.round(B / cnt);
      out[o + 3] = Math.round(A / cnt);
    }
  }

  // encode PNG
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter none
    out.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const dir = path.join(__dirname, 'icons');
fs.mkdirSync(dir, { recursive: true });
for (const s of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(dir, `icon${s}.png`), renderIcon(s));
  console.log(`wrote icon${s}.png`);
}
