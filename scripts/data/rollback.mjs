/**
 * npm run data:rollback [-- web_dataset contract pipeline]
 *
 * Exchanges each installed package with the one it replaced, so running it twice restores the start.
 * The private configuration (study.json, expected.json, audit.json) is not touched.
 */
import { restore } from './lib.mjs';

const names = process.argv.slice(2), done = restore(names.length ? names : ['web_dataset', 'contract', 'pipeline']);
for (const [name, archive] of done) console.log(`${name}: ${archive ?? 'the previous package'} is installed again`);
if (!done.length) { console.error('There is no earlier package to return to'); process.exit(1); }
console.log('Next: npm run data:validate');
