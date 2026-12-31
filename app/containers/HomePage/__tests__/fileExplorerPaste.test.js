import {
  conflictingNames,
  incompleteDownloadText,
  listNames,
} from '../helpers/fileExplorerPaste';

describe('conflictingNames', () => {
  const nfc = 'caf\u00e9.txt';
  const nfd = 'cafe\u0301.txt';

  it.each([
    ['the same name', ['/A/photo.jpg', '/B/photo.jpg'], ['photo.jpg']],
    [
      'names which differ by their case',
      ['/A/Photo.jpg', '/B/photo.jpg'],
      ['Photo.jpg', 'photo.jpg'],
    ],
    [
      'names whose accents are encoded differently',
      [`/A/${nfd}`, `/B/${nfc}`],
      [nfc],
    ],
    [
      'names which differ by the case and the encoding of an accent',
      ['/A/CAFE\u0301', '/B/caf\u00e9'],
      ['CAF\u00c9', 'caf\u00e9'],
    ],
    // macOS holds them for the same name
    [
      'names whose capitals are the same',
      ['/A/STRASSE.jpg', '/B/straße.jpg'],
      ['STRASSE.jpg', 'straße.jpg'],
    ],
    [
      'a capital sharp s',
      ['/A/STRA\u1e9eE.jpg', '/B/stra\u00dfe.jpg'],
      ['STRA\u1e9eE.jpg', 'stra\u00dfe.jpg'],
    ],
    [
      'a capital sharp s and two s',
      ['/A/STRA\u1e9eE.jpg', '/B/strasse.jpg'],
      ['STRA\u1e9eE.jpg', 'strasse.jpg'],
    ],
    ['a theta symbol', ['/A/\u03f4', '/B/\u03b8'], ['\u03f4', '\u03b8']],
    ['a final sigma', ['/A/ΟΔΟΣ', '/B/οδος'], ['ΟΔΟΣ', 'οδος']],
    ['a ligature', ['/A/\ufb01le', '/B/file'], ['\ufb01le', 'file']],
    ['more than two sources', ['/A/a', '/B/a', '/C/a'], ['a']],
    [
      'several conflicts among other files',
      ['/A/a', '/A/b', '/A/c', '/B/c', '/B/a'],
      ['a', 'c'],
    ],
    ['a name of the prototype of an object', ['/A/toString', '/B/b'], []],
    ['different names', ['/A/a.jpg', '/A/a.png', '/A/b/a'], []],
    ['a path which is listed twice', ['/A/a', '/A/a'], []],
    ['no path', [], []],
  ])('finds the conflicts of %s', (_, paths, expected) => {
    expect(conflictingNames(paths)).toEqual(expected);
  });
});

describe('listNames', () => {
  const names = (count) => Array.from({ length: count }, (_, i) => `f${i}`);

  it.each([
    [1, '"f0"'],
    [2, '"f0", "f1"'],
    [5, '"f0", "f1", "f2", "f3", "f4"'],
    [6, '"f0", "f1", "f2", "f3", "f4" and 1 more'],
    [17, '"f0", "f1", "f2", "f3", "f4" and 12 more'],
  ])('shows a list of %s names', (count, expected) => {
    expect(listNames(names(count))).toBe(expected);
  });

  it('shortens a long name', () => {
    const text = listNames([`start${'x'.repeat(200)}end.txt`]);

    expect(text).toMatch(/^"start.*\.\.\..*end\.txt"$/);
    expect(text.length).toBeLessThan(60);
  });
});

describe('incompleteDownloadText', () => {
  const files = (count, isCopied) =>
    Array.from({ length: count }, (_, i) => ({
      path: `/DCIM/${isCopied ? 'c' : 'f'}${i}`,
      reason: 'reason',
      isCopied,
    }));

  it.each([
    [
      'a file which is not copied',
      { filesCopied: 12, files: files(1, false) },
      '12 files copied. 1 item could not be copied: "f0".',
    ],
    [
      'many of them',
      { filesCopied: 1, files: files(7, false) },
      '1 file copied. 7 items could not be copied: "f0", "f1", "f2", "f3", "f4" and 2 more.',
    ],
    [
      'nothing copied',
      { filesCopied: 0, files: files(2, false) },
      '0 files copied. 2 items could not be copied: "f0", "f1".',
    ],
    [
      'a file to be checked',
      { filesCopied: 2, files: files(1, true) },
      '2 files copied. Check 1 file, whose size is not the expected one: "c0".',
    ],
    [
      'both',
      { filesCopied: 3, files: [...files(1, false), ...files(2, true)] },
      '3 files copied. 1 item could not be copied: "f0". Check 2 files, whose size is not the expected one: "c0", "c1".',
    ],
    [
      'the root of the device',
      { filesCopied: 0, files: [{ path: '/', reason: 'reason' }] },
      '0 files copied. 1 item could not be copied: "/".',
    ],
    [
      'an item whose name is unreadable',
      {
        filesCopied: 499,
        files: [
          { path: '/DCIM', reason: 'reason', isNameless: true },
          { path: '/', reason: 'reason', isNameless: true },
        ],
      },
      '499 files copied. 2 items could not be copied: "DCIM/(unreadable name)", "/(unreadable name)".',
    ],
  ])('tells %s', (_, data, text) => {
    expect(incompleteDownloadText(data)).toBe(text);
  });

  it.each([[null], [undefined], [{}], [{ filesCopied: 1, files: [] }]])(
    'has no text for %p',
    (data) => {
      expect(incompleteDownloadText(data)).toBeNull();
    }
  );
});
