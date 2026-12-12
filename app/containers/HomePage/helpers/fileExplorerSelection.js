import { isArray } from '../../../utils/funcs';

const hasSelection = (selected) => isArray(selected) && selected.length > 0;

/**
 * Finds the node which was selected last.
 *
 * @param {Object[]} nodes
 * @param {string[]} [selected] - selected paths, in the order of selection
 * @return {{index: number, item: Object|[]}} `{ index: -1, item: [] }` if there is none
 */
export const lastSelectedNode = (nodes, selected) => {
  let found = { index: -1, item: [] };

  nodes.forEach((item, index) => {
    if (hasSelection(selected) && item.path === selected[selected.length - 1]) {
      found = { index, item };
    }
  });

  return found;
};

/**
 * Finds the selected node which is the furthest down the sorted list, or the
 * furthest up if `reverse` is set, whatever the order of selection.
 *
 * @param {Object[]} nodes - sorted nodes
 * @param {string[]} [selected] - selected paths
 * @param {boolean} [reverse]
 * @return {{index: number, item: Object|[]}} `{ index: -1, item: [] }` if there is none
 */
export const lastSelectedNodeOfTableSort = (
  nodes,
  selected,
  reverse = false
) => {
  let found = { index: -1, item: [] };

  nodes.forEach((item, index) => {
    if (!hasSelection(selected) || !selected.includes(item.path)) {
      return;
    }

    if (!reverse || found.index < 0) {
      found = { index, item };
    }
  });

  return found;
};

/**
 * Selection after a click on `path`: the path is removed if it was selected,
 * added at the end otherwise.
 *
 * @param {Object} args
 * @param {string[]} args.selected - selected paths, not mutated
 * @param {string} args.path
 * @param {boolean} [args.replace] - select `path` alone
 * @return {string[]}
 */
export const nextSelection = ({ selected, path, replace = false }) => {
  const selectedIndex = selected.indexOf(path);

  if (replace) {
    return [path];
  }

  if (selectedIndex === -1) {
    return [...selected, path];
  }

  return selected.filter((_, index) => index !== selectedIndex);
};

/**
 * @param {Object[]} nodes
 * @return {string[]}
 */
export const nodePaths = (nodes) => nodes.map(({ path }) => path);
