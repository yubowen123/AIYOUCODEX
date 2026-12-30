import test from 'node:test';
import assert from 'node:assert/strict';
import {buildThemeCatalog} from '../lib/theme-catalog.mjs';
import {buildThemePackage} from '../lib/theme-build.mjs';
import {workspaceTheme, upgradeWorkspacePrefs, workspaceMediaAlpha} from '../lib/theme-workspace.mjs';

test('workspace migration only changes old stock values, once per profile', () => {
  const old = {sidebar:.86,chat:0,image:.78,card:.9};
  const next = {sidebar:.18,card:.28,image:.52};
  const saved = {alpha:{...old,sidebar:.86+1e-12,card:.42,overall:0},colors:{primary:'#281522'},background:{source:'custom'}};
  const out = upgradeWorkspacePrefs(saved,old,next);
  assert.deepEqual(out.alpha,{sidebar:.18,chat:0,card:.42,image:.78,overall:0});
  assert.equal(out.colors,saved.colors);
  assert.notEqual(out.alpha,saved.alpha);
  assert.equal(upgradeWorkspacePrefs({...saved,background:{source:'builtin'}},old,next).alpha.image,.52);
  const manual={...out,alpha:{...out.alpha,sidebar:.86}};
  assert.equal(upgradeWorkspacePrefs(manual,old,next),manual);
  assert.equal(upgradeWorkspacePrefs(null,old,next),null);
});

test('workspace contrast guard respects zero, preserves slider order and can be turned off', () => {
  for (const mode of ['light','dark']) for (const overall of [0,.26,1]) {
    const alpha={card:.28,message:.75,overall,image:0};
    let previous=-1;
    for (let n=0;n<=100;n++) {
      alpha.image=n/100;
      const value=workspaceMediaAlpha({alpha,workspaceGuard:true},mode);
      assert.ok(value<=alpha.image && value>previous);
      assert.equal(workspaceMediaAlpha({alpha,workspaceGuard:false},mode),alpha.image);
      previous=value;
    }
    assert.ok(previous<1);
  }
});

test('workspace adaptation is scoped, idempotent and does not change the media bundle', async () => {
  assert.equal(workspaceTheme('customTheme()'),'customTheme()');
  const {compiled,manifest,prefKey,frameSource}=await buildThemePackage('themes/pink-candy');
  const built=buildThemeCatalog([{id:manifest.id,name:manifest.name,source:compiled,prefKey,frameSource}]);
  for (const s of ['data-workspace-preset','--aiyou-ui-text:var(--aiyou-text)','--aiyou-workspace-ink']) {
    assert.ok(built.source.includes(s),s);
  }
  const adapted=workspaceTheme(compiled);
  const payload=s=>{const i=s.indexOf('window.__AIYOUCODEX_THEME_BUNDLE__={');return s.slice(i,s.indexOf(';\n',i));};
  assert.ok(adapted!==compiled && workspaceTheme(adapted)===adapted);
  assert.ok(payload(adapted)===payload(compiled));
  const runtime=adapted.slice(adapted.indexOf(';\n',adapted.indexOf('window.__AIYOUCODEX_THEME_BUNDLE__={'))+2);
  assert.ok(!runtime.includes("&&e!==document.querySelector('main')"));
  for (const s of ['data-app-shell-surface-backing','data-app-shell-fade','data-thread-scroll-footer','[data-sidebar-navigation-root]','data-workspace-preset','data-workspace-guard','data-workspace-ink','readWorkspacePrefs(']) assert.ok(runtime.includes(s),s);
  new Function(adapted);
});
