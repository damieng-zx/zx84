/**
 * The 64 character shapes inside the 8244 and 8245: 512 bytes, the same in both.
 *
 * Taken from a picture of the whole set that its author placed in the public
 * domain (Whipmywillows, "Magnavox Odyssey 2 Character Set", Wikimedia Commons).
 * Three rows of the picture are drawn wrongly. With those put right, the bytes
 * have the CRC (`b46a3f31`) and the SHA-1 published for a dump of the chip.
 *
 * Seven rows of eight dots each, top first, bit 7 on the left. The eighth row of
 * every character is blank.
 */

const SHAPES: readonly string[] = [
  '7CC6C6C6C6C67C', '1838181818183C', '3C660C1830607E', '7CC6063C06C67C', // 0 1 2 3
  'CCCCCCFE0C0C0C', 'FEC0C07C06C67C', '7CC6C0FCC6C67C', 'FE060C183060C0', // 4 5 6 7
  '7CC6C67CC6C67C', '7CC6C67E06C67C', '00181800181800', '187E587E1A7E18', // 8 9 : $
  '00000000000000', '3C660C18180018', 'C0C0C0C0C0C0FE', 'FCC6C6FCC0C0C0', // space ? L P
  '0018187E181800', 'C6C6C6D6FEEEC6', 'FEC0C0F8C0C0FE', 'FCC6C6FCD8CCC6', // + W E R
  '7E181818181818', 'C6C6C6C6C6C67C', '3C18181818183C', '7CC6C6C6C6C67C', // T U I O
  '7CC6C6C6DECC76', '7CC6C07C06C67C', 'FCC6C6C6C6C6FC', 'FEC0C0F8C0C0C0', // Q S D F
  '7CC6C0C0CEC67E', 'C6C6C6FEC6C6C6', '0606060606C67C', 'C6CCD8F0D8CCC6', // G H J K
  '386CC6C6FEC6C6', '7E060C1830607E', 'C6C66C386CC6C6', '7CC6C0C0C0C67C', // A Z X C
  'C6C6C6C6C66C38', 'FCC6C6FCC6C6FC', 'C6EEFED6C6C6C6', '00000000003838', // V B M .
  '0000007E000000', '00663C183C6600', '0018007E001800', '00007C007C0000', // - × ÷ =
  '6666663C181818', 'C6E6F6FEDECEC6', '03060C183060C0', 'FFFFFFFFFFFFFF', // Y N / block
  'CEDBDBDBDBDBCE', '00003C7E7E7E3C', '1C1C181E18181C', '1C1C181E183426', // 10, ball, man right, walking
  '38381878182C64', '38381878181838', '00180CFE0C1800', '183C7EFFFF1818', // man left walking, man left, arrow, tree
  '03070F1F3F7FFF', 'C0E0F0F8FCFEFF', '383812FEB8286C', 'C06030180C0603', // slopes, man facing, backslash
  '00000C0808FF7E', '000363FFFF1808', '0000001038FF7E', '000000066EFF7E', // ships and a plane
];

export function characterSet(): Uint8Array {
  const out = new Uint8Array(512);
  SHAPES.forEach((shape, i) => {
    for (let row = 0; row < 7; row++) out[i * 8 + row] = parseInt(shape.slice(row * 2, row * 2 + 2), 16);
  });
  return out;
}
