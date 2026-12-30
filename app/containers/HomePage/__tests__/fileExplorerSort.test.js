import { nextSort, sortNodes } from '../helpers/fileExplorerSort';
import { deepFreeze } from '../../../__tests__/helpers/deepFreeze';

const file = (name, size, dateAdded) => ({
  name,
  path: `/${name}`,
  size,
  dateAdded,
  isFolder: false,
});
const folder = (...args) => ({ ...file(...args), isFolder: true });

// frozen: a mutation would throw
const nodes = deepFreeze([
  file('b.txt', 10, '2021-03-01 10:00:00'),
  folder('Zeta', 999, '2020-01-01 10:00:00'),
  file('A.txt', 2, '2022-01-01 10:00:00'),
  folder('alpha', 500, '2023-01-01 10:00:00'),
  file('c.txt', 1.5, '2019-01-01 10:00:00'),
]);

const sortedNames = (args) =>
  sortNodes({
    nodes,
    order: 'asc',
    orderBy: 'name',
    showDirectoriesFirst: false,
    ...args,
  }).map(({ name }) => name);

describe('sortNodes', () => {
  // names are compared case-insensitively, and folders all have the size 0
  it.each([
    ['name', 'asc', ['A.txt', 'alpha', 'b.txt', 'c.txt', 'Zeta']],
    ['name', 'desc', ['Zeta', 'c.txt', 'b.txt', 'alpha', 'A.txt']],
    ['size', 'asc', ['Zeta', 'alpha', 'c.txt', 'A.txt', 'b.txt']],
    ['size', 'desc', ['b.txt', 'A.txt', 'c.txt', 'alpha', 'Zeta']],
    ['dateAdded', 'asc', ['c.txt', 'Zeta', 'b.txt', 'A.txt', 'alpha']],
    ['dateAdded', 'desc', ['alpha', 'A.txt', 'b.txt', 'Zeta', 'c.txt']],
  ])('sorts files and folders together by %s %s', (orderBy, order, names) => {
    expect(sortedNames({ orderBy, order })).toEqual(names);
  });

  it.each([
    ['name', 'asc', ['alpha', 'Zeta', 'A.txt', 'b.txt', 'c.txt']],
    ['name', 'desc', ['Zeta', 'alpha', 'c.txt', 'b.txt', 'A.txt']],
    ['size', 'asc', ['Zeta', 'alpha', 'c.txt', 'A.txt', 'b.txt']],
    ['size', 'desc', ['alpha', 'Zeta', 'b.txt', 'A.txt', 'c.txt']],
    ['dateAdded', 'asc', ['Zeta', 'alpha', 'c.txt', 'b.txt', 'A.txt']],
    ['dateAdded', 'desc', ['alpha', 'Zeta', 'A.txt', 'b.txt', 'c.txt']],
  ])(
    'keeps the folders first in both orders by %s %s',
    (orderBy, order, names) => {
      expect(
        sortedNames({ orderBy, order, showDirectoriesFirst: true })
      ).toEqual(names);
    }
  );

  it('sorts descending for any order other than asc', () => {
    expect(sortedNames({ order: undefined })).toEqual([
      'Zeta',
      'c.txt',
      'b.txt',
      'alpha',
      'A.txt',
    ]);
  });

  it('keeps the original order of equal nodes ascending, and reverses it descending', () => {
    const equalNodes = [file('a', 1), file('b', 1), file('c', 1)];

    expect(sortedNames({ nodes: equalNodes, orderBy: 'size' })).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(
      sortedNames({ nodes: equalNodes, orderBy: 'size', order: 'desc' })
    ).toEqual(['c', 'b', 'a']);
  });

  it('ignores the extension of the files, but not the dots of the folders', () => {
    expect(sortedNames({ nodes: [file('a.txt'), file('a.pdf')] })).toEqual([
      'a.txt',
      'a.pdf',
    ]);
    expect(sortedNames({ nodes: [folder('a.txt'), folder('a.pdf')] })).toEqual([
      'a.pdf',
      'a.txt',
    ]);
  });

  it('returns the same node objects in a new array', () => {
    const sorted = sortNodes({ nodes, order: 'asc', orderBy: 'name' });

    expect(sorted).not.toBe(nodes);
    expect(sorted[0]).toBe(nodes[2]);
  });

  it.each([
    ['undefined', undefined],
    ['empty', []],
  ])('returns an empty array for %s nodes', (_, emptyNodes) => {
    expect(
      sortNodes({ nodes: emptyNodes, order: 'asc', orderBy: 'name' })
    ).toEqual([]);
  });

  it('throws for null nodes', () => {
    expect(() =>
      sortNodes({ nodes: null, order: 'asc', orderBy: 'name' })
    ).toThrow(TypeError);
  });

  // the legacy mode lists the files without their size
  describe.each([
    ['null', null],
    ['undefined', undefined],
  ])('with %s in the sorted column', (_, missing) => {
    it.each([
      ['size', 'asc', ['folder', 'missing', 'small', 'big']],
      ['size', 'desc', ['big', 'small', 'missing', 'folder']],
    ])('compares a missing size as 0 by %s %s', (orderBy, order, names) => {
      const sizedNodes = deepFreeze([
        file('big', 10),
        folder('folder', missing),
        file('missing', missing),
        file('small', 1),
      ]);

      expect(sortedNames({ nodes: sizedNodes, orderBy, order })).toEqual(names);
    });

    it.each([
      ['file', file],
      ['folder', folder],
    ])('compares a missing date of a %s as an empty string', (__, create) => {
      const datedNodes = deepFreeze([
        create('new', 1, '2022-01-01 10:00:00'),
        create('missing', 1, missing),
        create('old', 1, '2020-01-01 10:00:00'),
      ]);
      const names = ['missing', 'old', 'new'];
      const args = { nodes: datedNodes, orderBy: 'dateAdded' };

      expect(sortedNames({ ...args, order: 'asc' })).toEqual(names);
      expect(sortedNames({ ...args, order: 'desc' })).toEqual(
        [...names].reverse()
      );
    });

    it.each([
      ['file', file],
      ['folder', folder],
    ])('compares a missing name of a %s as an empty string', (__, create) => {
      const namedNodes = deepFreeze([
        create('b'),
        create(missing),
        create('a'),
      ]);
      const names = [missing, 'a', 'b'];

      expect(sortedNames({ nodes: namedNodes, order: 'asc' })).toEqual(names);
      expect(sortedNames({ nodes: namedNodes, order: 'desc' })).toEqual(
        [...names].reverse()
      );
    });
  });
});

describe('nextSort', () => {
  it.each([
    ['the same column, from asc to desc', 'asc', 'name', 'name', 'desc'],
    ['the same column, from desc to asc', 'desc', 'name', 'name', 'asc'],
    ['another column, from asc', 'asc', 'name', 'size', 'asc'],
    ['another column, from desc', 'desc', 'name', 'size', 'asc'],
    ['the same column, without an order', undefined, 'name', 'name', 'asc'],
    ['a first column', undefined, undefined, 'name', 'asc'],
  ])('sorts %s', (_, order, orderBy, property, expectedOrder) => {
    expect(nextSort(deepFreeze({ order, orderBy }), property)).toEqual({
      order: expectedOrder,
      orderBy: property,
    });
  });
});
