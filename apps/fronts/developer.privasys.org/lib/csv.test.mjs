// Run with: node --test lib/csv.test.mjs (Node 24 strips csv.ts's types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, csvText } from './csv.ts';

test('text that could start a formula stays text', () => {
    assert.equal(csvCell('=cmd'), '"\'=cmd"');
    assert.equal(csvCell(' =cmd'), '"\' =cmd"');
    assert.equal(csvCell('\t=1+1'), '"\'\t=1+1"');
    assert.equal(csvCell('\r=1'), '"\'\r=1"');
    assert.equal(csvCell('@SUM(A1)'), '"\'@SUM(A1)"');
    assert.equal(csvCell('+44'), '"\'+44"');
    assert.equal(csvCell('-5 text'), '"\'-5 text"');
});

test('numbers stay numbers, unprefixed', () => {
    assert.equal(csvCell(-60000), '"-60000"');
    assert.equal(csvCell(-0.06), '"-0.06"');
    assert.equal(csvCell(278), '"278"');
});

test('ordinary text is quoted and quotes are doubled', () => {
    assert.equal(csvCell('Container hosting'), '"Container hosting"');
    assert.equal(csvCell('say "hi"'), '"say ""hi"""');
    assert.equal(csvText([['a', 1], ['b', -2]]), '"a","1"\r\n"b","-2"\r\n');
});
