import assumptionSpec from "../engine/assumptionSpec.json";

export interface BuildIdentity {
  version: 1;
  context: "production" | "development" | "test" | "headless" | "unbound";
  sourceDigest: string | null;
  dependencyLockDigest: string | null;
  assumptionsDigest: string | null;
  buildSpecId: string | null;
  mode: string | null;
  basePath: string | null;
  publicEnvDigest: string | null;
  definesDigest: string | null;
  compiler: { node: string; vite: string; typescript: string; platform: string; arch: string } | null;
}

const unbound: BuildIdentity = {
  version: 1, context: "unbound", sourceDigest: null, dependencyLockDigest: null,
  assumptionsDigest: null, buildSpecId: null, mode: null, basePath: null,
  publicEnvDigest: null, definesDigest: null, compiler: null,
};
// Vite and the headless builder bind this module. Plain engine imports remain
// usable, but explicitly cannot claim an identified source/build artifact.
const identity = typeof __QF_BUILD_IDENTITY__ === "undefined" ? unbound : __QF_BUILD_IDENTITY__;
if (identity.compiler) Object.freeze(identity.compiler);
export const BUILD_IDENTITY: Readonly<BuildIdentity> = Object.freeze(identity);
export const ASSUMPTION_SPEC_ID = assumptionSpec.id;

/** Path joining this execution to a manifest asset; no hostname or local user path. */
export function executionArtifact(): string | null {
  if (typeof __QF_EXECUTION_ARTIFACT__ !== "undefined" && __QF_EXECUTION_ARTIFACT__) return __QF_EXECUTION_ARTIFACT__;
  if (["production", "development"].includes(BUILD_IDENTITY.context) && typeof window === "undefined" && typeof location !== "undefined") {
    const pathname=new URL(location.href).pathname;
    const base=new URL(BUILD_IDENTITY.basePath ?? "/",location.href).pathname;
    return pathname.startsWith(base) ? pathname.slice(base.length) : pathname;
  }
  return null;
}

const canonical = (value: unknown): string => {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record=value as Record<string,unknown>;
    return "{"+Object.keys(record).sort().map(key=>JSON.stringify(key)+":"+canonical(record[key])).join(",")+"}";
  }
  return JSON.stringify(value);
};
export function assertCurrentBuild(value: unknown): void {
  if (BUILD_IDENTITY.context === "unbound" && typeof location !== "undefined") throw new Error("Browser source/build identity was not bound");
  if (!value || typeof value !== "object" || canonical(value) !== canonical(BUILD_IDENTITY)) {
    throw new Error("Result source/build identity does not match this application");
  }
}

export function assertExecutionArtifact(value: unknown): void {
  if (value !== null && (typeof value !== "string" || !value || value.includes("..") || value.includes(":") || value.includes("\\"))) {
    throw new Error("Invalid execution artifact path");
  }
  if (["production", "development", "headless"].includes(BUILD_IDENTITY.context) && value === null) {
    throw new Error("Missing execution artifact identity");
  }
}
