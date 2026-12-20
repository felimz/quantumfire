import {afterAll,describe,expect,it} from "vitest";
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import path from "node:path";
import {createBuildSnapshot,artifactManifest,isBuildInputPath} from "../../../scripts/build-identity.mjs";
import {BUILD_IDENTITY,assertCurrentBuild,assertExecutionArtifact} from "../buildIdentity";

const workspace=path.resolve(".workspace");
mkdirSync(workspace,{recursive:true});
const fixture=mkdtempSync(path.join(workspace,"build-identity-test-"));
const put=(file:string,content:string)=>{mkdirSync(path.dirname(path.join(fixture,file)),{recursive:true});writeFileSync(path.join(fixture,file),content);};
put("package.json",'{"type":"module"}');put("pnpm-lock.yaml","lockfileVersion: '9.0'");put("pnpm-workspace.yaml","onlyBuiltDependencies: [esbuild]");
put("src/engine/assumptionSpec.json",readFileSync("src/engine/assumptionSpec.json","utf8"));
put("src/runtime.ts","export const value=1;");put("postcss.config.mjs","export default {};");
afterAll(()=>{
  // Only the uniquely created fixture inside this workspace is removed.
  if(path.dirname(path.resolve(fixture))!==workspace) throw new Error("Unexpected cleanup target");
  rmSync(fixture,{recursive:true,force:true});
});

describe("content-derived build identity",()=>{
  it("is stable for identical input bytes and ignores private evidence and tests",()=>{
    const before=createBuildSnapshot(fixture);
    put("README.md","Documentation only");put(".workspace/evidence.json","{}");put("src/__tests__/example.test.ts","test only");
    expect(createBuildSnapshot(fixture)).toEqual(before);
    expect(before.inputs.map((row:{path:string})=>row.path)).toContain("postcss.config.mjs");
    expect(isBuildInputPath("src/deleted-module.ts")).toBe(true);
    expect(isBuildInputPath("src/__tests__/fixture.ts")).toBe(false);
    expect(isBuildInputPath(".workspace/probe.ts")).toBe(false);
  });
  it("changes for runtime, PostCSS, dependency-lock and assumption edits",()=>{
    for(const file of ["src/runtime.ts","postcss.config.mjs","pnpm-lock.yaml","pnpm-workspace.yaml","src/engine/assumptionSpec.json"]) {
      const previous=readFileSync(path.join(fixture,file),"utf8"),before=createBuildSnapshot(fixture);
      const next=file.endsWith(".json") ? JSON.stringify({...JSON.parse(previous),fixtureChange:true}) : previous+(file.endsWith(".yaml") ? "\n# changed" : "\n// changed");
      put(file,next);const after=createBuildSnapshot(fixture);
      expect(after.identity.sourceDigest).not.toBe(before.identity.sourceDigest);
      expect(after.identity.buildSpecId).not.toBe(before.identity.buildSpecId);
      if(file==="pnpm-lock.yaml") expect(after.identity.dependencyLockDigest).not.toBe(before.identity.dependencyLockDigest);
      if(file.includes("assumptionSpec")) expect(after.identity.assumptionsDigest).not.toBe(before.identity.assumptionsDigest);
      put(file,previous);
    }
  });
  it("distinguishes mode, public environment, defines, output options and execution contexts",()=>{
    const original=createBuildSnapshot(fixture).identity;
    for(const options of [{context:"production"},{mode:"production"},{publicEnv:{VITE_FLAG:"yes"}},{defines:{FLAG:"true"}},{outputOptions:{minify:true}}])
      expect(createBuildSnapshot(fixture,options).identity.buildSpecId).not.toBe(original.buildSpecId);
    expect(createBuildSnapshot(fixture,{publicEnv:{A:"a",B:"b"}}).identity).toEqual(createBuildSnapshot(fixture,{publicEnv:{B:"b",A:"a"}}).identity);
  });
  it("records compiled bytes separately from the recipe and rejects unfounded calibration promotion",()=>{
    const snapshot=createBuildSnapshot(fixture);put("compiled.mjs","export const output=1;");
    const first=artifactManifest(snapshot,fixture,["compiled.mjs"]);
    put("compiled.mjs","export const output=2;");const second=artifactManifest(snapshot,fixture,["compiled.mjs"]);
    expect(first.identity).toEqual(second.identity);expect(first.assets[0].sha256).not.toBe(second.assets[0].sha256);
    const spec=readFileSync(path.join(fixture,"src/engine/assumptionSpec.json"),"utf8");
    put("src/engine/assumptionSpec.json",JSON.stringify({...JSON.parse(spec),qualification:"qualified"}));
    expect(()=>createBuildSnapshot(fixture)).toThrow("No qualified calibration promotion");put("src/engine/assumptionSpec.json",spec);
  });
  it("rejects missing or different runtime identities and invalid asset paths",()=>{
    expect(BUILD_IDENTITY.context).toBe("test");expect(BUILD_IDENTITY.sourceDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(()=>assertCurrentBuild(structuredClone(BUILD_IDENTITY))).not.toThrow();
    for(const field of ["sourceDigest","dependencyLockDigest","assumptionsDigest","buildSpecId","context"])
      expect(()=>assertCurrentBuild({...BUILD_IDENTITY,[field]:"changed"})).toThrow("source/build identity");
    expect(()=>assertCurrentBuild(undefined)).toThrow();
    for(const asset of [undefined,42,"","../secret","C:\\secret","https://host/file"])
      expect(()=>assertExecutionArtifact(asset)).toThrow("artifact");
  });
});
