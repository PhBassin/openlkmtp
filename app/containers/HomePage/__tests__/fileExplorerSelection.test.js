import {
  lastSelectedNode,
  lastSelectedNodeOfTableSort,
  nextSelection,
  nodePaths,
} from '../helpers/fileExplorerSelection';
import { deepFreeze } from '../../../__tests__/helpers/deepFreeze';

// frozen: a mutation would throw
const nodes = deepFreeze([
  { path: '/a' },
  { path: '/b' },
  { path: '/c' },
  { path: '/d' },
]);

const NOT_FOUND = { index: -1, item: [] };

describe.each([
  ['lastSelectedNode', lastSelectedNode],
  ['lastSelectedNodeOfTableSort', lastSelectedNodeOfTableSort],
  [
    'lastSelectedNodeOfTableSort in reverse',
    (...args) => lastSelectedNodeOfTableSort(...args, true),
  ],
])('%s without a match', (_, findNode) => {
  it.each([
    ['an empty selection', []],
    ['an undefined selection', undefined],
    ['a null selection', null],
    ['a selection which is not an array', '/a'],
    ['a path missing from the nodes', ['/missing']],
  ])('returns the default value for %s', (__, selected) => {
    expect(findNode(nodes, selected)).toEqual(NOT_FOUND);
  });

  it('returns the default value without nodes', () => {
    expect(findNode([], ['/a'])).toEqual(NOT_FOUND);
  });

  it('throws for undefined nodes, even with an empty selection', () => {
    expect(() => findNode(undefined, [])).toThrow(TypeError);
  });
});

describe('lastSelectedNode', () => {
  it('returns the node selected last, whatever its position', () => {
    expect(lastSelectedNode(nodes, ['/d', '/b'])).toEqual({
      index: 1,
      item: nodes[1],
    });
  });

  it('does not fall back to another selected node when the last one is missing', () => {
    expect(lastSelectedNode(nodes, ['/a', '/missing'])).toEqual(NOT_FOUND);
  });
});

describe('lastSelectedNodeOfTableSort', () => {
  // the selection order must not matter
  const selected = deepFreeze(['/c', '/missing', '/d', '/b']);

  it('returns the selected node which is the furthest down the list', () => {
    expect(lastSelectedNodeOfTableSort(nodes, selected)).toEqual({
      index: 3,
      item: nodes[3],
    });
  });

  it('returns the selected node which is the furthest up the list in reverse', () => {
    expect(lastSelectedNodeOfTableSort(nodes, selected, true)).toEqual({
      index: 1,
      item: nodes[1],
    });
  });

  it('finds the first node of the list in reverse', () => {
    expect(lastSelectedNodeOfTableSort(nodes, ['/b', '/a'], true)).toEqual({
      index: 0,
      item: nodes[0],
    });
  });
});

describe('nextSelection', () => {
  const selected = deepFreeze(['/a', '/b', '/c', '/d']);

  it.each([
    ['adds the path to an empty selection', [], '/a', ['/a']],
    ['adds the path at the end', ['/b', '/c'], '/a', ['/b', '/c', '/a']],
    ['removes the only path', ['/a'], '/a', []],
    ['removes the first path', selected, '/a', ['/b', '/c', '/d']],
    ['removes a path in the middle', selected, '/b', ['/a', '/c', '/d']],
    ['removes the last path', selected, '/d', ['/a', '/b', '/c']],
    ['removes a duplicated path once', ['/a', '/b', '/a'], '/a', ['/b', '/a']],
  ])('%s', (_, currentSelection, path, expected) => {
    expect(
      nextSelection({ selected: deepFreeze(currentSelection), path })
    ).toEqual(expected);
  });

  it.each([
    ['another path', '/e'],
    ['a path already selected', '/b'],
  ])('replaces the selection with %s', (_, path) => {
    expect(nextSelection({ selected, path, replace: true })).toEqual([path]);
  });

  it.each([false, true])(
    'throws for an undefined selection with replace set to %s',
    (replace) => {
      expect(() =>
        nextSelection({ selected: undefined, path: '/a', replace })
      ).toThrow(TypeError);
    }
  );
});

describe('nodePaths', () => {
  it('returns the path of every node, in order', () => {
    expect(nodePaths(nodes)).toEqual(['/a', '/b', '/c', '/d']);
  });

  it('returns an empty array without nodes', () => {
    expect(nodePaths([])).toEqual([]);
  });

  it('throws for undefined nodes', () => {
    expect(() => nodePaths(undefined)).toThrow(TypeError);
  });
});
