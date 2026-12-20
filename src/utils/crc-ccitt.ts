/** CRC-16/CCITT-FALSE of `bytes` from `crc`, as the controller computes it over a field. */
export function crcCcitt(bytes: readonly number[], crc = 0xFFFF): number {
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc;
}
