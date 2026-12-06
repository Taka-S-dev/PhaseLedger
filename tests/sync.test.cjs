const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '../ui/index.html'), 'utf8');
const source = html.slice(html.indexOf('async function syncOnce(){'), html.indexOf('function fail(e){'));

test('a rejected compare-and-save preserves edits and retries with the latest data', async () => {
  let disk = JSON.stringify({a:0,b:0});
  let attempts = 0, scheduled = false;
  const ctx = {
    $: () => ({open:false}), readShared: async () => disk,
    validate: x => x, parseData: JSON.parse, isDirty: () => true,
    clone: structuredClone, strip: x => x, toText: JSON.stringify,
    sync: {baseText:disk,rev:1,syncedRev:0}, state:{a:1,b:0},
    // The existing three-way merge is exercised separately by the application;
    // this test isolates preservation of its base across a failed commit.
    merge3: (base, mine, theirs) => Object.fromEntries(
      [...new Set([...Object.keys(mine), ...Object.keys(theirs)])].map(k =>
        [k, mine[k] !== base[k] ? mine[k] : theirs[k]])),
    scheduleSync: () => { scheduled = true; },
    persistLocal: () => {}, renderSoon: () => {}, toast: () => {},
    fail: e => { throw e; },
    writeShared: async (out, expected) => {
      if (++attempts === 1) { disk = JSON.stringify({a:0,b:2}); return false; }
      assert.equal(expected, disk);
      disk = out; return true;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  const base = ctx.sync.baseText;
  await ctx.syncOnce();
  assert.equal(scheduled, true);
  assert.equal(ctx.sync.baseText, base);
  assert.equal(ctx.sync.syncedRev, 0);
  assert.deepEqual(ctx.state, {a:1,b:0});
  await ctx.syncOnce();
  assert.equal(JSON.parse(disk).a, 1);
  assert.equal(JSON.parse(disk).b, 2);
  assert.equal(ctx.sync.syncedRev, 1);
});
