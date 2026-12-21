import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serializeJsonLd } from '../src/utils/jsonLd.ts';

test('serializeJsonLd cannot close the script element', () => {
  const out = serializeJsonLd({ headline: 'Hi </script><script>alert(3)</script>' });
  assert.ok(!out.includes('</script'), out);
  assert.ok(!out.includes('<'), out);
  assert.deepEqual(JSON.parse(out), { headline: 'Hi </script><script>alert(3)</script>' });
});

test('serializeJsonLd keeps the JSON parseable with line separators', () => {
  const value = { a: 'x\u2028y\u2029z & <!--' };
  assert.deepEqual(JSON.parse(serializeJsonLd(value)), value);
});
