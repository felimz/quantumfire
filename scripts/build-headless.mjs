import {existsSync,readdirSync,realpathSync,mkdirSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {build} from "vite";
import {buildIdentityIntegration} from "./build-identity.mjs";

const root=path.resolve(fileURLToPath(new URL("..",import.meta.url)));
const requested=process.argv[2];
if(!requested || process.argv.length!==3) throw new Error("Usage: npm run build:headless -- <new output directory>");
const output=path.resolve(requested);
// Never clear an existing directory, including after an interrupted build.
if(existsSync(output) && readdirSync(output).length) throw new Error("Headless output directory must be new or empty");
mkdirSync(output,{recursive:true});
const resolved=realpathSync(output);
if(resolved===root || root.startsWith(resolved+path.sep) || ["src","scripts","public","node_modules"].some(name=>resolved===path.join(root,name) || resolved.startsWith(path.join(root,name)+path.sep)))
  throw new Error("Headless output must be outside source, scripts, public and dependencies");
const artifact="headless-engine.mjs";
const identity=buildIdentityIntegration({root,context:"headless",executionArtifact:artifact});
await build({root,configFile:false,mode:"headless",base:"./",plugins:[identity.plugin()],
  build:{outDir:output,emptyOutDir:false,target:"node22",minify:false,sourcemap:false,
    lib:{entry:path.join(root,"src/engine/headless.ts"),formats:["es"],fileName:()=>artifact}}});
process.stdout.write("Headless replay build: "+path.join(output,artifact)+"\n");
