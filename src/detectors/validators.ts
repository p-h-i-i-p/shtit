/** ЕМБГ: DDMMYYYRRBBBK, mod-11 control digit (same scheme as ex-YU JMBG). */
export function isValidEmbg(s: string): boolean {
  if (!/^\d{13}$/.test(s)) return false;
  const d = s.split("").map(Number);
  const dd = d[0] * 10 + d[1];
  const mm = d[2] * 10 + d[3];
  if (dd < 1 || dd > 31 || mm < 1 || mm > 12) return false;
  const w = [7, 6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = w.reduce((acc, wi, i) => acc + wi * d[i], 0);
  let k = 11 - (sum % 11);
  if (k > 9) k = 0;
  return k === d[12];
}

/** Builds a valid fake ЕМБГ (for tests/demo data only). Region 41–49 = Macedonia. */
export function makeEmbg(dd: number, mm: number, yyy: number, region = 45, serial = 123): string {
  const base =
    String(dd).padStart(2, "0") +
    String(mm).padStart(2, "0") +
    String(yyy).padStart(3, "0") +
    String(region).padStart(2, "0") +
    String(serial).padStart(3, "0");
  const d = base.split("").map(Number);
  const w = [7, 6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let k = 11 - (w.reduce((a, wi, i) => a + wi * d[i], 0) % 11);
  if (k > 9) k = 0;
  return base + k;
}

/** IBAN mod-97 check (works for any country; MK IBANs are 19 chars). */
export function isValidIban(raw: string): boolean {
  const s = raw.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  if (s.startsWith("MK") && s.length !== 19) return false;
  const rearranged = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const v = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const c of v) rem = (rem * 10 + Number(c)) % 97;
  }
  return rem === 1;
}

/** Builds a valid fake MK IBAN from a 15-digit BBAN (bank 3 + account 10 + 2). */
export function makeMkIban(bban15: string): string {
  const tmp = bban15 + "MK00";
  let rem = 0;
  for (const ch of tmp) {
    const v = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const c of v) rem = (rem * 10 + Number(c)) % 97;
  }
  const check = String(98 - rem).padStart(2, "0");
  return "MK" + check + bban15;
}

/** Luhn check for payment card numbers. */
export function isValidLuhn(raw: string): boolean {
  const s = raw.replace(/[\s-]/g, "");
  if (!/^\d{13,19}$/.test(s)) return false;
  let sum = 0;
  let dbl = false;
  for (let i = s.length - 1; i >= 0; i--) {
    let n = Number(s[i]);
    if (dbl) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}
