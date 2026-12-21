/**
 * JSON for an inline `<script type="application/ld+json">`. JSON.stringify leaves `<`, `>` and
 * `&` as-is, so a value containing `</script>` would end the element and run what follows;
 * escaping them (and the JS line separators) keeps the output valid, identical JSON.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}
