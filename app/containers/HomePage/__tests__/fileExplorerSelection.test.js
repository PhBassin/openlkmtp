import {
  lastSelectedNode,
  lastSelectedNodeOfTableSort,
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
