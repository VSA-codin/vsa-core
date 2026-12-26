'use strict';
// Level 1: no capability exists, so there is nothing to leak. The test shows that the answer is fixed and plain.
const assert = require('assert');
const { create } = require('../server');
create({}).handle({ method: 'GET', route: 'state', body: {} }).then((s) => { assert.deepStrictEqual(s, { message: 'Hello from hello-module' }); console.log('PASS  state is a fixed message\nall passed'); }).catch((e) => { console.log('FAIL  ' + e.message); process.exit(1); });
