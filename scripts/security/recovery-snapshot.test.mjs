import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seal, unseal } from './recovery-snapshot.mjs';
const key = 'unit-test-key-not-for-production-12345';
test('encrypted snapshot roundtrip, random IV and authenticated integrity', () => {
  const data = Buffer.from('{"contacts":[],"value":"private"}');
  const a=seal(data,key), b=seal(data,key);
  assert.notDeepEqual(a,b);
  assert.deepEqual(unseal(a,key),data);
  assert.equal(a.includes(Buffer.from('private')),false);
  const corrupt=Buffer.from(a); corrupt[corrupt.length-1]^=1;
  assert.throws(()=>unseal(corrupt,key));
  assert.throws(()=>unseal(a,key+'wrong'));
  assert.throws(()=>seal(data,''));
});
