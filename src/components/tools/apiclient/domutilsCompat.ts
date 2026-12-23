// Stands in for `domutils` (resolve.alias in vite.config.ts and
// vitest.config.ts) so that `cheerio` runs on the patched domutils 4.
//
// domutils <= 4.0.2 has high-severity advisories (deeply nested HTML hangs or
// overflows the stack, GHSA-42h4-gpjh-8xhf and five more) with no fix on the
// 3.x line, so package.json overrides it to 4.1+. The latest cheerio-select
// (2.1.0) and css-select 5 were written for 3.x and still call the node checks
// that domutils 4 no longer re-exports from domhandler; without them the first
// `$('p')` throws "adapter.isTag is not a function". Everything else they use
// is still there, so adding those checks back is all this file does.
//
// Remove this file, both aliases and the override once cheerio itself depends
// on domutils 4.1 or newer.

// By path, because a bare 'domutils' would resolve back to this file.
export * from '../../../../node_modules/domutils/dist/index.js';
export { hasChildren, isCDATA, isComment, isDocument, isTag, isText } from 'domhandler';
