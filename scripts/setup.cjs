const {execFileSync} = require('node:child_process');
const {statSync} = require('node:fs');

const run = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, '--prefix', 'frontend', ...args], {
    stdio: 'inherit'
});
const modified = file => statSync('frontend/' + file, {throwIfNoEntry: false})?.mtimeMs ?? 0;
const ifNeeded = process.argv.includes('--if-needed');
const installed = modified('node_modules/.package-lock.json');
const install = !ifNeeded || installed < modified('package-lock.json') ||
    !modified('node_modules/webpack/bin/webpack.js') || !modified('node_modules/qwc2-lts/package.json');
if (install) run('ci', '--include=dev');
const makeIcons = ['css', 'woff'].some(ext => modified('icons/build/qwc2-icons.' + ext) < installed);
if (install || makeIcons) run('run', 'iconfont');
