/**
 * Normalize untrusted text input and enforce a caller-supplied character limit.
 * Non-string values are rejected as null rather than implicitly stringified.
 */
export function boundedText(value, max = 2000) {
  return typeof value === "string" ? value.trim().slice(0, max) : null;
}

export default boundedText;
