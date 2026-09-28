const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const DIGITS = SMALL.slice(0, 10);
const SCALES = ["", "thousand", "million", "billion", "trillion", "quadrillion", "quintillion", "sextillion", "septillion", "octillion", "nonillion", "decillion"];
const CURRENCY_UNITS = {
  "$": ["dollar", "dollars", "cent", "cents"], "£": ["pound", "pounds", "penny", "pence"],
  "€": ["euro", "euros", "cent", "cents"], "¥": ["yen", "yen", "sen", "sen"],
  "₹": ["rupee", "rupees", "paisa", "paise"], "₽": ["ruble", "rubles", "kopeck", "kopecks"],
  "₩": ["won", "won", "jeon", "jeon"], "₺": ["lira", "lira", "kurus", "kurus"],
  "₫": ["dong", "dong", "hao", "hao"], "₦": ["naira", "naira", "kobo", "kobo"],
  "₪": ["shekel", "shekels", "agora", "agorot"], "₱": ["peso", "pesos", "centavo", "centavos"],
  "฿": ["baht", "baht", "satang", "satang"], "₴": ["hryvnia", "hryvnias", "kopiyka", "kopiykas"],
  "₡": ["colon", "colones", "centimo", "centimos"], "₲": ["guarani", "guaranies", "centimo", "centimos"],
  "₵": ["cedi", "cedis", "pesewa", "pesewas"], "₸": ["tenge", "tenge", "tiyn", "tiyn"],
  "₭": ["kip", "kip", "att", "att"], "₮": ["tugrik", "tugriks", "möngö", "möngö"],
  "₨": ["rupee", "rupees", "paisa", "paise"], "¤": ["currency unit", "currency units", "minor unit", "minor units"],
};
const DEFAULT_EXPANSIONS = new Map([
  ["U.S.", "United States"], ["U.K.", "United Kingdom"], ["U.S.A.", "United States of America"],
  ["km", locale => locale === "en-GB" ? "kilometres" : "kilometers"], ["mi", "miles"], ["ft", "feet"],
  ["mph", "miles per hour"], ["kph", locale => locale === "en-GB" ? "kilometres per hour" : "kilometers per hour"],
  ["kg", "kilograms"], ["lb", "pounds"], ["lbs", "pounds"], ["oz", "ounces"],
  ["No.", "number"], ["vs.", "versus"], ["etc.", "and so on"], ["approx.", "approximately"],
  ["Dr.", "Doctor"], ["Mr.", "Mister"], ["Mrs.", "Missus"], ["Ms.", "Miss"], ["Jr.", "Junior"], ["Sr.", "Senior"],
  ["Jan.", "January"], ["Feb.", "February"], ["Mar.", "March"], ["Apr.", "April"], ["Jun.", "June"],
  ["Jul.", "July"], ["Aug.", "August"], ["Sep.", "September"], ["Sept.", "September"], ["Oct.", "October"],
  ["Nov.", "November"], ["Dec.", "December"],
]);

export const DEFAULT_UNEXPANDED_ABBREVIATIONS = Object.freeze(
  [...DEFAULT_EXPANSIONS.keys()].map(abbreviation => Object.freeze({abbreviation, expansion: DEFAULT_EXPANSIONS.get(abbreviation)})),
);

const ROMAN_CONTEXT = /\b(?:(?:Pope\s+(?:[A-Z][\p{L}'’-]*\s+){0,2})|(?:(?:King|Queen|Emperor|Empress)\s+(?:[A-Z][\p{L}'’-]*\s+)?)|(?:(?:Henry|Louis|Charles|Edward|George|James|Richard|Philip|William|Elizabeth|John|Frederick|Napoleon)\s+)|(?:World\s+War\s+)|(?:Super\s+Bowl\s+)|(?:Part\s+)|(?:Volume\s+)|(?:Chapter\s+))([IVXLCDM]{1,10})\b/gu;
const COMMON_ORDINALS = new Map([[1, "first"], [2, "second"], [3, "third"], [4, "fourth"], [5, "fifth"], [6, "sixth"], [7, "seventh"], [8, "eighth"], [9, "ninth"], [10, "tenth"], [11, "eleventh"], [12, "twelfth"], [13, "thirteenth"], [20, "twentieth"], [30, "thirtieth"], [40, "fortieth"], [50, "fiftieth"], [60, "sixtieth"], [70, "seventieth"], [80, "eightieth"], [90, "ninetieth"]]);
const ROMAN_VALUES = {I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000};

function localeName(locale) {
  return String(locale || "en-US").toLowerCase().startsWith("en-gb") ? "en-GB" : "en-US";
}

function contextKind(context) {
  return typeof context === "string" ? context.toLowerCase() : String(context?.kind || "").toLowerCase();
}

function underThousand(value, locale) {
  const british = locale === "en-GB";
  if (value < 20) return SMALL[value];
  if (value < 100) {
    const tens = TENS[Math.floor(value / 10)], units = value % 10;
    return units ? `${tens}-${SMALL[units]}` : tens;
  }
  const hundreds = `${SMALL[Math.floor(value / 100)]} hundred`, remainder = value % 100;
  if (!remainder) return hundreds;
  return `${hundreds}${british ? " and " : " "}${underThousand(remainder, locale)}`;
}

function cardinalBigInt(value, locale) {
  if (value < 0n) return `negative ${cardinalBigInt(-value, locale)}`;
  if (value === 0n) return "zero";
  const groups = [];
  let remaining = value, index = 0;
  while (remaining > 0n) {
    const group = Number(remaining % 1000n);
    if (group) {
      if (index >= SCALES.length) return value.toString().split("").map(digit => DIGITS[Number(digit)]).join(" ");
      groups.unshift({index, value: group, text: `${underThousand(group, locale)}${SCALES[index] ? ` ${SCALES[index]}` : ""}`});
    }
    remaining /= 1000n;
    index++;
  }
  let result = groups.map(group => group.text).join(", ");
  const last = groups.at(-1);
  if (locale === "en-GB" && groups.length > 1 && last.index === 0 && last.value < 100) {
    const beforeLast = groups.slice(0, -1).map(group => group.text).join(", ");
    result = `${beforeLast} and ${last.text}`;
  }
  return result;
}

function yearWords(value, locale) {
  const year = Number(value);
  if (year >= 1000 && year <= 1999) {
    const century = cardinalBigInt(BigInt(Math.floor(year / 100)), locale);
    const remainder = year % 100;
    if (!remainder) return `${century} hundred`;
    if (remainder < 10) return `${century} oh ${SMALL[remainder]}`;
    return `${century} ${cardinalBigInt(BigInt(remainder), locale)}`;
  }
  if (year >= 2000 && year <= 2009) {
    if (year === 2000) return "two thousand";
    const and = locale === "en-GB" ? " and " : " ";
    return `two thousand${and}${cardinalBigInt(BigInt(year % 2000), locale)}`;
  }
  if (year >= 2010 && year <= 2099) return `twenty ${cardinalBigInt(BigInt(year % 100), locale)}`;
  if (year >= 2100 && year <= 2199) {
    const remainder = year % 100;
    return `twenty-one hundred${remainder ? ` ${cardinalBigInt(BigInt(remainder), locale)}` : ""}`;
  }
  return cardinalBigInt(BigInt(year), locale);
}

function isYear(value, source, index, context, rawLength = value.length) {
  if (context === "year") return /^\d{4}$/.test(value);
  if (context && ["quantity", "money", "phone", "percent", "degree", "ordinal", "fraction", "time"].includes(context)) return false;
  if (!/^\d{4}$/.test(value)) return false;
  const year = Number(value);
  if (year < 1000 || year > 2199) return false;
  const tail = source.slice(index + rawLength);
  if (/^\s*(?:dollars?|pounds?|euros?|yen|rupees?|people|items|feet|foot|miles?|kilomet(?:er|re)s?|years?|percent|per cent|degrees?)/i.test(tail)) return false;
  const head = source.slice(Math.max(0, index - 32), index);
  if (/(?:total|count|number|population|weighs?|measures?)\s*$/i.test(head)) return false;
  return true;
}

function numberWords(raw, locale, {context = "", source = "", index = 0} = {}) {
  const original = String(raw);
  const signToken = /^[+\-−]/.exec(original)?.[0] || "";
  const sign = signToken === "-" || signToken === "−" ? "negative " : signToken === "+" ? "positive " : "";
  const unsignedRaw = original.replace(/^[+\-−]/, "");
  const unsigned = unsignedRaw.replaceAll(",", "");
  if (unsigned.includes(".")) {
    const [whole, fraction] = unsigned.split(".");
    return `${sign}${cardinalBigInt(BigInt(whole || "0"), locale)} point ${fraction.split("").map(digit => DIGITS[Number(digit)]).join(" ")}`;
  }
  if (isYear(unsigned, source, index + signToken.length, context, unsignedRaw.length)) return `${sign}${yearWords(unsigned, locale)}`;
  return `${sign}${cardinalBigInt(BigInt(unsigned || "0"), locale)}`;
}

function ordinalWords(value, locale) {
  const number = BigInt(String(value).replaceAll(",", ""));
  if (number < 0n) return `negative ${ordinalWords(String(-number), locale)}`;
  const numeric = Number(number);
  if (COMMON_ORDINALS.has(numeric)) return COMMON_ORDINALS.get(numeric);
  if (numeric < 100) {
    const tens = Math.floor(numeric / 10) * 10, units = numeric % 10;
    return `${underThousand(tens, locale)}-${COMMON_ORDINALS.get(units) || "th"}`;
  }
  const cardinal = cardinalBigInt(number, locale);
  const last = cardinal.match(/[a-z]+$/)?.[0] || "";
  const ordinal = COMMON_ORDINALS.get(numeric % 100) || (numeric % 10 === 1 ? "first" : numeric % 10 === 2 ? "second" : numeric % 10 === 3 ? "third" : `${last}th`);
  return cardinal.slice(0, cardinal.length - last.length) + ordinal;
}

function romanValue(roman) {
  let value = 0;
  const normalized = roman.toUpperCase();
  for (let index = 0; index < normalized.length; index++) {
    const current = ROMAN_VALUES[normalized[index]], next = ROMAN_VALUES[normalized[index + 1]] || 0;
    value += current < next ? -current : current;
  }
  if (!value || value > 3999) return null;
  const encoded = toRoman(value);
  return encoded === normalized ? value : null;
}

function toRoman(value) {
  const parts = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let remaining = value, result = "";
  for (const [amount, symbol] of parts) while (remaining >= amount) { result += symbol; remaining -= amount; }
  return result;
}

function abbreviationEntries(list, locale) {
  if (list !== undefined && !Array.isArray(list)) throw new TypeError("abbreviations must be an array");
  const entries = new Map(DEFAULT_UNEXPANDED_ABBREVIATIONS.map(entry => [entry.abbreviation.toLowerCase(), entry]));
  for (const entry of list || []) {
    const abbreviation = typeof entry === "string" ? entry : entry?.abbreviation || entry?.abbr;
    const configuredExpansion = typeof entry === "object" ? entry.expansion : undefined;
    if (!abbreviation || typeof abbreviation !== "string") throw new TypeError("each abbreviation needs an abbreviation string");
    const base = entries.get(abbreviation.toLowerCase());
    entries.set(abbreviation.toLowerCase(), {abbreviation, expansion: configuredExpansion ?? base?.expansion ?? abbreviation.replace(/\.$/, "")});
  }
  return [...entries.values()].map(({abbreviation, expansion}) => ({
    abbreviation,
    expansion: String(typeof expansion === "function" ? expansion(locale) : expansion),
  })).sort((left, right) => right.abbreviation.length - left.abbreviation.length);
}

function escapeRegExp(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

function replaceAbbreviations(text, entries) {
  let result = text;
  for (const {abbreviation, expansion} of entries) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(abbreviation)}(?![\\p{L}\\p{N}])`, "giu");
    result = result.replace(pattern, expansion);
  }
  return result;
}

function replaceRomanNames(text, locale) {
  return text.replace(ROMAN_CONTEXT, (whole, roman, offset) => {
    const value = romanValue(roman);
    if (!value) return whole;
    const prefix = whole.slice(0, whole.length - roman.length);
    const isWar = /World\s+War\s+$/i.test(prefix);
    const spoken = isWar ? cardinalBigInt(BigInt(value), locale) : `the ${ordinalWords(String(value), locale)}`;
    return `${prefix}${spoken}`;
  });
}

function phoneWords(value) {
  return (String(value).match(/\d+/g) || []).map(group => group.split("").map(digit => DIGITS[Number(digit)]).join(" ")).join(", ");
}

function expandShortRangeEnd(start, end) {
  if (!/^\d{4}$/.test(start) || !/^\d{1,2}$/.test(end)) return end;
  const width = end.length, factor = 10 ** width, startNumber = Number(start);
  let candidate = Math.floor(startNumber / factor) * factor + Number(end);
  while (candidate < startNumber) candidate += factor;
  return String(candidate);
}

function currencyWords(symbol, amount, scale, locale, source, index) {
  const [singular, plural, minorSingular, minorPlural] = CURRENCY_UNITS[symbol] || CURRENCY_UNITS["¤"];
  const sign = /^[−-]/.test(amount) ? "negative " : amount.startsWith("+") ? "positive " : "";
  const unsigned = amount.replace(/^[+\-−]/, "");
  if (scale) return `${sign}${numberWords(unsigned, locale, {context: "quantity", source, index})} ${scale} ${plural}`;
  if (unsigned.includes(".")) {
    const [whole, decimal] = unsigned.split(".");
    if (decimal.length <= 2 && decimal.length > 0) {
      const cents = decimal.padEnd(2, "0");
      const wholeNumber = BigInt(whole.replaceAll(",", "") || "0");
      const centsNumber = BigInt(cents);
      const major = `${cardinalBigInt(wholeNumber, locale)} ${wholeNumber === 1n ? singular : plural}`;
      if (!centsNumber) return `${sign}${major}`;
      return `${sign}${major} and ${cardinalBigInt(centsNumber, locale)} ${symbol === "£" ? (centsNumber === 1n ? minorSingular : minorPlural) : `${centsNumber === 1n ? minorSingular : minorPlural}`}`;
    }
  }
  const numeric = BigInt(unsigned.replaceAll(",", "").split(".")[0] || "0");
  return `${sign}${cardinalBigInt(numeric, locale)} ${numeric === 1n ? singular : plural}`;
}

function protect(replacements, value) {
  const code = replacements.length;
  if (code >= 0xe000) throw new RangeError("spoken text contains too many numeric tokens");
  replacements.push(value);
  return `\u0000${String.fromCharCode(0xe000 + code)}\u0000`;
}

function restore(text, replacements) {
  return text.replace(/\u0000([\uE000-\uF8FF])\u0000/g, (_whole, character) => replacements[character.charCodeAt(0) - 0xe000]);
}

export function toSpokenText(text, {locale = "en-US", context = "", abbreviations} = {}) {
  const normalizedLocale = localeName(locale), kind = contextKind(context), entries = abbreviationEntries(abbreviations, normalizedLocale);
  let result = replaceRomanNames(replaceAbbreviations(String(text ?? ""), entries), normalizedLocale);
  const replacements = [];

  const phonePattern = /(?<!\p{N})(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\p{N})|(?<!\p{N})\d{3}[\s.-]\d{4}(?!\p{N})/gu;
  result = result.replace(phonePattern, match => protect(replacements, phoneWords(match)));
  if (kind === "phone") result = result.replace(/(?<!\p{N})\d{7,15}(?!\p{N})/gu, match => protect(replacements, phoneWords(match)));

  const rangePattern = /(?<![\p{L}\p{N}])([+\-−]?\d[\d,]*(?:\.\d+)?)\s*([–—-])\s*([+\-−]?\d[\d,]*(?:\.\d+)?)(?![\p{L}\p{N}])/gu;
  result = result.replace(rangePattern, (whole, first, _dash, second, offset) => {
    const left = first.replace(/^[+\-−]/, ""), right = second.replace(/^[+\-−]/, "");
    const expandedEnd = expandShortRangeEnd(left, right);
    const firstWords = numberWords(first, normalizedLocale, {context: /^\d{4}$/.test(left) ? "year" : kind, source: result, index: offset});
    const secondWords = numberWords(second.startsWith("-") || second.startsWith("−") || second.startsWith("+") ? second : expandedEnd, normalizedLocale, {context: /^\d{4}$/.test(left) ? "year" : kind, source: result, index: offset + first.length + whole.indexOf(second)});
    return protect(replacements, `${firstWords} to ${secondWords}`);
  });

  const currencyPattern = /(?<![\p{L}\p{N}])(?:(\p{Sc})\s*([+\-−]?\d[\d,]*(?:\.\d+)?)|([+\-−]?\d[\d,]*(?:\.\d+)?)\s*(\p{Sc}))(?:\s+(thousand|million|billion|trillion))?(?![\p{L}\p{N}])/gu;
  result = result.replace(currencyPattern, (whole, leadingSymbol, leadingAmount, trailingAmount, trailingSymbol, scale, offset) => {
    const symbol = leadingSymbol || trailingSymbol, amount = leadingAmount || trailingAmount;
    return protect(replacements, currencyWords(symbol, amount, scale?.toLowerCase(), normalizedLocale, result, offset));
  });

  const percentPattern = /(?<![\p{L}\p{N}])([+\-−]?\d[\d,]*(?:\.\d+)?)\s*%(?!\p{L})/gu;
  result = result.replace(percentPattern, (whole, number, offset) => protect(replacements, `${numberWords(number, normalizedLocale, {context: "percent", source: result, index: offset})} percent`));

  const degreePattern = /(?<![\p{L}\p{N}])([+\-−]?\d[\d,]*(?:\.\d+)?)\s*°\s*([CF])?/giu;
  result = result.replace(degreePattern, (whole, number, unit, offset) => {
    const value = numberWords(number, normalizedLocale, {context: "degree", source: result, index: offset});
    const singular = /^\+?0?1(?:\.0+)?$/.test(number.replaceAll(",", ""));
    const unitName = unit ? (unit.toUpperCase() === "C" ? " Celsius" : " Fahrenheit") : "";
    return protect(replacements, `${value}${singular ? " degree" : " degrees"}${unitName}`);
  });

  const timePattern = /(?<![\p{L}\p{N}])([01]?\d|2[0-3]):([0-5]\d)(?:\s*(a\.m\.|p\.m\.|am|pm))?(?!\p{L})/giu;
  result = result.replace(timePattern, (_whole, hourText, minuteText, meridiem) => {
    const hour = Number(hourText), minute = Number(minuteText), suffix = String(meridiem || "").toLowerCase().replaceAll(".", "");
    if (suffix === "am" && hour === 12 && minute === 0) return protect(replacements, "midnight");
    if (suffix === "pm" && hour === 12 && minute === 0) return protect(replacements, "noon");
    const hourWords = cardinalBigInt(BigInt(hour), normalizedLocale);
    const minuteWords = minute === 0 ? "o'clock" : minute < 10 ? `oh ${DIGITS[minute]}` : cardinalBigInt(BigInt(minute), normalizedLocale);
    const dayPart = suffix === "am" ? " in the morning" : suffix === "pm" ? " in the afternoon" : "";
    return protect(replacements, `${hourWords} ${minuteWords}${dayPart}`);
  });

  const mixedFractionPattern = /(?<![\p{L}\p{N}])([+\-−]?\d+)\s+(\d+)\s*\/\s*(\d+)(?![\p{L}\p{N}])/gu;
  result = result.replace(mixedFractionPattern, (_whole, whole, numerator, denominator) => protect(replacements, `${numberWords(whole, normalizedLocale, {context: "quantity"})} and ${fractionWords(numerator, denominator, normalizedLocale)}`));
  const fractionPattern = /(?<![\p{L}\p{N}])([+\-−]?\d+)\s*\/\s*(\d+)(?![\p{L}\p{N}])/gu;
  result = result.replace(fractionPattern, (_whole, numerator, denominator) => protect(replacements, fractionWords(numerator, denominator, normalizedLocale)));

  const ordinalPattern = /(?<![\p{L}\p{N}])([+\-−]?\d[\d,]*)(st|nd|rd|th)\b/giu;
  result = result.replace(ordinalPattern, (_whole, number) => protect(replacements, ordinalWords(number, normalizedLocale)));

  const numberPattern = /(?<![\p{L}\p{N}])([+\-−]?\d[\d,]*(?:\.\d+)?)(?![\p{L}\p{N}])/gu;
  result = result.replace(numberPattern, (whole, number, offset) => {
    if (kind === "phone") return protect(replacements, phoneWords(number));
    return protect(replacements, numberWords(number, normalizedLocale, {context: kind, source: result, index: offset}));
  });

  result = result.replace(/&/g, " and ").replace(/±/g, " plus or minus ").replace(/~/g, "approximately ");
  result = result.replace(/\//g, " or ").replace(/°/g, " degrees ").replace(/%/g, " percent ");
  result = result.replace(/\p{Sc}/gu, symbol => `${CURRENCY_UNITS[symbol]?.[1] || "currency units"} `);
  return restore(result, replacements).replace(/[ \t]+/g, " ").replace(/\s+([,.;:!?])/g, "$1").replace(/([,;:])(?=\S)/g, "$1 ").trim();
}

function fractionWords(numeratorText, denominatorText, locale) {
  const numerator = BigInt(numeratorText.replace(/^[+\-−]/, "")), denominator = Number(denominatorText);
  const sign = /^[\-−]/.test(numeratorText) ? "negative " : numeratorText.startsWith("+") ? "positive " : "";
  const names = {2: "half", 3: "third", 4: "quarter", 5: "fifth", 6: "sixth", 7: "seventh", 8: "eighth", 9: "ninth", 10: "tenth", 12: "twelfth", 16: "sixteenth", 20: "twentieth", 100: "hundredth"};
  if (!denominator) return `${sign}${cardinalBigInt(numerator, locale)} over zero`;
  const name = names[denominator] || ordinalWords(String(denominator), locale);
  const count = numerator === 1n ? cardinalBigInt(numerator, locale) : cardinalBigInt(numerator, locale);
  const plural = numerator === 1n ? name : name === "half" ? "halves" : `${name}s`;
  return `${sign}${count} ${plural}`;
}

function romanFindings(text) {
  const matches = [];
  for (const match of text.matchAll(ROMAN_CONTEXT)) {
    const roman = match[1], start = match.index + match[0].lastIndexOf(roman), value = romanValue(roman);
    if (value) matches.push({start, end: start + roman.length, token: roman});
  }
  return matches;
}

function abbreviationFindings(text, entries) {
  const matches = [];
  for (const {abbreviation} of entries) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(abbreviation)}(?![\\p{L}\\p{N}])`, "giu");
    for (const match of text.matchAll(pattern)) matches.push({start: match.index, end: match.index + match[0].length, token: match[0]});
  }
  return matches;
}

function rangeFindings(text) {
  const pattern = /(?<![\p{L}\p{N}])[-+−]?\d[\d,]*(?:\.\d+)?\s*[–—-]\s*[-+−]?\d[\d,]*(?:\.\d+)?(?![\p{L}\p{N}])/gu;
  return [...text.matchAll(pattern)].map(match => ({start: match.index, end: match.index + match[0].length, token: match[0], type: "range"}));
}

function specialNumericFindings(text) {
  const matches = [];
  const patterns = [
    ["currency", /(?<![\p{L}\p{N}])(?:\p{Sc}\s*[+\-−]?\d[\d,]*(?:\.\d+)?|[+\-−]?\d[\d,]*(?:\.\d+)?\s*\p{Sc})/gu],
    ["percent", /(?<![\p{L}\p{N}])[+\-−]?\d[\d,]*(?:\.\d+)?\s*%(?!\p{L})/gu],
    ["degree", /(?<![\p{L}\p{N}])[+\-−]?\d[\d,]*(?:\.\d+)?\s*°\s*[CF]?/giu],
    ["time", /(?<![\p{L}\p{N}])(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:a\.m\.|p\.m\.|am|pm))?(?!\p{L})/giu],
    ["phone_number", /(?<!\p{N})(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\p{N})|(?<!\p{N})\d{3}[\s.-]\d{4}(?!\p{N})/gu],
    ["ordinal", /(?<![\p{L}\p{N}])[+\-−]?\d[\d,]*(?:st|nd|rd|th)\b/giu],
    ["fraction", /(?<![\p{L}\p{N}])[+\-−]?\d+\s*\/\s*\d+(?![\p{L}\p{N}])/gu],
  ];
  for (const [type, pattern] of patterns) {
    for (const match of text.matchAll(pattern)) matches.push({start: match.index, end: match.index + match[0].length, token: match[0], type});
  }
  return matches;
}

const SYMBOLS = [
  ["ampersand", /&/gu, "Replace the ampersand with the word ‘and’."],
  ["slash", /\//gu, "Write the intended relationship in words."],
  ["tilde", /~/gu, "Write ‘approximately’ in words."],
  ["plus_minus", /±/gu, "Write ‘plus or minus’ in words."],
  ["degree_symbol", /°/gu, "Write ‘degree’ or ‘degrees’ in words."],
  ["percent_symbol", /%/gu, "Write ‘percent’ in words."],
  ["currency_symbol", /\p{Sc}/gu, "Write the currency name in words."],
];

const TYPE_MESSAGES = {
  currency: "currency notation is not spoken-word text", percent: "percent notation is not spoken-word text",
  degree: "degree notation is not spoken-word text", time: "time notation is not spoken-word text",
  phone_number: "phone-like digits are not spoken-word text", ordinal: "digit-based ordinal is not spoken-word text",
  fraction: "fraction notation is not spoken-word text", range: "numeric range is not spoken-word text",
  roman_numeral: "ambiguous Roman numeral is not spoken-word text", abbreviation: "abbreviation must be expanded",
  digit: "digit is not allowed in spoken text", ampersand: "ampersand is not allowed in spoken text",
  slash: "slash is not allowed in spoken text", tilde: "tilde is not allowed in spoken text",
  plus_minus: "plus/minus symbol is not allowed in spoken text", degree_symbol: "degree symbol is not allowed in spoken text",
  percent_symbol: "percent symbol is not allowed in spoken text", currency_symbol: "currency symbol is not allowed in spoken text",
};

export function validateSpokenText(text, {locale = "en-US", abbreviations, context = ""} = {}) {
  const source = String(text ?? ""), normalizedLocale = localeName(locale), entries = abbreviationEntries(abbreviations, normalizedLocale), found = [];
  const covered = new Uint8Array(source.length);
  const add = (type, match) => {
    found.push({type, token: match.token, start: match.start, end: match.end, message: TYPE_MESSAGES[type] || TYPE_MESSAGES.digit});
    for (let index = match.start; index < match.end; index++) covered[index] = 1;
  };

  for (const match of rangeFindings(source)) add("range", match);
  for (const match of specialNumericFindings(source)) {
    if (found.some(item => item.type === "range" && match.start < item.end && match.end > item.start)) continue;
    add(match.type, match);
  }
  for (const match of romanFindings(source)) add("roman_numeral", match);
  for (const match of abbreviationFindings(source, entries)) add("abbreviation", match);

  for (const [type, pattern] of SYMBOLS) {
    for (const match of source.matchAll(pattern)) {
      if (covered[match.index]) continue;
      add(type, {start: match.index, end: match.index + match[0].length, token: match[0]});
    }
  }

  const digitPattern = /\p{Nd}+/gu;
  for (const match of source.matchAll(digitPattern)) {
    if ([...Array(match[0].length)].some((_, offset) => covered[match.index + offset])) continue;
    add("digit", {start: match.index, end: match.index + match[0].length, token: match[0]});
  }

  const lines = source.split(/\r?\n/);
  const output = found.map(item => {
    const before = source.slice(0, item.start), line = before.split(/\r?\n/).length;
    const column = item.start - Math.max(before.lastIndexOf("\n"), before.lastIndexOf("\r"));
    const lineText = lines[line - 1] ?? "";
    return {...item, line, column, lineText, suggestion: toSpokenText(lineText, {locale: normalizedLocale, context, abbreviations})};
  });
  return output.sort((left, right) => left.start - right.start || left.end - right.end);
}

export function formatSpokenTextFinding(finding, {label = "text", line = finding.line} = {}) {
  return `${label}:${line} [${finding.type}] ${finding.message}; suggestion: ${finding.suggestion}`;
}

export function assertSpokenTextAllowed(text, {label = "text", ...options} = {}) {
  const findings = validateSpokenText(text, options);
  if (findings.length) throw new Error(`SPOKEN TEXT REFUSED:\n- ${findings.map(finding => formatSpokenTextFinding(finding, {label})).join("\n- ")}`);
  return text;
}

const lexiconKey = value => String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Validate the channel-owned pronunciation list used by narration review. */
export function validatePronunciationLexicon(entries) {
  if (!Array.isArray(entries)) return ["pronunciationLexicon must be an array"];
  const errors = [], seen = new Set();
  for (const [index, entry] of entries.entries()) {
    const label = `pronunciationLexicon[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) { errors.push(`${label} must be an object`); continue; }
    if (typeof entry.term !== "string" || !entry.term.trim()) errors.push(`${label}.term must be a non-empty string`);
    if (typeof entry.pronunciation !== "string" || !entry.pronunciation.trim()) errors.push(`${label}.pronunciation must be a non-empty spoken guide`);
    if (entry.asrVariants !== undefined && (!Array.isArray(entry.asrVariants) || entry.asrVariants.some(value => typeof value !== "string" || !value.trim()))) errors.push(`${label}.asrVariants must be an array of non-empty strings`);
    const key = lexiconKey(entry.term);
    if (key && seen.has(key)) errors.push(`${label}.term duplicates an earlier lexicon entry`);
    if (key) seen.add(key);
  }
  return errors;
}

/** Compare channel lexicon terms present in the script with the current narration ASR text. */
export function comparePronunciationLexicon(scriptText, asrText, entries) {
  const errors = validatePronunciationLexicon(entries);
  if (errors.length) throw new Error(errors.join("; "));
  if (!String(scriptText || "").trim() || !String(asrText || "").trim()) throw new Error("script and ASR transcript are required for pronunciation comparison");
  const script = ` ${lexiconKey(scriptText)} `, asr = ` ${lexiconKey(asrText)} `;
  const checks = [];
  for (const entry of entries) {
    const term = lexiconKey(entry.term);
    if (!term || !script.includes(` ${term} `)) continue;
    const variants = (entry.asrVariants || []).map(lexiconKey).filter(Boolean);
    const recognizedVariant = variants.find(variant => asr.includes(` ${variant} `));
    const recognizedCanonical = asr.includes(` ${term} `);
    const status = recognizedCanonical ? "pass" : recognizedVariant ? "possible-mispronunciation" : "missing-from-asr";
    checks.push({term: entry.term, expectedPronunciation: entry.pronunciation, status, recognizedAs: recognizedVariant || (recognizedCanonical ? entry.term : null)});
  }
  return {checked: checks.length, passed: checks.every(row => row.status === "pass"), checks, findings: checks.filter(row => row.status !== "pass")};
}
