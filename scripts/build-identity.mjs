import {createHash} from "node:crypto";
import {readFileSync,readdirSync,existsSync,writeFileSync} from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";

export const digest=value=>"sha256:"+createHash("sha256").update(value).digest("hex");
export function canonical(value) {
  if(value && typeof value==="object" && !Array.isArray(value))
    return "{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+canonical(value[key])).join(",")+"}";
  if(Array.isArray(value)) return "["+value.map(canonical).join(",")+"]";
  return JSON.stringify(value);
}
const ROOT_INPUTS=["package.json","pnpm-lock.yaml",".node-version","pnpm-workspace.yaml","index.html","vite.config.ts","vitest.config.ts","tsconfig.json","postcss.config.mjs",".browserslistrc","browserslist.config.js"];
export function isBuildInputPath(relative) {
  return ROOT_INPUTS.includes(relative) || /^(src|scripts|public)\//.test(relative) && !relative.split("/").includes("__tests__") && !/\.(test|spec)\.[cm]?[jt]sx?$/.test(relative);
}
export function sourceInputPaths(root) {
  const files=ROOT_INPUTS.filter(file=>existsSync(path.join(root,file)));
  const walk=relative=>{
    const directory=path.join(root,relative);
    if(!existsSync(directory)) return;
    for(const entry of readdirSync(directory,{withFileTypes:true})) {
      if(entry.isSymbolicLink()) throw new Error("Build inputs cannot contain symlinks: "+relative+"/"+entry.name);
      if(entry.name==="__tests__" || /\.(test|spec)\.[cm]?[jt]sx?$/.test(entry.name)) continue;
      const name=relative+"/"+entry.name;
      if(entry.isDirectory()) walk(name);else if(entry.isFile()) files.push(name);
    }
  };
  for(const directory of ["src","scripts","public"]) walk(directory);
  return files.sort();
}
/** @param {string} root @param {Record<string, any>} options */
export function createBuildSnapshot(root,options={}) {
  root=path.resolve(root);
  const inputs=sourceInputPaths(root).map(file=>{
    const content=readFileSync(path.join(root,file));
    return {path:file,bytes:content.length,sha256:digest(content)};
  });
  const spec=JSON.parse(readFileSync(path.join(root,"src/engine/assumptionSpec.json"),"utf8"));
  if(spec.schemaVersion!==1 || spec.qualification!=="unqualified" || spec.empiricalCalibrationArtifact!==null)
    throw new Error("No qualified calibration promotion is supported by this build contract");
  const require=createRequire(path.join(root,"package.json"));
  const compiler={node:process.versions.node,vite:require("vite/package.json").version,
    typescript:require("typescript/package.json").version,platform:process.platform,arch:process.arch};
  const recipe={version:1,context:options.context ?? "headless",sourceDigest:digest(canonical(inputs)),
    dependencyLockDigest:digest(readFileSync(path.join(root,"pnpm-lock.yaml"))),
    assumptionsDigest:digest(canonical(spec)),mode:options.mode ?? "headless",basePath:options.basePath ?? null,
    publicEnvDigest:digest(canonical(options.publicEnv ?? {})),definesDigest:digest(canonical(options.defines ?? {})),compiler,
    outputOptions:options.outputOptions ?? {}};
  const {outputOptions,...fields}=recipe;
  return {identity:{...fields,buildSpecId:digest(canonical(recipe))},inputs,recipe,assumptionSpec:spec,
    sourceScope:"Declared runtime/build inputs listed here; excludes tests, docs, Git state, installed dependencies and private workspace artifacts. Dependency lock and compiler versions are recorded; installed dependency bytes and undeclared external build environment are not attested."};
}
export function artifactManifest(snapshot,root,outputFiles) {
  return {version:1,identity:snapshot.identity,sourceScope:snapshot.sourceScope,inputs:snapshot.inputs,
    recipe:snapshot.recipe,assumptionSpec:snapshot.assumptionSpec,
    assets:outputFiles.sort().map(file=>{const content=readFileSync(path.join(root,file));return {path:file,bytes:content.length,sha256:digest(content)};}),
    definition:"buildSpecId identifies the content-derived recipe, not a self-referential bundle digest. Assets identify the exact emitted bytes; this manifest excludes its own digest."};
}

/** Shared binding for the main bundle and worker builds; no browser filesystem API. */
export function buildIdentityIntegration({root=process.cwd(),context,executionArtifact=null}={}) {
  root=path.resolve(root);let configuration;let snapshot;
  const options=()=>({context:context ?? (configuration.command==="build" ? "production" : "development"),
    mode:configuration.mode,basePath:configuration.base,publicEnv:configuration.env,defines:configuration.define,
    outputOptions:{target:configuration.build.target,minify:configuration.build.minify,isProduction:configuration.isProduction,
      assetsInlineLimit:configuration.build.assetsInlineLimit,sourcemap:configuration.build.sourcemap,
      cssCodeSplit:configuration.build.cssCodeSplit,assetsDir:configuration.build.assetsDir,executionArtifact}});
  const current=()=>snapshot ??=createBuildSnapshot(root,options());
  const normalized=file=>file.split(path.sep).join("/");
  const binding=normalized(path.join(root,"src/plan/buildIdentity.ts"));
  const isInput=file=>isBuildInputPath(normalized(path.relative(root,file)));
  const invalidate=server=>{snapshot=undefined;server.moduleGraph.invalidateAll();server.ws.send({type:"full-reload"});};
  const plugin=({worker=false}={})=>({
    name:"quantumfire-build-identity",enforce:"pre",
    configResolved(config) {if(!worker) configuration=config;},
    buildStart() {current();},
    transform(code,id) {
      if(id.split("?")[0]!==binding) return null;
      return {code:"const __QF_BUILD_IDENTITY__ = "+JSON.stringify(current().identity)+";\nconst __QF_EXECUTION_ARTIFACT__ = "+JSON.stringify(executionArtifact)+";\n"+code,map:null};
    },
    configureServer(server) {
      // Additions and deletions may have no importing module for Vite's HMR hook.
      server.watcher.on("all",(event,file)=>{if(["add","unlink"].includes(event) && isInput(file)) invalidate(server);});
      server.middlewares.use((request,response,next)=>{
        if(request.url?.split("?")[0]!=="/build-manifest.json") return next();
        response.setHeader("Content-Type","application/json");response.setHeader("Cache-Control","no-store");
        response.end(JSON.stringify({...current(),assets:[],definition:"Mutable development source; no production artifacts"}));
      });
    },
    async handleHotUpdate({file,server,read}) {
      if(!isInput(file)) return;
      await read();invalidate(server);
      return [];
    },
    writeBundle(output) {
      if(worker || context==="test") return;
      const latest=createBuildSnapshot(root,options());
      if(latest.identity.buildSpecId!==current().identity.buildSpecId) throw new Error("Build inputs changed while compiling; rebuild before qualification");
      const directory=path.resolve(root,output.dir ?? configuration.build.outDir);const files=[];
      const walk=relative=>{for(const entry of readdirSync(path.join(directory,relative),{withFileTypes:true})) {
        const name=relative ? relative+"/"+entry.name : entry.name;
        if(entry.isDirectory()) walk(name);else if(entry.isFile() && name!=="build-manifest.json") files.push(name);
      }};
      walk("");writeFileSync(path.join(directory,"build-manifest.json"),JSON.stringify(artifactManifest(current(),directory,files),null,2)+"\n");
    },
  });
  return {plugin};
}
