#!/usr/bin/env node
import {access,mkdir,readFile,writeFile,cp} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const args=process.argv.slice(2),get=k=>args[args.indexOf(k)+1];
for(const k of ['--repo','--id','--name','--poster','--output'])if(!args.includes(k)||!get(k))throw Error(`Missing ${k}`);
const id=get('--id');if(!/^[a-z][a-z0-9-]{1,60}$/.test(id))throw Error('Invalid theme id');
const source=path.join(get('--repo'),'themes/pink-candy'),dest=path.resolve(get('--output'));
try{await access(dest);throw Error('Output already exists; choose a new theme directory');}catch(e){if(e.code!=='ENOENT')throw e;}
const poster=await readFile(get('--poster'));if(poster.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('Poster must be PNG');
const {createThemeCustomization}=await import(pathToFileURL(path.resolve(get('--repo'),'lib/theme-package.mjs')).href);
const files=['manifest.json','colors.json','design.json','controls.json','tokens.css','theme.css','customization.css','soft-candy.css','custom-media.js','theme-runtime.js','theme-frames.css','theme-frames.js'];
const contents=new Map();
for(const file of files)contents.set(file,(await readFile(path.join(source,file),'utf8')).replaceAll('pink-candy',id));

// Legacy templates skipped the first main even when it was the only chat host.
const runtime=contents.get('theme-runtime.js').replace("visible(e)&&e!==document.querySelector('main')&&!e.closest","visible(e)&&!e.closest");
contents.set('theme-runtime.js',runtime);
const [m,controls,palette,design]=['manifest.json','controls.json','colors.json','design.json'].map(file=>JSON.parse(contents.get(file)));
const {alpha,colors}=controls.defaults;
Object.assign(alpha,{overall:1,chrome:.4,sidebar:.18,chat:.08,card:.28,message:.75,composer:.63,control:.5,shadow:.22,'composer-area':0});

// Estimate the new template against black and white pixels with the host's own
// controls. Only tune the stock pink template's secondary ink, never user prefs.
const role=k=>palette.primitives[palette.semantic[k]];
if(colors.secondary.toLowerCase()==='#595959'&&role('muted').toLowerCase()==='#595959'){
  colors.secondary=palette.primitives[palette.semantic.muted]='#4e4049';
}
const defaults=createThemeCustomization({id,mode:palette.mode,base:role('bg'),surface:role('elevated'),colorDefaults:colors,cardDefaults:controls.defaults.cards});
for(let level=52;level>=32;level--){
  alpha.image=level/100;
  controls.defaultReadability=defaults.contrast(controls.defaults);
  if(controls.defaultReadability.passes)break;
}
Object.assign(m,{id,name:get('--name'),version:'1.0.0'});
m.defaults.backgroundOpacity=alpha.image;
design.content.messageBackgroundAlpha=palette.dynamicBackground.textSurfaceAlpha=alpha.message;
design.content.mediaOpacityMaximum=palette.dynamicBackground.imageOpacityMaximum=alpha.image;
for(const [file,data] of Object.entries({'manifest.json':m,'controls.json':controls,'colors.json':palette,'design.json':design})){
  contents.set(file,JSON.stringify(data,null,2)+'\n');
}
await mkdir(dest,{recursive:true});
for(const [file,text] of contents)await writeFile(path.join(dest,file),text);
await cp(path.join(source,'assets'),path.join(dest,'assets'),{recursive:true});
await writeFile(path.join(dest,m.poster),poster);
console.log(JSON.stringify({created:dest,id,readability:controls.defaultReadability,next:'Adjust palette, design and styles to match the reference, then dry-run and verify native interaction.'}));
