import test from 'node:test';
import assert from 'node:assert/strict';
import {themeAdapterProfile, validateThemeAdapter, themeAdapterCss} from '../lib/theme-adapter-contract.mjs';

test('theme adapters preserve shared geometry, transactions and decoration lifecycle while keeping host tokens separate', () => {
  const codex = themeAdapterProfile('codex'), dsh = themeAdapterProfile('dsh');
  assert.deepEqual(codex.structure, dsh.structure);
  assert.deepEqual(codex.startup, dsh.startup);
  assert.deepEqual(codex.transactions, dsh.transactions);
  assert.equal(codex.structure.extensions, 'right');
  assert.equal(codex.structure.messageGeometry, 'paired');
  assert.equal(codex.startup.controlsHostStartup, false);
  assert.notDeepEqual(codex.tokens, dsh.tokens);
  for (const profile of [codex, dsh]) assert.equal(validateThemeAdapter(profile), profile);
});

test('an adapter missing a shared role or weakening preview and startup safeguards is rejected', () => {
  const missing = themeAdapterProfile('dsh'); delete missing.tokens['--aiyou-ui-message'];
  assert.throws(() => validateThemeAdapter(missing), /token/);
  const unsafe = themeAdapterProfile('codex'); unsafe.startup.controlsHostStartup = true;
  assert.throws(() => validateThemeAdapter(unsafe), /startup/);
  const destructive = themeAdapterProfile('dsh'); destructive.transactions.cancelRestoresSaved = false;
  assert.throws(() => validateThemeAdapter(destructive), /transaction/);
  assert.throws(() => themeAdapterProfile('unknown'), /platform/);
  assert.throws(() => themeAdapterCss('codex', {scope: 'html{}body{display:none}'}), /scope/);
});

test('shared extension CSS follows each host material and color tokens without copying private preferences', () => {
  const css = themeAdapterCss('codex', {scope: 'html[data-aiyou-theme="pink-candy"]'});
  assert.match(css, /--aiyou-ui-message:var\(--aiyou-fill-message\)/);
  assert.match(css, /--aiyou-ui-radius-message:var\(--aiyou-radius-message\)/);
  const dsh = themeAdapterCss('dsh');
  assert.match(dsh, /--aiyou-ui-message:var\(--aiyou-harness-message-fill\)/);
  assert.match(dsh, /--aiyou-ui-text:var\(--dsw-alias-label-primary\)/);
  assert.doesNotMatch(css + dsh, /(?:width|overflow|scroll|position|opacity):/);
});
