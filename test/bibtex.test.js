import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isEntryType, isFieldName, parse } from '../public/bibtex.js';

test('reads standard and custom entries, including keys followed by comments', () => {
  const source = [
    '@string{publisher = "University " # {Press}}',
    '@comment({Do not end at ) or read @misc{fake}})',
    '@DATA-SET_2(data:example % comment after key',
    ', title = {A {nested} title}, custom.name = publisher, year = 2026)',
    '@online{site, url = {https://example.org}, title = "Project"}',
    '@misc{empty}'
  ].join('\r\n');
  const { entries, warnings } = parse(source, { locations: true });
  assert.deepEqual(warnings, []);
  assert.deepEqual(entries.map(entry => [entry.type, entry.key]), [
    ['data-set_2', 'data:example'], ['online', 'site'], ['misc', 'empty']
  ]);
  const [dataset] = entries;
  assert.equal(dataset.fields['custom.name'], 'University Press');
  assert.equal(source.slice(dataset.keyRange.start, dataset.keyRange.end), 'data:example');
  const range = dataset.fieldLocations['custom.name'];
  assert.equal(source.slice(range.valueStart, range.end), 'publisher');
  assert.ok(isEntryType(dataset.type));
  assert.ok(isFieldName('custom.name'));
  assert.equal(isEntryType('comment'), false);
  assert.equal(isFieldName('two words'), false);
});

test('keeps readable entries after a damaged entry in a CR-delimited bibliography', () => {
  const source = '% comment\r@book{broken, title = {unfinished\r@software-v2{ok, title={Tool}}';
  const { entries, warnings } = parse(source);
  assert.deepEqual(entries.map(entry => entry.key), ['ok']);
  assert.match(warnings[0], /line 2/);
});
