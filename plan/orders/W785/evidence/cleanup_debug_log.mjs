// Remove the root debug.log created by this order's diagnostic CLI.
import fs from 'node:fs';
import path from 'node:path';

const checkout = fs.realpathSync(process.cwd());
const expected = path.join(checkout, 'debug.log');
if (fs.realpathSync(expected) !== expected || !expected.startsWith(checkout + path.sep)) throw new Error('Unexpected debug path');
const stat = fs.lstatSync(expected);
if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Unexpected debug file type');
fs.unlinkSync(expected);
console.log('Removed diagnostic debug.log');
