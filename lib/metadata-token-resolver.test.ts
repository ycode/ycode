import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replaceMetadataTokensInValue, resolveMetadataTokensInObject } from './metadata-token-resolver';

test('replaces literal tokens without interpreting regex characters', () => {
  assert.equal(
    replaceMetadataTokensInValue('Play [SEO_KW_1] and [SEO.KW+2]', {
      '[SEO_KW_1]': 'online games',
      '[SEO.KW+2]': 'casino games',
    }),
    'Play online games and casino games',
  );
});

test('preserves unknown tokens and replaces repeated occurrences consistently', () => {
  assert.equal(
    replaceMetadataTokensInValue('[A] / [A] / [UNKNOWN]', { '[A]': 'value' }),
    'value / value / [UNKNOWN]',
  );
});

test('recursively resolves page data but leaves code and CSS untouched', () => {
  const source = {
    page: { title: 'Play [KW]', description: '[KW] today', settings: { custom_code: { head: '<script>const x = "[KW]"</script>' } } },
    layers: [{ variables: { text: { data: { content: '[KW] and [KW]' } } }, attributes: { title: '[KW]' } }],
    generated_css: '.hero::after { content: "[KW]" }',
  };
  const result = resolveMetadataTokensInObject(source, { '[KW]': 'great games' });
  assert.equal(result.page.title, 'Play great games');
  assert.equal(result.layers[0].variables.text.data.content, 'great games and great games');
  assert.equal(result.layers[0].attributes.title, 'great games');
  assert.equal(result.page.settings.custom_code.head, '<script>const x = "[KW]"</script>');
  assert.equal(result.generated_css, '.hero::after { content: "[KW]" }');
});
