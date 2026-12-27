import { runnerImport, type Plugin } from 'vite';

const ID = 'virtual:start-sections';
const FILE = decodeURIComponent(new URL('./startMountain.ts', import.meta.url).pathname).replace(/^\/(?=[a-z]:)/i, '');

/**
 * Lays the sections round the start out while the game is built, from the very code the game runs, and gives them to
 * it as one string (src/terrain/StartSections.ts): JSON in a string is what a browser reads fastest. The dev server
 * hands out none, so that a change to the mountain shows at once; the game then lays them out itself.
 */
export function startSections(): Plugin {
  let build = false, made: Promise<string> | undefined;
  return {
    name: 'start-sections',
    configResolved(config) { build = config.command === 'build'; },
    resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
    async load(id) {
      if (id !== `\0${ID}`) return undefined;
      if (!build) return `export default '';`;
      made ??= runnerImport<typeof import('./startMountain')>(FILE, { configFile: false, logLevel: 'error' }).then((r) => r.module.makeStart());
      return `export default ${JSON.stringify(await made)};`;
    },
  };
}
