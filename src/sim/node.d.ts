// The few Node APIs src/sim/cli.ts uses, typed here because the project has no @types/node.
// Only the simulator's command line runs in Node; the game never imports these.
declare module 'node:fs' {
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function writeFileSync(path: string, data: string): void;
}
declare module 'node:os' {
  export function availableParallelism(): number;
}
declare module 'node:path' {
  export function join(...parts: string[]): string;
}
declare module 'node:worker_threads' {
  export const isMainThread: boolean;
  export const workerData: unknown;
  export const parentPort: { postMessage(value: unknown): void } | null;
  export class Worker {
    constructor(file: URL, options?: { workerData?: unknown });
    once(event: 'message', listener: (value: never) => void): this;
    once(event: 'error', listener: (error: Error) => void): this;
  }
}
declare const process: {
  argv: string[];
  exit(code?: number): never;
  stderr: { write(text: string): boolean };
};
