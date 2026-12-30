// Load the browser module into the dependency-free VM checks.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

module.exports = context => {
  context.window = {KUBEPILOT_OIDC: null};
  const source = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
  const importLine = 'import { getIdToken, initializeOidc, signIn, signOut } from "./oidc.js";\n';
  if (!source.startsWith(importLine)) throw new Error('Unexpected app.js module header');
  vm.runInContext(`const getIdToken = () => null;\n${source.slice(importLine.length).replace(/boot\(\);\s*$/, '')}`, context);
};
