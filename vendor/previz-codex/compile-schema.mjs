import Ajv from 'ajv';
import generate from 'ajv/dist/standalone/index.js';
import {writeFile} from 'node:fs/promises';
import * as schemas from './src/protocol/schema.ts';
const ajv=new Ajv({allErrors:true,discriminator:true,allowUnionTypes:true,code:{source:true,esm:true}});
const names={checkStructure:'sceneSchema',checkSceneExtras:'sceneExtrasSchema',checkNodeExtras:'nodeExtrasSchema',checkOperations:'operationsSchema',checkJournal:'journalSchema',checkOutline:'outlineSchema'};
for(const name of Object.values(names))ajv.addSchema(schemas[name],name);
const code=generate(ajv,names);
const imports=new Map();
const body=code.replace(/require\("([^"]+)"\)/g,(_,module)=>{
  if(!imports.has(module))imports.set(module,'runtime'+imports.size);
  return imports.get(module);
});
await writeFile('src/protocol/checks.mjs',Array.from(imports,([module,n])=>'import '+n+' from "'+module+'";').join('\n')+'\n'+body.replaceAll("runtime0.default","(runtime0.default ?? runtime0)"));
await writeFile('src/protocol/checks.d.mts',"import type {ValidateFunction} from 'ajv';\n"+Object.keys(names).map(n=>'export const '+n+':ValidateFunction;').join('\n'));
