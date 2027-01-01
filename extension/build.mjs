// Assemble a self-contained unpacked extension from the Pages runtime.
import {cpSync, mkdirSync, mkdtempSync, renameSync, rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {runtimeFiles} from './assets.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const build = join(root,'build')
mkdirSync(build,{recursive:true})
const stage = mkdtempSync(join(build,'tell-stage-'))
function include(src, dest) {
  cpSync(join(root,src),join(stage,dest),{recursive:true,filter:path=>!path.endsWith('/.DS_Store')})
}
try {
  for (const file of [
    'manifest.json','icons','relay.js','editors.js','chat.js','fields.js','share.js','models.html','models.js',
    'dock.html','panel.html','panel.css','panel.js','address.js','dictation.js','reader.js',
    'settings.html','settings.css','settings.js','mapping-editor.js','mappings.js','permission.html','permission.js'
  ]) {
    include('extension/'+file,file)
  }
  for (const file of runtimeFiles) {
    const relative = 'runtime/'+file
    cpSync(join(root,'docs',file),join(root,'extension',relative))
    include('extension/'+relative,relative)
  }
  include('LICENSE','LICENSE')
  const out = join(build,'tell-chrome')
  rmSync(out,{force:true,recursive:true})
  renameSync(stage,out)
  console.log(out)
} finally {
  rmSync(stage,{recursive:true,force:true})
}
