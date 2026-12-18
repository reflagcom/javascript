import type {
  EffectiveFlagFilter,
  FlagTargeting,
} from "@reflag/management-sdk";

const OPERATORS: Record<string, string> = {
  IS: "is",
  IS_NOT: "is not",
  ANY_OF: "is any of",
  NOT_ANY_OF: "is none of",
  CONTAINS: "contains",
  NOT_CONTAINS: "doesn't contain",
  GT: ">",
  LT: "<",
  // Relative dates: the value is a number of days.
  AFTER: "is within the last",
  BEFORE: "is more than",
  // Inclusive, like the evaluator (>= and <=).
  DATE_AFTER: "is on or after",
  DATE_BEFORE: "is on or before",
  SET: "is set",
  NOT_SET: "is not set",
  IS_TRUE: "is true",
  IS_FALSE: "is false",
};

/** Long value lists (e.g. resolved segments) are cut to keep rules readable. */
const VALUE_LIMIT = 10;

/** Partial rollout thresholds are out of 100,000. */
const ROLLOUT_SCALE = 100_000;

/** Render a compiled targeting filter as a readable condition. */
export function describeFilter(filter: EffectiveFlagFilter): string {
  switch (filter.type) {
    case "constant":
      return filter.value ? "everyone" : "no one";
    case "context": {
      const operator = OPERATORS[filter.operator] ?? filter.operator;
      const suffix =
        filter.operator === "AFTER"
          ? " days"
          : filter.operator === "BEFORE"
            ? " days ago"
            : "";
      const values = filter.values?.length
        ? ` ${listValues(filter.values)}${suffix}`
        : "";
      return `${filter.field} ${operator}${values}`;
    }
    case "group": {
      if (!filter.filters.length) {
        return filter.operator === "and" ? "everyone" : "no one";
      }
      const joiner = filter.operator === "and" ? " and " : " or ";
      return filter.filters
        .map((child) => {
          const text = describeFilter(child);
          return child.type === "group" && child.filters.length > 1
            ? `(${text})`
            : text;
        })
        .join(joiner);
    }
    case "negation":
      return `not (${describeFilter(filter.filter)})`;
    case "rolloutPercentage": {
      const percent = (filter.partialRolloutThreshold / ROLLOUT_SCALE) * 100;
      return `${Number(percent.toFixed(3))}% of ${filter.partialRolloutAttribute}`;
    }
  }
}

/** One line per effective rule; the flag is enabled when any rule matches. */
export function describeRules(targeting: FlagTargeting): string[] {
  return targeting.effectiveRules.map(({ filter }) => describeFilter(filter));
}

/** Short summary such as "some: 2 rules, 3 companies, 1 user". */
export function summarizeTargeting(targeting: FlagTargeting): string {
  if (targeting.targetingMode !== "some") return targeting.targetingMode;
  const targets = targeting.specificTargets["true"];
  const parts = [
    count(targeting.effectiveRules.length, "rule"),
    count(targets?.companyIds.length ?? 0, "company", "companies"),
    count(targets?.userIds.length ?? 0, "user"),
  ].filter((part): part is string => part !== undefined);
  return parts.length ? `some: ${parts.join(", ")}` : "some";
}

export function listValues(values: string[], limit = VALUE_LIMIT) {
  const shown = values.slice(0, limit).join(", ");
  return values.length > limit
    ? `${shown} (+${values.length - limit} more)`
    : shown;
}

function count(n: number, singular: string, plural = `${singular}s`) {
  if (!n) return undefined;
  return `${n} ${n === 1 ? singular : plural}`;
}
