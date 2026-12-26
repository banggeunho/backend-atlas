const { readFile } = require('node:fs');
const { print, schedule } = require('./schedule.cjs');
readFile(__filename, () => schedule(print));
