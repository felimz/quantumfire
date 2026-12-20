/**
 * Seedable, deterministic pseudo-random number generator (PRNG).
 *
 * Implements Mulberry32 + Box-Muller Gaussian sampling and Knuth Poisson sampling
 * on local instance state (eliminating global cache concurrency issues).
 */

export interface Rng {
  /** Returns a uniform random float in [0, 1) */
  next(): number;
  /** Returns a standard normal random sample N(mean, stdev^2) */
  nextGaussian(mean?: number, stdev?: number): number;
  /** Returns a Poisson-distributed random count with intensity lambda */
  nextPoisson(lambda: number): number;
  /** Forks a new independent RNG seeded from the current state */
  fork(): Rng;
  /** Forks a new independent RNG into an existing instance, avoiding allocation */
  forkInto?(target: Mulberry32Rng): void;
}

export class Mulberry32Rng implements Rng {
  private state: number = 0x12345678;
  private cachedGaussian: number | null = null;

  constructor(seed: number = 0x12345678, preserveZero = false) {
    this.reset(seed,preserveZero);
  }

  public reset(seed: number = 0x12345678, preserveZero = false): void {
    this.state = seed >>> 0;
    if (this.state === 0 && !preserveZero) {
      this.state = 0x12345678;
    }
    this.cachedGaussian = null;
  }

  public next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  public nextGaussian(mean: number = 0, stdev: number = 1): number {
    if (this.cachedGaussian !== null) {
      const val = this.cachedGaussian;
      this.cachedGaussian = null;
      return val * stdev + mean;
    }

    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();

    const common = Math.sqrt(-2.0 * Math.log(u));
    const z0 = common * Math.cos(2.0 * Math.PI * v);
    const z1 = common * Math.sin(2.0 * Math.PI * v);
    this.cachedGaussian = z1;

    return z0 * stdev + mean;
  }

  public nextPoisson(lambda: number): number {
    if (lambda <= 0) return 0;
    const L = Math.exp(-lambda);
    let p = 1.0;
    let k = 0;

    do {
      k++;
      p *= this.next();
    } while (p > L);

    return k - 1;
  }

  public fork(): Rng {
    // Generate a new 32-bit seed from current stream
    const childSeed = (this.next() * 4294967296) >>> 0;
    return new Mulberry32Rng(childSeed || 0x87654321);
  }

  public forkInto(target: Mulberry32Rng): void {
    const childSeed = (this.next() * 4294967296) >>> 0;
    target.reset(childSeed || 0x87654321);
  }
}

export const RNG_VERSION = "mulberry32-path-year-component-v2";

/** Bijective 32-bit integer mixing; a stream identifier, not cryptography. */
function mix32(value:number):number {
  value=Math.imul(value^(value>>>16),0x85ebca6b);
  value=Math.imul(value^(value>>>13),0xc2b2ae35);
  return (value^(value>>>16))>>>0;
}

/** Path identity depends on root/path ID, never count, batch or worker order. */
export function pathSeedAt(rootSeed: number, pathId: number): number {
  if (!Number.isInteger(rootSeed) || rootSeed < 0 || rootSeed > 0xffffffff || !Number.isSafeInteger(pathId) || pathId < 0 || pathId >= 100000) throw new Error("Invalid path stream identity");
  return mix32(rootSeed^0x70617468^Math.imul(pathId+1,0x9e3779b9));
}

const COMPONENT_TAGS={care:0,diffusion:1,inflation:2,copula:3,jumpCount:4,jumpSize:5} as const;
export type RandomComponent=keyof typeof COMPONENT_TAGS;
const componentSeed=(seed:number,year:number,component:RandomComponent)=>
  mix32(seed^Math.imul(year*8+COMPONENT_TAGS[component]+1,0x9e3779b9));

export function componentSeedAt(seed:number,year:number,component:RandomComponent):number {
  if(!Number.isInteger(seed) || seed<0 || seed>0xffffffff || !Number.isInteger(year) || year<0 || year>125 || !Object.hasOwn(COMPONENT_TAGS,component))
    throw new Error("Invalid component stream identity");
  return componentSeed(seed,year,component);
}

/** Reused per path. Optional features cannot consume another component/year. */
export class PathRandomStreams {
  private seed=0;
  readonly care=new Mulberry32Rng();
  readonly diffusion=new Mulberry32Rng();
  readonly inflation=new Mulberry32Rng();
  readonly copula=new Mulberry32Rng();
  readonly jumpCount=new Mulberry32Rng();
  readonly jumpSize=new Mulberry32Rng();
  resetPath(rng:Rng=defaultRng):void {
    const draw=rng.next();
    if(!Number.isFinite(draw) || draw<0 || draw>=1) throw new Error("Invalid path random source");
    this.seed=(draw*4294967296)>>>0;
    this.care.reset(componentSeed(this.seed,0,"care"),true);
  }
  prepareYear(year:number):void {
    if(!Number.isInteger(year) || year<0 || year>125) throw new Error("Invalid component year");
    this.diffusion.reset(componentSeed(this.seed,year,"diffusion"),true);
    this.inflation.reset(componentSeed(this.seed,year,"inflation"),true);
    this.copula.reset(componentSeed(this.seed,year,"copula"),true);
    this.jumpCount.reset(componentSeed(this.seed,year,"jumpCount"),true);
    this.jumpSize.reset(componentSeed(this.seed,year,"jumpSize"),true);
  }
}

export const createSeed = (): number => {
  if (typeof globalThis.crypto?.getRandomValues === "function") return globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
  return Math.floor(Math.random() * 0x100000000);
};
export const createRng = (seed?: number): Rng => new Mulberry32Rng(seed ?? createSeed());

// Default global RNG for non-seeded contexts (backward compatibility)
export const defaultRng: Rng = createRng();
