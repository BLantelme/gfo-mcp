// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeRoot } from '../src/server.js';

describe('describeRoot', () => {
  it('recognises Google Drive for Desktop', () => {
    assert.match(describeRoot('G:\\My Drive\\testingfolder').text, /Google Drive/);
    assert.match(describeRoot('G:\\Meine Ablage').text, /Google Drive/);
    assert.match(describeRoot('/Users/x/Library/CloudStorage/GoogleDrive-x@y.com/My Drive/Docs').text, /Google Drive/);
    assert.equal(describeRoot('G:\\My Drive\\testingfolder').name, 'testingfolder');
  });
  it('recognises OneDrive and Dropbox', () => {
    assert.match(describeRoot('C:\\Users\\x\\OneDrive - Contoso\\Docs').text, /OneDrive/);
    assert.match(describeRoot('/Users/x/Dropbox/Docs').text, /Dropbox/);
  });
  it('makes no sync claim for ordinary folders', () => {
    assert.doesNotMatch(describeRoot('/home/x/Documents').text, /synced/);
  });
});
