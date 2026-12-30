import { expect, test } from "vitest";
import { qrCode, qrPath } from "./qr.ts";

// What another program (python-qrcode 8, level M, bytes) draws for the same
// text and size. It shares no code with ours, so matching it square by square
// means that the size, the repair bytes, the order and the format are right.
const LINK = "otpauth://totp/Groundroot:maya%40quillmere.example?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Groundroot";
const SMALL = [
  "111111100010001111111",
  "100000101110001000001",
  "101110100111101011101",
  "101110100110001011101",
  "101110101011101011101",
  "100000100001001000001",
  "111111101010101111111",
  "000000000110000000000",
  "101010100000100010010",
  "110100011111001111001",
  "101111100011010110011",
  "011110011001100110001",
  "111011110101000010011",
  "000000001110001010111",
  "111111100100110111011",
  "100000100010000100011",
  "101110101100110111000",
  "101110100111000110010",
  "101110101111001111101",
  "100000100011110110010",
  "111111101011001100011",
];
const print = async (grid: boolean[][]) => {
  const text = grid.map((row) => row.map(Number).join("")).join("\n");
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

test("a small code is right, square by square", () => {
  expect(qrCode("groundroot")!.map((row) => row.map(Number).join(""))).toEqual(SMALL);
});

test("larger codes match too: one block, several blocks of two lengths, and past byte 255", async () => {
  for (const [text, size, sum] of [
    [LINK, 45, "5cdbbb357c522f781362dd38503bf774256da145e5e5d1473d3c5dc612a6311e"],
    [`${LINK}&note=${"é1".repeat(40)}`, 61, "76aac153cdf6dabfb0cc3ffa591903696f95ca6a5518fee75a3bba84bc031f68"],
    [LINK + "a".repeat(400), 89, "0f3c5d432dbab894f1dafecef6c9386d78e502811b6082acaacba3fb4f3d62e3"],
  ] as const) {
    const grid = qrCode(text)!;
    expect(grid.length).toBe(size);
    expect(await print(grid)).toBe(sum);
  }
});

test("it takes the smallest size that fits, and says when nothing does", () => {
  // The standard's own limits for bytes at level M.
  for (const [version, most] of [[1, 14], [6, 106], [7, 122], [9, 180], [10, 213], [20, 666]] as const) {
    expect(qrCode("a".repeat(most))!.length).toBe(17 + 4 * version);
    expect(qrCode("a".repeat(most + 1))?.length).toBe(version === 20 ? undefined : 21 + 4 * version);
  }
  // The longest email there can be still gets a picture.
  expect(qrCode(LINK.replace("maya", "%2B".repeat(150)))).not.toBeNull();
});

test("the drawing covers exactly the dark squares", () => {
  expect(qrPath([[true, true, false], [false, true, true]])).toBe("M0 0h2v1h-2zM1 1h2v1h-2z");
});
