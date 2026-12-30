// Draws a QR code: bytes only, with the middle "M" level of repair (15%), in
// the smallest size that fits. Enough for the link that an authenticator app
// reads. Written from the standard, ISO/IEC 18004, so no package is needed.

/** For versions 1 to 20 at level M: repair bytes in each block, and the number of blocks. */
const REPAIR = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];

type Grid = (boolean | undefined)[][];

/** True is dark. Null if the text is too long to draw. */
export function qrCode(text: string): boolean[][] | null {
  const bytes = new TextEncoder().encode(text);
  for (let version = 1; version <= REPAIR.length; version++) {
    const room = Math.floor(dataModules(version) / 8) - REPAIR[version - 1]! * BLOCKS[version - 1]!;
    const lengthBits = version < 10 ? 8 : 16;
    if (4 + lengthBits + bytes.length * 8 <= room * 8) return draw(version, addRepair(version, pack(bytes, lengthBits, room)));
  }
  return null;
}

/** An SVG path with one bar for each run of dark squares. */
export function qrPath(grid: boolean[][]): string {
  return grid.map((row, y) => [...row.map((dark) => (dark ? "1" : "0")).join("").matchAll(/1+/g)].map((run) => `M${run.index} ${y}h${run[0].length}v1h-${run[0].length}z`).join("")).join("");
}

/** Where the small squares go: rows and columns, evenly spread. */
function smallSquares(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const last = 4 * version + 10;
  const gap = Math.ceil((last - 6) / (count - 1) / 2) * 2;
  return [6, ...Array.from({ length: count - 1 }, (_, i) => last - gap * (count - 2 - i))];
}

/** Squares left for data once the fixed patterns are drawn. */
const dataModules = (version: number): number => frame(version).flat().filter((square) => square === undefined).length;

/** Mode, length, the bytes, an end mark and filler. */
function pack(bytes: Uint8Array, lengthBits: number, room: number): number[] {
  const bits = `0100${bytes.length.toString(2).padStart(lengthBits, "0")}${[...bytes].map((byte) => byte.toString(2).padStart(8, "0")).join("")}0000`.slice(0, room * 8);
  const packed = (bits.match(/.{1,8}/g) ?? []).map((eight) => parseInt(eight.padEnd(8, "0"), 2));
  for (let filler = 0xec; packed.length < room; filler ^= 0xec ^ 0x11) packed.push(filler);
  return packed;
}

/** Multiplies in the field that the repair bytes are worked out in. */
function times(a: number, b: number): number {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) product = (product << 1) ^ ((product >> 7) * 0x11d) ^ (((b >> bit) & 1) * a);
  return product;
}

function repairFor(data: number[], count: number): number[] {
  let divisor = [1];
  for (let i = 0, root = 1; i < count; i++, root = times(root, 2)) {
    divisor = [...divisor, 0].map((value, at) => value ^ times(divisor[at - 1] ?? 0, root));
  }
  const rest = [...data, ...Array<number>(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const factor = rest[i]!;
    divisor.forEach((value, at) => { rest[i + at]! ^= times(value, factor); });
  }
  return rest.slice(data.length);
}

/** Splits the data into blocks, repairs each one, and shuffles them together. */
function addRepair(version: number, data: number[]): number[] {
  const count = BLOCKS[version - 1]!;
  const short = Math.floor(data.length / count);
  const shortBlocks = count - (data.length % count);
  const blocks = Array.from({ length: count }, (_, i) => {
    const start = i * short + Math.max(0, i - shortBlocks);
    return data.slice(start, start + short + (i < shortBlocks ? 0 : 1));
  });
  const repairs = blocks.map((block) => repairFor(block, REPAIR[version - 1]!));
  const shuffle = (lists: number[][]) => Array.from({ length: Math.max(...lists.map((list) => list.length)) }, (_, i) => lists.flatMap((list) => list[i] ?? [])).flat();
  return [...shuffle(blocks), ...shuffle(repairs)];
}

/** Everything that doesn't depend on the text. Places for the format are held with false. */
function frame(version: number): Grid {
  const size = 17 + 4 * version;
  const grid: Grid = Array.from({ length: size }, () => Array<boolean | undefined>(size).fill(undefined));
  const put = (x: number, y: number, dark: boolean) => { if (grid[y] && x >= 0 && x < size) grid[y][x] = dark; };
  const square = (cx: number, cy: number, reach: number, dark: (ring: number) => boolean) => {
    for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) put(cx + x, cy + y, dark(Math.max(Math.abs(x), Math.abs(y))));
  };
  // The format goes next to the big squares, in the same two strips every time.
  for (let i = 0; i < 9; i++) { put(i, 8, false); put(8, i, false); }
  for (let i = 0; i < 8; i++) { put(size - 1 - i, 8, false); put(8, size - 1 - i, false); }
  for (let i = 0; i < size; i++) { put(i, 6, i % 2 === 0); put(6, i, i % 2 === 0); }
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) square(x, y, 4, (ring) => ring !== 2 && ring !== 4);
  const places = smallSquares(version);
  const end = places.at(-1);
  for (const x of places) for (const y of places) if (!((x === 6 && y === 6) || (x === 6 && y === end) || (x === end && y === 6))) square(x, y, 2, (ring) => ring !== 1);
  put(8, size - 8, true);
  if (version >= 7) {
    const bits = (version << 12) | remainder(version, 12, 0x1f25);
    for (let i = 0; i < 18; i++) {
      const [a, b] = [size - 11 + (i % 3), Math.floor(i / 3)];
      put(a, b, ((bits >> i) & 1) === 1);
      put(b, a, ((bits >> i) & 1) === 1);
    }
  }
  return grid;
}

/** The check bits after a version or a format. */
function remainder(value: number, bits: number, divisor: number): number {
  let rest = value;
  for (let i = 0; i < bits; i++) rest = (rest << 1) ^ ((rest >> (bits - 1)) * divisor);
  return rest;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0, (_x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function draw(version: number, data: number[]): boolean[][] {
  const fixed = frame(version);
  const size = fixed.length;
  const plain = fixed.map((row) => [...row]);
  // Two columns at a time from the right, up and down in turn, around the fixed patterns.
  let at = 0;
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i++) {
      const y = up ? size - 1 - i : i;
      for (const x of [right, right - 1]) {
        if (fixed[y]![x] !== undefined) continue;
        plain[y]![x] = ((data[at >> 3] ?? 0) >> (7 - (at & 7)) & 1) === 1;
        at++;
      }
    }
  }
  const drawn = MASKS.map((mask, number) => {
    const grid = plain.map((row, y) => row.map((dark, x) => (fixed[y]![x] === undefined && mask(x, y) ? !dark : dark!)));
    writeFormat(grid, number);
    return grid;
  });
  return drawn.reduce((best, grid) => (hardness(grid) < hardness(best) ? grid : best));
}

/** Which mask was used, twice. Level M is 00. */
function writeFormat(grid: boolean[][], mask: number): void {
  const size = grid.length;
  const bits = ((mask << 10) | remainder(mask, 10, 0x537)) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const dark = ((bits >> i) & 1) === 1;
    if (i < 8) { grid[i < 6 ? i : i + 1]![8] = dark; grid[8]![size - 1 - i] = dark; }
    else { grid[8]![i === 8 ? 7 : 14 - i] = dark; grid[size - 15 + i]![8] = dark; }
  }
}

/** How hard it is to read, by the standard's rules: long runs, solid patches, look-alikes of the big squares, too much of one color. */
function hardness(grid: boolean[][]): number {
  const rows = grid.map((row) => row.map(Number).join(""));
  const columns = grid.map((_, x) => grid.map((row) => Number(row[x])).join(""));
  let score = 0;
  for (const line of [...rows, ...columns]) {
    for (const run of line.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
    score += 40 * (line.match(/(?=10111010000|00001011101)/g) ?? []).length;
  }
  for (let y = 1; y < grid.length; y++) for (let x = 1; x < grid.length; x++) if (new Set([grid[y]![x], grid[y]![x - 1], grid[y - 1]![x], grid[y - 1]![x - 1]]).size === 1) score += 3;
  const share = rows.join("").replaceAll("0", "").length / grid.length ** 2;
  return score + 10 * Math.floor(Math.abs(share - 0.5) * 20);
}
