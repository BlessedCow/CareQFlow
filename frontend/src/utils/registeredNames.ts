function normalizeName(value: string): string {
  return value.trim().replace(/\s+/gu, " ").toLowerCase();
}

export function findRegisteredName(
  value: string,
  options: readonly string[]
): string | undefined {
  const normalized = normalizeName(value);
  if (!normalized) return undefined;
  return options.find((option) => normalizeName(option) === normalized);
}

function comparisonKey(value: string): string {
  return normalizeName(value).replace(/[\s\p{P}]/gu, "");
}

function insuranceVariantKey(value: string): string | undefined {
  const normalized = normalizeName(value);
  const pattern = /\b(?:bcbs|blue cross blue shield)\b/u;
  if (!pattern.test(normalized)) return undefined;
  return normalized.replace(pattern, "blue cross blue shield")
    .replace(/\bblue shield of (?=[a-z]{2}$)/u, "blue shield ");
}

export function findInsuranceNameVariants(
  value: string,
  options: readonly string[]
): string[] {
  const key = insuranceVariantKey(value);
  if (!key) return [];
  return [...new Set(options)].filter((option) =>
    normalizeName(option) !== normalizeName(value) && insuranceVariantKey(option) === key
  );
}

// Adjacent transpositions count as one spelling error.
function spellingDistance(a: string, b: string): number {
  let earlier: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + Number(a[i - 1] !== b[j - 1])
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        current[j] = Math.min(current[j], earlier[j - 2] + 1);
      }
    }
    earlier = previous;
    previous = current;
  }
  return previous[b.length];
}

export function suggestRegisteredName(
  value: string,
  options: readonly string[],
  category?: "facility" | "insurance"
): string | undefined {
  if (findRegisteredName(value, options) || value.length > 160) return undefined;
  if (category === "insurance") {
    const variants = findInsuranceNameVariants(value, options);
    if (variants.length > 0) return variants.length === 1 ? variants[0] : undefined;
  }
  const key = comparisonKey(value);
  if (key.length < 4) return undefined;
  const maxDistance = key.length >= 8 ? 2 : 1;
  let best: string | undefined;
  let bestDistance = maxDistance + 1;
  let tied = false;
  for (const option of new Set(options)) {
    if (option.length > 160) continue;
    const candidate = comparisonKey(option);
    if (candidate.length < 4 || Math.abs(key.length - candidate.length) > maxDistance) continue;
    // Avoid suggesting a name with different numeric plan or location identifiers.
    if ((key.match(/\d+/g) ?? []).join("|") !== (candidate.match(/\d+/g) ?? []).join("|")) continue;
    if (category === "insurance") {
      const insuranceKey = insuranceVariantKey(value);
      const optionKey = insuranceVariantKey(option);
      if (insuranceKey && optionKey) {
        const region = (name: string) => name.match(/\bblue shield(?: of)? ([a-z]{2})$/u)?.[1];
        if (region(insuranceKey) !== region(optionKey)) continue;
      }
    }
    const distance = spellingDistance(key, candidate);
    if (distance < bestDistance) {
      best = option;
      bestDistance = distance;
      tied = false;
    } else if (distance === bestDistance) {
      tied = true;
    }
  }
  return tied ? undefined : best;
}
