const currencies = {
  0: "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF",
  2: "AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BMD BND BOB BOV BRL BSD BTN BWP BYN BZD CAD CDF CHE CHF CHW CNY COP COU CRC CUP CVE CZK DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GTQ GYD HKD HNL HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD KZT LAK LBP LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TOP TRY TTD TWD TZS UAH USD USN UYU UZS VED VES WST XAD XCD XCG YER ZAR ZMW ZWG",
  3: "BHD IQD JOD KWD LYD OMR TND",
  4: "CLF UYW",
};
const digits = new Map(Object.entries(currencies).flatMap(([places, codes]) => codes.split(" ").map(code => [code, Number(places)])));
const maximum = BigInt(Number.MAX_SAFE_INTEGER);

function integer(value) {
  if (!Number.isSafeInteger(value)) throw new RangeError("An exact integer is required");
  return value;
}

function bounded(value) {
  if (value < -maximum || value > maximum) throw new RangeError("Money amount exceeds the exact integer range");
  return Number(value) || 0;
}

function rounded(numerator, denominator) {
  const sign = numerator < 0n ? -1n : 1n, absolute = numerator * sign;
  return sign * (absolute / denominator + (absolute % denominator * 2n >= denominator ? 1n : 0n));
}

export function currencyDigits(currency) {
  if (!digits.has(currency)) throw new RangeError("Unsupported currency");
  return digits.get(currency);
}

export function moneyValue(amountMinor, currency) {
  integer(amountMinor);
  currencyDigits(currency);
  return { amountMinor: amountMinor || 0, currency };
}

export function validateMoney(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || Object.keys(value).length !== 2 || !Object.hasOwn(value, "amountMinor") || !Object.hasOwn(value, "currency")) {
    throw new TypeError("Money has exactly amountMinor and currency");
  }
  return moneyValue(value.amountMinor, value.currency);
}

export function addMoney(left, right) {
  const a = validateMoney(left), b = validateMoney(right);
  if (a.currency !== b.currency) throw new RangeError("Currencies do not match");
  return moneyValue(bounded(BigInt(a.amountMinor) + BigInt(b.amountMinor)), a.currency);
}

export function scaleMoney(value, numerator, denominator = 1) {
  const amount = validateMoney(value);
  integer(numerator); integer(denominator);
  if (denominator < 1) throw new RangeError("The denominator must be positive");
  return moneyValue(bounded(rounded(BigInt(amount.amountMinor) * BigInt(numerator), BigInt(denominator))), amount.currency);
}

export function moneyFromDecimal(decimal, currency) {
  const places = currencyDigits(currency);
  if (typeof decimal !== "string" || decimal.length > 100 || !/^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/u.test(decimal)) {
    throw new TypeError("An ungrouped decimal string is required");
  }
  const negative = decimal.startsWith("-"), [whole, fraction = ""] = decimal.replace(/^-/, "").split(".");
  const numerator = BigInt(whole + fraction) * 10n ** BigInt(places) * (negative ? -1n : 1n);
  return moneyValue(bounded(rounded(numerator, 10n ** BigInt(fraction.length))), currency);
}

export function moneyToDecimal(value) {
  const amount = validateMoney(value), places = currencyDigits(amount.currency);
  const text = String(Math.abs(amount.amountMinor)).padStart(places + 1, "0"), sign = amount.amountMinor < 0 ? "-" : "";
  return sign + (places ? text.slice(0, -places) + "." + text.slice(-places) : text);
}

export function allocateMoney(value, weights) {
  const amount = validateMoney(value);
  if (!Array.isArray(weights) || !weights.length || weights.length > 1000
      || weights.some(weight => !Number.isSafeInteger(weight) || weight < 0)) throw new RangeError("Invalid allocation weights");
  const total = weights.reduce((sum, weight) => sum + BigInt(weight), 0n);
  if (!total) throw new RangeError("A positive weight is required");
  const absolute = BigInt(Math.abs(amount.amountMinor)), sign = amount.amountMinor < 0 ? -1n : 1n;
  const parts = weights.map((weight, index) => ({ index, amount: absolute * BigInt(weight) / total, remainder: absolute * BigInt(weight) % total }));
  let remainder = absolute - parts.reduce((sum, part) => sum + part.amount, 0n);
  const ordered = [...parts].sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (const part of ordered) if (remainder > 0n) { part.amount++; remainder--; }
  return parts.map(part => moneyValue(bounded(sign * part.amount), amount.currency));
}
