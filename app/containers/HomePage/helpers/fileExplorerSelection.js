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
