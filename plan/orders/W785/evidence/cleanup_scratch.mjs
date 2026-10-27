// Remove only W785's bounded diagnostic scratch tree. Uses lstat so links are
// unlinked rather than followed; refuses any unexpected resolved root.
import fs from 'node:fs';
import path from 'node:path';

const checkout = fs.realpathSync(process.cwd());
const expected = path.join(checkout, 'plan', 'orders', 'W785', '.scratch');
const target = fs.realpathSync(expected);
if (target !== expected || !target.startsWith(checkout + path.sep)) throw new Error('Unexpected scratch root');
let files = 0;
let directories = 0;
function removeTree(item) {
  const relative = path.relative(target, item);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Path escaped scratch root');
  const stat = fs.lstatSync(item);
  if (stat.isDirectory() && !stat.isSymbolicLink()) {
    for (const name of fs.readdirSync(item)) removeTree(path.join(item, name));
    fs.rmdirSync(item);
    directories++;
  } else {
    fs.unlinkSync(item);
    files++;
  }
}
removeTree(target);
console.log(JSON.stringify({removed:target,files,directories}));
